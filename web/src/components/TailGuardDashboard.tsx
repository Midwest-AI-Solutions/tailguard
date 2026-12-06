"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Database,
  Flame,
  Layers,
  Lock,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Terminal,
  Zap,
} from "lucide-react";
import type { IncidentDossier } from "@/lib/agent/investigator";
import type { DevnetExecutionResult } from "@/lib/devnet-executor";
import {
  type AssetRiskAssessment,
  CHAOS_SCENARIOS,
  type ChaosScenarioId,
  type RiskTier,
} from "@/lib/risk-engine";

interface DevnetFeedSummary {
  feedAddress: string;
  description: string;
  priceUsd: number;
  ageSecs: number;
  slot: number;
  ownerVerified: boolean;
}

interface SentinelResponse {
  generatedAt: string;
  programId: string;
  coingeckoTier: string;
  llmConfigured: boolean;
  llmProvider?: "anthropic" | "openai" | "deterministic";
  llmModel?: string;
  assessments: AssetRiskAssessment[];
  devnetFeeds: DevnetFeedSummary[];
}

function formatUsd(val: number | null | undefined, compact = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  if (compact) {
    if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
    if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
    if (val >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
    return `$${val.toFixed(0)}`;
  }
  if (val >= 1000) return `$${val.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (val >= 1) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(6)}`;
}

function formatAge(secs: number | null | undefined): string {
  if (secs === null || secs === undefined) return "—";
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  return `${hrs}h ${mins}m`;
}

function tierBadgeClass(tier: RiskTier): string {
  switch (tier) {
    case "NORMAL":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
    case "ELEVATED":
      return "border-sky-500/30 bg-sky-500/10 text-sky-300";
    case "GUARDED":
      return "border-amber-500/35 bg-amber-500/12 text-amber-300";
    case "PAUSED":
      return "border-rose-500/40 bg-rose-500/15 text-rose-300";
  }
}

function TierIcon({ tier, className = "h-3.5 w-3.5" }: { tier: RiskTier; className?: string }) {
  switch (tier) {
    case "NORMAL":
      return <ShieldCheck className={className} />;
    case "ELEVATED":
      return <Shield className={className} />;
    case "GUARDED":
      return <ShieldAlert className={className} />;
    case "PAUSED":
      return <ShieldOff className={className} />;
  }
}

export default function TailGuardDashboard() {
  const [sentinel, setSentinel] = useState<SentinelResponse | null>(null);
  const [loadingSentinel, setLoadingSentinel] = useState(true);
  const [sentinelError, setSentinelError] = useState<string | null>(null);

  const [selectedAssetId, setSelectedAssetId] = useState<string>("jlp");
  const [dossier, setDossier] = useState<IncidentDossier | null>(null);
  const [investigating, setInvestigating] = useState(false);
  const [investigateError, setInvestigateError] = useState<string | null>(null);

  const [depositSimSol, setDepositSimSol] = useState<string>("0.8");
  const [depositSimResult, setDepositSimResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [devnetBusy, setDevnetBusy] = useState(false);
  const [devnetResult, setDevnetResult] = useState<DevnetExecutionResult | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const fetchSentinel = useCallback(async () => {
    setLoadingSentinel(true);
    setSentinelError(null);
    try {
      const res = await fetch("/api/sentinel", { cache: "no-store" });
      const data = (await res.json()) as SentinelResponse & { error?: string };
      if (!res.ok || data.error) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setSentinel(data);
    } catch (err) {
      setSentinelError(err instanceof Error ? err.message : "Failed to load watchtower");
    } finally {
      setLoadingSentinel(false);
    }
  }, []);

  const runInvestigation = useCallback(
    async (assetId: string, chaosScenario: ChaosScenarioId = "NONE") => {
      setSelectedAssetId(assetId);
      setInvestigating(true);
      setInvestigateError(null);
      setDepositSimResult(null);
      try {
        const res = await fetch("/api/investigate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assetId, chaosScenario }),
        });
        const data = (await res.json()) as IncidentDossier & { error?: string };
        if (!res.ok || data.error) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        setDossier(data);
      } catch (err) {
        setInvestigateError(err instanceof Error ? err.message : "Investigation error");
      } finally {
        setInvestigating(false);
      }
    },
    []
  );

  useEffect(() => {
    void fetchSentinel();
    void runInvestigation("blsh", "NONE");
  }, [fetchSentinel, runInvestigation]);

  const selectedAssessment = useMemo(() => {
    if (dossier && dossier.assetId === selectedAssetId) {
      return dossier.assessment;
    }
    return sentinel?.assessments.find((a) => a.asset.id === selectedAssetId) ?? null;
  }, [dossier, selectedAssetId, sentinel]);

  const summaryStats = useMemo(() => {
    const list = sentinel?.assessments ?? [];
    const verifiedFeeds = list.filter((a) => a.chainlink?.ownerVerified).length;
    const totalDexTvl = list.reduce((s, a) => s + a.coingecko.totalDexLiquidityUsd, 0);
    const peakSpread = list.reduce(
      (max, a) => Math.max(max, a.oracleVsVwapSpreadBps ?? 0),
      0
    );
    const activeAlerts = list.filter((a) => a.mandatoryOnchainTier !== "NORMAL").length;
    return { verifiedFeeds, totalFeeds: list.length, totalDexTvl, peakSpread, activeAlerts };
  }, [sentinel]);

  const handleSimulateDeposit = () => {
    if (!dossier) return;
    const amt = Number(depositSimSol);
    if (!Number.isFinite(amt) || amt <= 0) {
      setDepositSimResult({ ok: false, message: "Error::ZeroDepositAmount — enter a positive SOL amount." });
      return;
    }
    if (dossier.recommendedTier === "PAUSED" || !dossier.depositsEnabled) {
      setDepositSimResult({
        ok: false,
        message: `REVERTED [TailGuardError::VaultPausedBySentinel] — Circuit breaker halted ${dossier.assetSymbol} vault (LTV 0%, deposits disabled).`,
      });
      return;
    }
    if (dossier.assessment.oracleStale) {
      setDepositSimResult({
        ok: false,
        message: `REVERTED [TailGuardError::StaleOracleFeed] — Chainlink feed age (${formatAge(dossier.assessment.chainlink?.ageSecs)}) exceeds vault max_staleness_secs.`,
      });
      return;
    }
    if (dossier.recommendedTier === "GUARDED" && amt > 0.5) {
      setDepositSimResult({
        ok: false,
        message: `REVERTED [TailGuardError::GuardedDepositCapExceeded] — ${amt} SOL exceeds 0.50 SOL GUARDED mode cap (LTV capped at ${dossier.recommendedLtvBps / 100}%).`,
      });
      return;
    }
    setDepositSimResult({
      ok: true,
      message: `ACCEPTED — ${amt} SOL deposit passed live Chainlink freshness + ${dossier.recommendedTier} tier guardrails (active LTV ${dossier.recommendedLtvBps / 100}%).`,
    });
  };

  const handleDevnetAction = async (
    action: "evaluate_and_enforce" | "deposit_guarded" | "reset_vault"
  ) => {
    if (!dossier) return;
    setDevnetBusy(true);
    setDevnetResult(null);
    try {
      const res = await fetch("/api/enforce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          assetId: dossier.assetId,
          poolVwapUsd:
            dossier.assessment.coingecko.dexVwapUsd ??
            dossier.assessment.chainlink?.priceUsd ??
            50,
          poolLiquidityUsd: dossier.assessment.coingecko.totalDexLiquidityUsd,
          requestedTier: dossier.recommendedTier,
          incidentHashHex: dossier.sha256Hash,
          depositSol: 0.01,
        }),
      });
      const data = (await res.json()) as DevnetExecutionResult & { error?: string };
      if (!res.ok || data.error) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setDevnetResult(data);
    } catch (err) {
      setDevnetResult({
        action,
        cluster: "devnet",
        programId: dossier.anchorInstruction.programId,
        signerPubkey: "",
        vaultPda: dossier.anchorInstruction.vaultPda,
        initializedNow: false,
        signature: null,
        solscanUrl: null,
        status: "REVERTED_ONCHAIN",
        message: err instanceof Error ? err.message : "Devnet request failed",
        vaultState: null,
      });
    } finally {
      setDevnetBusy(false);
    }
  };

  const handleCopy = (label: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 1600);
  };

  return (
    <div className="min-h-screen bg-[#07090D] bg-terminal-grid text-slate-100">
      {/* Top Mission Control Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#07090D]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:flex-nowrap">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Shield className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-white">
                  TAILGUARD
                </h1>
                <span className="whitespace-nowrap rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-slate-300">
                  Solana Oracle Sentinel
                </span>
              </div>
              <p className="truncate text-xs text-slate-400">
                Chainlink Feeds × CoinGecko Long-Tail Pools × AI Forensics × Anchor Circuit Breaker
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#375BD2]/35 bg-[#375BD2]/10 px-2.5 py-1 font-mono text-[11px] text-blue-300">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-400" />
              Chainlink OCR2 Live
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#8DC63F]/35 bg-[#8DC63F]/10 px-2.5 py-1 font-mono text-[11px] text-lime-300">
              <Database className="h-3 w-3" />
              CoinGecko: {sentinel?.coingeckoTier ?? "loading…"}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 font-mono text-[11px] text-slate-300">
              <Cpu className="h-3 w-3 text-emerald-400" />
              {sentinel?.llmProvider === "anthropic"
                ? `Claude (${sentinel.llmModel ?? "claude-opus-5-5"})`
                : sentinel?.llmConfigured
                ? `LLM (${sentinel.llmModel ?? "openai"})`
                : "Grounded Forensic Mode"}
            </span>
            <button
              onClick={() => void fetchSentinel()}
              disabled={loadingSentinel}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSentinel ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6">
        {/* KPI Telemetry Strip */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800/90 bg-[#0C1017] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Verified Chainlink Feeds</span>
              <Activity className="h-3.5 w-3.5 text-blue-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-white">
                {summaryStats.verifiedFeeds}/{summaryStats.totalFeeds || 8}
              </span>
              <span className="font-mono text-[11px] text-emerald-400">
                HEvSKofv…
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Direct zero-CPI Solana Mainnet OCR2 reads
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-[#0C1017] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Tracked Solana DEX Liquidity</span>
              <Layers className="h-3.5 w-3.5 text-lime-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-white">
              {formatUsd(summaryStats.totalDexTvl, true)}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Aggregated across CoinGecko Solana pools
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-[#0C1017] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Peak Live Oracle-vs-DEX Basis</span>
              <Zap className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-white">
                {summaryStats.peakSpread} bps
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                ({(summaryStats.peakSpread / 100).toFixed(2)}%)
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Liquidity-weighted VWAP vs Chainlink spot
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-[#0C1017] p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Live Circuit-Breaker Triggers</span>
              <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums text-white">
                {summaryStats.activeAlerts}
              </span>
              <span className="font-mono text-[11px] text-amber-300">
                {summaryStats.activeAlerts > 0 ? "Actionable" : "All Nominal"}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Includes live TradFi weekend staleness (BLSH)
            </p>
          </div>
        </section>

        {sentinelError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            Watchtower RPC/API warning: {sentinelError}
          </div>
        )}

        {/* Main 2-Column Mission Control Grid */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* LEFT COLUMN (7 cols): Live Watchtower + CoinGecko Pool Inspector */}
          <div className="space-y-5 xl:col-span-7">
            <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-[#0C1017]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Live Chainlink × CoinGecko Watchtower
                  </h2>
                  <p className="text-xs text-slate-400">
                    Click any collateral asset to inspect Solana DEX pools and run the 6-tool AI Forensic Agent
                  </p>
                </div>
                {sentinel?.generatedAt && (
                  <span className="font-mono text-[11px] text-slate-500">
                    Synced {new Date(sentinel.generatedAt).toLocaleTimeString()}
                  </span>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800/70 bg-slate-950/60 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="px-4 py-2.5">Asset</th>
                      <th className="px-3 py-2.5 text-right">Chainlink Oracle</th>
                      <th className="px-3 py-2.5 text-right">Solana DEX VWAP</th>
                      <th className="px-3 py-2.5 text-right">Spread</th>
                      <th className="px-3 py-2.5 text-right">DEX TVL</th>
                      <th className="px-3 py-2.5">Vault Tier</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {loadingSentinel && !sentinel
                      ? Array.from({ length: 6 }).map((_, i) => (
                          <tr key={i} className="animate-pulse">
                            <td colSpan={7} className="px-4 py-3.5">
                              <div className="h-4 rounded bg-slate-800/70" />
                            </td>
                          </tr>
                        ))
                      : sentinel?.assessments.map((row) => {
                          const isSelected = row.asset.id === selectedAssetId;
                          return (
                            <tr
                              key={row.asset.id}
                              onClick={() => void runInvestigation(row.asset.id, "NONE")}
                              className={`cursor-pointer transition ${
                                isSelected
                                  ? "bg-slate-800/55"
                                  : "hover:bg-slate-900/70"
                              }`}
                            >
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-sm font-semibold text-white">
                                    {row.asset.symbol}
                                  </span>
                                  <span className="whitespace-nowrap rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
                                    {row.asset.category.replace("_", " ")}
                                  </span>
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500">
                                  {row.asset.chainlinkPairLabel}
                                </div>
                              </td>

                              <td className="px-3 py-3 text-right font-mono tabular-nums">
                                <div className="text-slate-100">
                                  {formatUsd(row.chainlink?.priceUsd)}
                                </div>
                                <div
                                  className={`mt-0.5 inline-flex items-center gap-1 text-[10px] ${
                                    row.oracleSeverelyStale
                                      ? "text-rose-400"
                                      : row.oracleStale
                                      ? "text-amber-400"
                                      : "text-slate-500"
                                  }`}
                                >
                                  <Clock className="h-2.5 w-2.5" />
                                  {formatAge(row.chainlink?.ageSecs)}
                                </div>
                              </td>

                              <td className="px-3 py-3 text-right font-mono tabular-nums">
                                <div className="text-slate-200">
                                  {formatUsd(
                                    row.coingecko.dexVwapUsd ?? row.coingecko.globalPriceUsd
                                  )}
                                </div>
                                <div className="mt-0.5 text-[10px] text-slate-500">
                                  {row.coingecko.pools.length} pools
                                </div>
                              </td>

                              <td className="whitespace-nowrap px-3 py-3 text-right font-mono tabular-nums">
                                <span
                                  className={
                                    (row.oracleVsVwapSpreadBps ?? 0) >= row.asset.pauseSpreadBps
                                      ? "font-semibold text-rose-400"
                                      : (row.oracleVsVwapSpreadBps ?? 0) >=
                                        row.asset.guardedSpreadBps
                                      ? "font-semibold text-amber-300"
                                      : "text-emerald-300"
                                  }
                                >
                                  {row.oracleVsVwapSpreadBps !== null
                                    ? `${row.oracleVsVwapSpreadBps} bps`
                                    : row.oracleSeverelyStale
                                    ? "STALE"
                                    : "—"}
                                </span>
                              </td>

                              <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-300">
                                {row.coingecko.totalDexLiquidityUsd > 0
                                  ? formatUsd(row.coingecko.totalDexLiquidityUsd, true)
                                  : "Off-hours"}
                              </td>

                              <td className="px-3 py-3">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${tierBadgeClass(
                                    row.mandatoryOnchainTier
                                  )}`}
                                >
                                  <TierIcon tier={row.mandatoryOnchainTier} className="h-3 w-3" />
                                  {row.mandatoryOnchainTier}
                                </span>
                              </td>

                              <td className="px-4 py-3 text-right">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void runInvestigation(row.asset.id, "NONE");
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[10px] text-slate-200 transition hover:border-emerald-500/50 hover:text-emerald-300"
                                >
                                  <Search className="h-3 w-3" />
                                  Audit
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* CoinGecko Long-Tail Solana Pool Breakdown for Selected Asset */}
            <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-[#0C1017]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-lime-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Long-Tail Solana DEX Pool Matrix —{" "}
                    <span className="font-mono text-emerald-300">
                      {selectedAssessment?.asset.symbol ?? selectedAssetId.toUpperCase()}
                    </span>
                  </h3>
                  {selectedAssessment?.chaosApplied && (
                    <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] text-rose-300">
                      CHAOS: {selectedAssessment.chaosApplied}
                    </span>
                  )}
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  Chainlink Ref: {formatUsd(selectedAssessment?.chainlink?.priceUsd)}
                </span>
              </div>

              {selectedAssessment && selectedAssessment.coingecko.pools.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800/70 bg-slate-950/60 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                        <th className="px-4 py-2">Pool / DEX</th>
                        <th className="px-3 py-2 text-right">Pool Price</th>
                        <th className="px-3 py-2 text-right">vs Chainlink</th>
                        <th className="px-3 py-2 text-right">Reserve TVL</th>
                        <th className="px-3 py-2 text-right">24h Vol</th>
                        <th className="px-4 py-2 text-right">24h Buys / Sells</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50 font-mono">
                      {selectedAssessment.coingecko.pools.slice(0, 6).map((pool) => {
                        const ref = selectedAssessment.chainlink?.priceUsd ?? 0;
                        const spreadBps =
                          ref > 0 ? Math.round((Math.abs(ref - pool.priceUsd) / ref) * 10_000) : 0;
                        const isOutlier = spreadBps >= selectedAssessment.asset.guardedSpreadBps;
                        return (
                          <tr
                            key={pool.poolAddress}
                            className={isOutlier ? "bg-rose-500/5" : ""}
                          >
                            <td className="px-4 py-2.5">
                              <div className="font-sans text-xs font-medium text-slate-200">
                                {pool.name}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {pool.dex} · {pool.poolAddress.slice(0, 8)}…
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-200">
                              {formatUsd(pool.priceUsd)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              <span
                                className={
                                  spreadBps >= selectedAssessment.asset.pauseSpreadBps
                                    ? "font-semibold text-rose-400"
                                    : isOutlier
                                    ? "text-amber-300"
                                    : "text-emerald-300"
                                }
                              >
                                {spreadBps} bps
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                              {formatUsd(pool.reserveUsd, true)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-400">
                              {formatUsd(pool.volume24hUsd, true)}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums text-[11px]">
                              <span className="text-emerald-400">{pool.buys24h}</span>
                              <span className="text-slate-600"> / </span>
                              <span className="text-rose-400">{pool.sells24h}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="px-4 py-6 text-xs text-slate-400">
                  {selectedAssessment?.asset.marketHoursOnly
                    ? "Bullish BLSH is a live Solana Mainnet Chainlink TradFi equity feed (no 24/7 SPL DEX pool active). Trigger 'Weekend Equity Staleness' on the right to simulate an off-hours wrapped RWA pool spread."
                    : "Select an asset above to inspect live CoinGecko Solana DEX pool depth."}
                </div>
              )}
            </section>

            {/* Live Solana Devnet Chainlink Feeds Mirror */}
            {sentinel && sentinel.devnetFeeds.length > 0 && (
              <section className="rounded-xl border border-slate-800/90 bg-[#0C1017] p-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Live Solana Devnet Chainlink Feeds (On-Chain Circuit Breaker Targets)
                    </h3>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500">
                    Anchor Program: {sentinel.programId.slice(0, 10)}…
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {sentinel.devnetFeeds.map((df) => (
                    <a
                      key={df.feedAddress}
                      href={`https://solscan.io/account/${df.feedAddress}?cluster=devnet`}
                      target="_blank"
                      rel="noreferrer"
                      className="group rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 transition hover:border-blue-500/40"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[11px] font-medium text-slate-200">
                          {df.description || "Feed"}
                        </span>
                        <ArrowUpRight className="h-3 w-3 text-slate-600 group-hover:text-blue-400" />
                      </div>
                      <div className="mt-1 font-mono text-xs tabular-nums text-emerald-300">
                        {formatUsd(df.priceUsd)}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                        age {df.ageSecs}s · slot {df.slot}
                      </div>
                    </a>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* RIGHT COLUMN (5 cols): Chaos Replay + AI Incident Investigator + On-Chain Circuit Breaker */}
          <div className="space-y-5 xl:col-span-5">
            {/* Chaos / Stress Replay Bar */}
            <section className="rounded-xl border border-slate-800/90 bg-[#0C1017] p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Flame className="h-4 w-4 text-amber-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Stress Replay & False-Positive Testbench
                  </h2>
                </div>
                <span className="font-mono text-[10px] text-slate-500">
                  1-Click Judge Demo
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Markets calm right now? Inject a realistic stress event to watch the AI Agent investigate live data and trip (or reject!) the on-chain circuit breaker.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                {CHAOS_SCENARIOS.map((sc) => {
                  const active = dossier?.chaosScenario === sc.id;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      disabled={investigating}
                      onClick={() => void runInvestigation(sc.targetAssetId, sc.id)}
                      className={`rounded-lg border px-3 py-2 text-left transition disabled:opacity-50 ${
                        active
                          ? "border-amber-400/60 bg-amber-500/12"
                          : "border-slate-800 bg-slate-950/80 hover:border-slate-600"
                      }`}
                    >
                      <div className="font-mono text-[11px] font-semibold text-slate-100">
                        {sc.label}
                      </div>
                      <div className="mt-1 text-[10px] leading-snug text-slate-400">
                        {sc.expectedOutcome}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* AI Incident Dossier */}
            <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-[#0C1017]">
              <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
                <div className="flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-emerald-400" />
                  <h2 className="text-sm font-semibold text-white">
                    AI Incident Investigator Dossier
                  </h2>
                </div>
                {dossier && (
                  <span className="font-mono text-[10px] text-slate-500">
                    {dossier.dossierId}
                  </span>
                )}
              </div>

              {investigating ? (
                <div className="space-y-3 p-5">
                  <div className="flex items-center gap-2 font-mono text-xs text-emerald-300">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Running 6 live tools (Chainlink RPC + CoinGecko Pools/OHLCV + SPL Audit)…
                  </div>
                  <div className="h-24 animate-pulse rounded-lg bg-slate-900/90" />
                  <div className="h-32 animate-pulse rounded-lg bg-slate-900/70" />
                </div>
              ) : investigateError ? (
                <div className="p-4 text-xs text-rose-300">{investigateError}</div>
              ) : dossier ? (
                <div className="space-y-4 p-4">
                  {/* Top Verdict Banner */}
                  <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-semibold ${tierBadgeClass(
                          dossier.recommendedTier
                        )}`}
                      >
                        <TierIcon tier={dossier.recommendedTier} className="h-3.5 w-3.5" />
                        VERDICT: {dossier.recommendedTier}
                      </span>
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                          {dossier.classification}
                        </span>
                        <span className="text-emerald-400">
                          {dossier.confidencePct}% conf
                        </span>
                      </div>
                    </div>

                    <h3 className="mt-2.5 text-sm font-semibold text-white">
                      {dossier.headline}
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                      {dossier.executiveSummary}
                    </p>

                    <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-800/80 pt-3 font-mono text-[11px]">
                      <div>
                        <div className="text-[10px] text-slate-500">Active LTV</div>
                        <div className="font-semibold text-white">
                          {(dossier.recommendedLtvBps / 100).toFixed(0)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Deposits</div>
                        <div
                          className={
                            dossier.depositsEnabled
                              ? "font-semibold text-emerald-400"
                              : "font-semibold text-rose-400"
                          }
                        >
                          {dossier.depositsEnabled ? "ENABLED" : "HALTED"}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">On-Chain Floor</div>
                        <div className="font-semibold text-slate-200">
                          {dossier.mandatoryOnchainFloorTier}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Why Not a Simple `if` Rule Callout */}
                  <div className="rounded-lg border border-blue-500/25 bg-blue-500/5 p-3">
                    <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-blue-300">
                      Why AI Investigation &gt; Static Threshold Cron
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-300">
                      {dossier.whyNotSimpleIfRule}
                    </p>
                  </div>

                  {/* Evidence & Action Plan */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
                      <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                        Cited Evidence
                      </div>
                      <ul className="mt-2 space-y-1.5 text-[11px] leading-snug text-slate-300">
                        {dossier.evidenceBullets.map((b, idx) => (
                          <li key={idx} className="flex gap-1.5">
                            <span className="text-emerald-400">•</span>
                            <span>{b}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
                      <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                        Protocol Actions
                      </div>
                      <ul className="mt-2 space-y-1.5 text-[11px] leading-snug text-slate-300">
                        {dossier.recommendedActionPlan.map((act, idx) => (
                          <li key={idx} className="flex gap-1.5">
                            <span className="font-mono text-amber-400">{idx + 1}.</span>
                            <span>{act}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* 6-Step Verifiable Tool Trace */}
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Verifiable 6-Step Tool-Call Trace
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        Engine: {dossier.modelUsed}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {dossier.toolTrace.map((t) => (
                        <div
                          key={t.step}
                          className="rounded-lg border border-slate-800/80 bg-slate-950/75 px-3 py-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[10px] text-slate-500">
                                #{t.step}
                              </span>
                              <span className="font-mono text-[11px] font-medium text-slate-200">
                                {t.toolName}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[9px] ${
                                  t.source === "CoinGecko API"
                                    ? "bg-lime-500/15 text-lime-300"
                                    : t.source === "Chainlink Solana RPC"
                                    ? "bg-blue-500/15 text-blue-300"
                                    : t.source === "TailGuard Anchor"
                                    ? "bg-emerald-500/15 text-emerald-300"
                                    : "bg-slate-800 text-slate-300"
                                }`}
                              >
                                {t.source}
                              </span>
                            </div>
                            <span className="font-mono text-[10px] text-slate-500">
                              {t.latencyMs}ms
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-400">{t.summary}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Anchor Circuit Breaker On-Chain Payload + Guardrail Test */}
                  <div className="rounded-lg border border-emerald-500/25 bg-emerald-950/15 p-3.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-emerald-300">
                        <Lock className="h-3.5 w-3.5" />
                        Solana Anchor Circuit-Breaker Payload
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(
                            "ix",
                            dossier.anchorInstruction.serializedDataBase64
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-200 hover:bg-emerald-500/20"
                      >
                        <Copy className="h-2.5 w-2.5" />
                        {copiedField === "ix" ? "Copied Base64" : "Copy Borsh Ix"}
                      </button>
                    </div>

                    <div className="mt-2.5 space-y-1 font-mono text-[10px] text-slate-300">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Program ID:</span>
                        <span className="truncate">{dossier.anchorInstruction.programId}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Vault PDA:</span>
                        <span className="truncate">{dossier.anchorInstruction.vaultPda}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Dossier SHA-256:</span>
                        <span className="truncate text-emerald-300">
                          0x{dossier.sha256Hash.slice(0, 28)}…
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Borsh Instruction:</span>
                        <span className="text-slate-200">
                          {dossier.anchorInstruction.instructionName} (
                          {dossier.anchorInstruction.serializedByteLength} bytes, disc{" "}
                          {dossier.anchorInstruction.discriminatorHex})
                        </span>
                      </div>
                    </div>

                    {/* Live Solana Devnet On-Chain Execution Controls */}
                    <div className="mt-3 border-t border-emerald-500/20 pt-3">
                      <div className="flex items-center justify-between text-[11px] font-medium text-emerald-200">
                        <span>Live Solana Devnet On-Chain Enforcement</span>
                        <span className="font-mono text-[10px] text-emerald-400/80">
                          cluster=devnet
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          disabled={devnetBusy}
                          onClick={() => void handleDevnetAction("evaluate_and_enforce")}
                          className="rounded-md border border-emerald-500/45 bg-emerald-500/20 px-2 py-1.5 font-mono text-[10px] font-semibold text-emerald-100 transition hover:bg-emerald-500/30 disabled:opacity-50"
                        >
                          {devnetBusy ? "Sending…" : "Enforce On-Chain"}
                        </button>
                        <button
                          type="button"
                          disabled={devnetBusy}
                          onClick={() => void handleDevnetAction("deposit_guarded")}
                          className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1.5 font-mono text-[10px] font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                        >
                          Test 0.01 SOL Dep
                        </button>
                        <button
                          type="button"
                          disabled={devnetBusy}
                          onClick={() => void handleDevnetAction("reset_vault")}
                          className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-[10px] font-semibold text-slate-200 transition hover:border-slate-500 disabled:opacity-50"
                        >
                          Reset Vault
                        </button>
                      </div>

                      {devnetResult && (
                        <div
                          className={`mt-2 space-y-1.5 rounded-md border px-2.5 py-2 font-mono text-[10px] ${
                            devnetResult.status === "CONFIRMED"
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                              : devnetResult.status === "NOT_DEPLOYED"
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                              : "border-rose-500/40 bg-rose-500/10 text-rose-200"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">
                              [{devnetResult.status}] {devnetResult.action}
                            </span>
                            {devnetResult.solscanUrl && (
                              <a
                                href={devnetResult.solscanUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-0.5 text-emerald-300 underline"
                              >
                                Solscan <ArrowUpRight className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                          <div className="text-[10px] opacity-90">{devnetResult.message}</div>
                          {devnetResult.vaultState && (
                            <div className="border-t border-white/10 pt-1 text-[10px] text-slate-300">
                              On-chain PDA: tier={devnetResult.vaultState.riskTier} · LTV=
                              {devnetResult.vaultState.activeLtvBps / 100}% · deposits=
                              {devnetResult.vaultState.depositsEnabled ? "OPEN" : "HALTED"} ·
                              incidents={devnetResult.vaultState.incidentCount}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Interactive Deposit Guardrail Simulator */}
                    <div className="mt-3 border-t border-emerald-500/20 pt-3">
                      <div className="text-[11px] font-medium text-slate-200">
                        Test Vault Deposit Under Current Circuit-Breaker State
                      </div>
                      <div className="mt-2 flex gap-2">
                        <input
                          type="number"
                          step="0.1"
                          min="0.01"
                          value={depositSimSol}
                          onChange={(e) => setDepositSimSol(e.target.value)}
                          className="w-28 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                          aria-label="Test deposit amount in SOL"
                        />
                        <button
                          type="button"
                          onClick={handleSimulateDeposit}
                          className="flex-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 font-mono text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25"
                        >
                          Simulate `deposit_guarded` ({depositSimSol} SOL)
                        </button>
                      </div>
                      {depositSimResult && (
                        <div
                          className={`mt-2 flex items-start gap-1.5 rounded-md border px-2.5 py-2 font-mono text-[11px] ${
                            depositSimResult.ok
                              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                              : "border-rose-500/40 bg-rose-500/12 text-rose-200"
                          }`}
                        >
                          {depositSimResult.ok ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          ) : (
                            <ShieldOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                          )}
                          <span>{depositSimResult.message}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        </div>

        {/* Footer with Mandatory CoinGecko Attribution */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4 pb-6 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-[#8DC63F]" />
            <span>
              Market prices, OHLCV history, and Solana on-chain DEX pool data powered by{" "}
              <a
                href="https://www.coingecko.com/en/api"
                target="_blank"
                rel="noreferrer"
                className="font-medium text-lime-300 underline decoration-lime-500/40 underline-offset-2 hover:text-lime-200"
              >
                CoinGecko API
              </a>
              .
            </span>
          </div>
          <div className="font-mono text-[11px] text-slate-500">
            Chainlink Solana OCR2 Store: HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny · Built for Superteam Long Tail Hackathon
          </div>
        </footer>
      </main>
    </div>
  );
}
