import crypto from "crypto";
import {
  fetchChainlinkFeedsBatch,
  inspectSplMintAuthority,
  SplMintAuthorityInfo,
} from "../chainlink";
import {
  aggregatePoolsMetrics,
  fetchCoinGeckoOhlc,
  fetchCoinGeckoSimplePrices,
  fetchSolanaTokenPools,
} from "../coingecko";
import { getAssetById } from "../registry";
import {
  AssetRiskAssessment,
  ChaosScenarioId,
  evaluateAssetRisk,
  RiskTier,
  tierToNum,
} from "../risk-engine";
import {
  AnchorInstructionPreview,
  buildEvaluateInstructionPreview,
} from "../solana-vault";

export type RootCauseClassification =
  | "LIQUIDITY_DRAIN_DISLOCATION"
  | "ORACLE_MARKET_HOURS_STALE"
  | "SINGLE_POOL_SPOOF_NOISE"
  | "DEPEG_OR_WRAPPED_DRIFT"
  | "MACRO_VOLATILITY_SPIKE"
  | "HEALTHY_NOMINAL";

export interface AgentToolTraceStep {
  step: number;
  toolName: string;
  source: "Chainlink Solana RPC" | "CoinGecko API" | "Solana RPC" | "TailGuard Anchor";
  endpointOrAccount: string;
  latencyMs: number;
  status: "OK" | "WARN" | "ALERT";
  summary: string;
  metrics: Record<string, string | number | boolean | null>;
}

export interface IncidentDossier {
  dossierId: string;
  timestampIso: string;
  assetId: string;
  assetSymbol: string;
  chaosScenario: ChaosScenarioId;
  reasoningMode: "anthropic-llm" | "openai-llm" | "grounded-deterministic";
  modelUsed: string;
  classification: RootCauseClassification;
  confidencePct: number;
  recommendedTier: RiskTier;
  mandatoryOnchainFloorTier: RiskTier;
  recommendedLtvBps: number;
  depositsEnabled: boolean;
  headline: string;
  executiveSummary: string;
  whyNotSimpleIfRule: string;
  evidenceBullets: string[];
  recommendedActionPlan: string[];
  sha256Hash: string;
  toolTrace: AgentToolTraceStep[];
  assessment: AssetRiskAssessment;
  anchorInstruction: AnchorInstructionPreview;
  mintAudit: SplMintAuthorityInfo;
}

interface LlmVerdict {
  classification: RootCauseClassification;
  confidencePct: number;
  recommendedTier: RiskTier;
  headline: string;
  executiveSummary: string;
  whyNotSimpleIfRule: string;
  evidenceBullets: string[];
  recommendedActionPlan: string[];
}

function buildDeterministicVerdict(
  assessment: AssetRiskAssessment,
  ohlcVolatilityPct: number | null,
  mintAudit: SplMintAuthorityInfo
): LlmVerdict {
  const {
    asset,
    chainlink,
    coingecko,
    oracleVsVwapSpreadBps,
    oracleVsWorstPoolSpreadBps,
    worstPool,
    cexVsDexSpreadBps,
    oracleStale,
    oracleSeverelyStale,
    mandatoryOnchainTier,
  } = assessment;

  const vwapSpread = oracleVsVwapSpreadBps ?? 0;
  const worstSpread = oracleVsWorstPoolSpreadBps ?? 0;
  const worstLiq = worstPool?.reserveUsd ?? 0;

  // Case 1: TradFi market-hours staleness (real live BLSH behavior!)
  if (asset.marketHoursOnly && (oracleStale || oracleSeverelyStale)) {
    const staleHrs = chainlink ? (chainlink.ageSecs / 3600).toFixed(1) : "24+";
    const tier: RiskTier = oracleSeverelyStale || vwapSpread >= asset.pauseSpreadBps ? "PAUSED" : "GUARDED";
    return {
      classification: "ORACLE_MARKET_HOURS_STALE",
      confidencePct: 96,
      recommendedTier: tier,
      headline: `${asset.symbol} Chainlink equity oracle paused outside TradFi hours (${staleHrs}h stale)`,
      executiveSummary: `Chainlink ${asset.chainlinkPairLabel} last updated ${staleHrs}h ago at $${chainlink?.priceUsd.toFixed(4) ?? "N/A"} (TradFi market close). Off-hours Solana liquidity shows ${vwapSpread} bps divergence with $${Math.round(coingecko.totalDexLiquidityUsd).toLocaleString()} depth. Enforcing ${tier} protects lenders from stale-price arbitrage until market reopen.`,
      whyNotSimpleIfRule:
        "A naive price-only alert treats off-hours equity drift identically to a token hack. TailGuard cross-checks Chainlink heartbeat semantics, market-hours metadata, and Solana off-hours pool liquidity to apply targeted market-hours protection instead of permanent delisting.",
      evidenceBullets: [
        `Chainlink ${asset.chainlinkPairLabel} owner verified (${chainlink?.owner.slice(0, 8)}…), age = ${staleHrs}h (limit ${(asset.maxStalenessSecs / 3600).toFixed(1)}h).`,
        `Off-hours Solana DEX VWAP diverges by ${vwapSpread} bps vs last Chainlink close.`,
        `On-chain Anchor circuit breaker enforces mandatory ${mandatoryOnchainTier} floor automatically.`,
      ],
      recommendedActionPlan: [
        `Transition vault PDA to ${tier} (LTV → ${tier === "PAUSED" ? "0%" : `${asset.guardedLtvBps / 100}%`}).`,
        "Hold new borrows & collateral deposits until Chainlink resumes fresh market-hours rounds.",
        "Auto-recheck freshness at TradFi market open before permitting authority reset.",
      ],
    };
  }

  // Case 2: Thin-pool spoof trap (false-positive resistance!)
  if (
    worstSpread >= asset.pauseSpreadBps &&
    vwapSpread < asset.guardedSpreadBps &&
    worstLiq < 50_000 &&
    coingecko.totalDexLiquidityUsd > 500_000
  ) {
    return {
      classification: "SINGLE_POOL_SPOOF_NOISE",
      confidencePct: 93,
      recommendedTier: "ELEVATED",
      headline: `Isolated thin-pool wick on ${worstPool?.name ?? "pool"} (${worstSpread} bps) — deep liquidity intact`,
      executiveSummary: `One unverified/thin pool ($${Math.round(worstLiq).toLocaleString()} TVL) prints a ${worstSpread} bps dislocation vs Chainlink ${asset.chainlinkPairLabel}, but liquidity-weighted Solana DEX VWAP across $${Math.round(coingecko.totalDexLiquidityUsd).toLocaleString()} remains within ${vwapSpread} bps. Downgrading alert to ELEVATED avoids an unnecessary protocol-wide halt.`,
      whyNotSimpleIfRule:
        "A static `if max_pool_spread > 3% then PAUSE` rule would be weaponized by an attacker spending <$20k to grief the protocol into halting. By cross-referencing CoinGecko pool reserve distribution and CEX global price, TailGuard isolates the spoof pool and keeps healthy markets open.",
      evidenceBullets: [
        `Outlier pool ${worstPool?.name} holds only $${Math.round(worstLiq).toLocaleString()} (<${((worstLiq / Math.max(1, coingecko.totalDexLiquidityUsd)) * 100).toFixed(2)}% of Solana TVL).`,
        `Liquidity-weighted Solana VWAP spread is only ${vwapSpread} bps vs Chainlink $${chainlink?.priceUsd.toFixed(4) ?? "N/A"}.`,
        `CoinGecko global CEX price confirms macro stability (${cexVsDexSpreadBps ?? 0} bps CEX/DEX basis).`,
      ],
      recommendedActionPlan: [
        "Set vault tier to ELEVATED (keep deposits open, normal LTV preserved).",
        `Blacklist outlier pool ${worstPool?.poolAddress.slice(0, 10)}… from liquidation routing.`,
        "Continue 15-second CoinGecko pool monitoring for contagion into primary venues.",
      ],
    };
  }

  // Case 3: Severe broad liquidity drain / dislocation
  if (vwapSpread >= asset.pauseSpreadBps || (vwapSpread >= asset.guardedSpreadBps && (coingecko.buySellRatio ?? 1) < 0.45)) {
    const tier: RiskTier =
      vwapSpread >= asset.pauseSpreadBps || mandatoryOnchainTier === "PAUSED" ? "PAUSED" : "GUARDED";
    return {
      classification: "LIQUIDITY_DRAIN_DISLOCATION",
      confidencePct: 95,
      recommendedTier: tier,
      headline: `Broad Solana DEX dislocation on ${asset.symbol} (${vwapSpread} bps) with liquidity stress`,
      executiveSummary: `Solana DEX VWAP ($${coingecko.dexVwapUsd?.toFixed(4) ?? "N/A"}) diverged ${vwapSpread} bps from Chainlink ${asset.chainlinkPairLabel} ($${chainlink?.priceUsd.toFixed(4) ?? "N/A"}) across $${Math.round(coingecko.totalDexLiquidityUsd).toLocaleString()} remaining depth (buy/sell ratio ${coingecko.buySellRatio?.toFixed(2) ?? "N/A"}x, $50k exit impact ~${coingecko.estimated50kSlippageBps ? (coingecko.estimated50kSlippageBps / 100).toFixed(1) : "N/A"}%). Immediate on-chain ${tier} enforcement required to block bad-debt minting.`,
      whyNotSimpleIfRule:
        "TailGuard fuses live Chainlink on-chain pricing with CoinGecko multi-pool depth, buy/sell skew, and $50k exit-slippage modeling to confirm systemic liquidity drain across venues—then binds the SHA-256 incident dossier into the Solana Anchor circuit breaker.",
      evidenceBullets: [
        `Chainlink ${asset.chainlinkPairLabel} = $${chainlink?.priceUsd.toFixed(4)} vs Solana DEX VWAP = $${coingecko.dexVwapUsd?.toFixed(4)} (${vwapSpread} bps spread).`,
        `Buy/sell ratio collapsed to ${coingecko.buySellRatio?.toFixed(2) ?? "N/A"}x with total tracked Solana pool depth at $${Math.round(coingecko.totalDexLiquidityUsd).toLocaleString()}.`,
        `7-day CoinGecko OHLCV range volatility: ${ohlcVolatilityPct !== null ? `${ohlcVolatilityPct.toFixed(1)}%` : "unavailable"}; SPL freeze authority: ${mintAudit.freezeAuthority ? "ACTIVE" : "revoked"}.`,
      ],
      recommendedActionPlan: [
        `Broadcast TailGuard Anchor \`evaluate_and_enforce\` → ${tier} (LTV → ${tier === "PAUSED" ? "0%" : `${asset.guardedLtvBps / 100}%`}).`,
        "Halt new collateral deposits & widen liquidation buffers until Solana DEX depth recovers.",
        "Require protocol authority manual `reset_vault` only after fresh Chainlink round confirms convergence.",
      ],
    };
  }

  // Case 4: Stablecoin / Wrapped asset drift
  if (
    (asset.category === "STABLECOIN" || asset.category === "WRAPPED_BTC") &&
    (vwapSpread >= asset.guardedSpreadBps || (cexVsDexSpreadBps ?? 0) >= 60)
  ) {
    const tier: RiskTier = tierToNum(mandatoryOnchainTier) >= 2 ? mandatoryOnchainTier : "GUARDED";
    return {
      classification: "DEPEG_OR_WRAPPED_DRIFT",
      confidencePct: 88,
      recommendedTier: tier,
      headline: `${asset.symbol} peg/wrapper basis widening (${vwapSpread} bps vs Chainlink)`,
      executiveSummary: `${asset.symbol} shows ${vwapSpread} bps deviation against Chainlink ${asset.chainlinkPairLabel} and ${cexVsDexSpreadBps ?? 0} bps CEX/DEX basis. Tightening LTV to ${asset.guardedLtvBps / 100}% limits peg-arbitrage exposure while keeping redemptions orderly.`,
      whyNotSimpleIfRule:
        "Pegged and wrapped collateral have far tighter risk tolerances than volatile spot assets; TailGuard distinguishes wrapper-specific Solana DEX drift from underlying BTC/USD or FX moves using CoinGecko multi-venue feeds.",
      evidenceBullets: [
        `Solana DEX VWAP diverges ${vwapSpread} bps from Chainlink ${asset.chainlinkPairLabel}.`,
        `CoinGecko global CEX vs Solana DEX spread: ${cexVsDexSpreadBps ?? 0} bps.`,
        `Top pool concentration: ${coingecko.topPoolSharePct.toFixed(1)}% across ${coingecko.pools.length} Solana pools.`,
      ],
      recommendedActionPlan: [
        `Enforce ${tier} mode (cap single deposits, trim LTV to ${asset.guardedLtvBps / 100}%).`,
        "Monitor bridge/wrapper redemption queues and top Solana pool reserves.",
      ],
    };
  }

  // Case 5: Healthy / nominal
  const nominalLtvPct =
    mandatoryOnchainTier === "PAUSED"
      ? 0
      : mandatoryOnchainTier === "GUARDED"
      ? asset.guardedLtvBps / 100
      : asset.defaultLtvBps / 100;

  return {
    classification: "HEALTHY_NOMINAL",
    confidencePct: 94,
    recommendedTier: mandatoryOnchainTier,
    headline: `${asset.symbol} oracle and Solana long-tail pools are tightly aligned (${vwapSpread} bps)`,
    executiveSummary: `Chainlink ${asset.chainlinkPairLabel} ($${chainlink?.priceUsd.toFixed(4) ?? "N/A"}, age ${chainlink?.ageSecs ?? 0}s) tracks CoinGecko Solana DEX VWAP ($${coingecko.dexVwapUsd?.toFixed(4) ?? "N/A"}) within ${vwapSpread} bps across $${Math.round(coingecko.totalDexLiquidityUsd).toLocaleString()} of liquidity. No circuit-breaker intervention needed.`,
    whyNotSimpleIfRule:
      "Even in calm conditions, TailGuard verifies Chainlink account ownership, SPL mint/freeze authority, 7d CoinGecko volatility, and worst-pool tail outliers so risk teams have an auditable proof of continuous solvency.",
    evidenceBullets: [
      `Verified Chainlink OCR2 account (${chainlink?.owner.slice(0, 8)}…), round #${chainlink?.roundId ?? "N/A"}, age ${chainlink?.ageSecs ?? 0}s.`,
      `Solana DEX VWAP spread is ${vwapSpread} bps (guarded threshold: ${asset.guardedSpreadBps} bps, pause: ${asset.pauseSpreadBps} bps).`,
      `CoinGecko tracks ${coingecko.pools.length} active Solana pools ($${Math.round(coingecko.totalDexLiquidityUsd).toLocaleString()} TVL, $50k impact ~${coingecko.estimated50kSlippageBps ?? 0} bps).`,
    ],
    recommendedActionPlan: [
      `Maintain ${mandatoryOnchainTier} tier with ${nominalLtvPct}% LTV and deposits ${mandatoryOnchainTier === "PAUSED" ? "halted" : "enabled"}.`,
      "Continue continuous Chainlink-vs-CoinGecko watchtower polling.",
    ],
  };
}

function parseLlmVerdictJson(
  rawText: string,
  assessment: AssetRiskAssessment,
  fallback: LlmVerdict
): LlmVerdict {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const jsonSlice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const parsed = JSON.parse(jsonSlice) as Partial<LlmVerdict>;
  const validTiers: RiskTier[] = ["NORMAL", "ELEVATED", "GUARDED", "PAUSED"];
  let recTier: RiskTier =
    parsed.recommendedTier && validTiers.includes(parsed.recommendedTier)
      ? parsed.recommendedTier
      : fallback.recommendedTier;

  // Enforce mandatory on-chain safety floor
  if (tierToNum(recTier) < tierToNum(assessment.mandatoryOnchainTier)) {
    recTier = assessment.mandatoryOnchainTier;
  }

  return {
    classification: parsed.classification ?? fallback.classification,
    confidencePct: Math.min(
      99,
      Math.max(50, Number(parsed.confidencePct ?? fallback.confidencePct))
    ),
    recommendedTier: recTier,
    headline: parsed.headline || fallback.headline,
    executiveSummary: parsed.executiveSummary || fallback.executiveSummary,
    whyNotSimpleIfRule: parsed.whyNotSimpleIfRule || fallback.whyNotSimpleIfRule,
    evidenceBullets:
      Array.isArray(parsed.evidenceBullets) && parsed.evidenceBullets.length > 0
        ? parsed.evidenceBullets.slice(0, 4)
        : fallback.evidenceBullets,
    recommendedActionPlan:
      Array.isArray(parsed.recommendedActionPlan) && parsed.recommendedActionPlan.length > 0
        ? parsed.recommendedActionPlan.slice(0, 4)
        : fallback.recommendedActionPlan,
  };
}

function buildSynthesisPrompt(
  assessment: AssetRiskAssessment,
  trace: AgentToolTraceStep[]
): string {
  return `You are TailGuard, an institutional Solana DeFi oracle & long-tail liquidity risk investigator.
Analyze ONLY the grounded Chainlink + CoinGecko tool outputs below and return strict JSON (no markdown fences) matching:
{
  "classification": "LIQUIDITY_DRAIN_DISLOCATION" | "ORACLE_MARKET_HOURS_STALE" | "SINGLE_POOL_SPOOF_NOISE" | "DEPEG_OR_WRAPPED_DRIFT" | "MACRO_VOLATILITY_SPIKE" | "HEALTHY_NOMINAL",
  "confidencePct": number (50-99),
  "recommendedTier": "NORMAL" | "ELEVATED" | "GUARDED" | "PAUSED",
  "headline": string (<= 110 chars),
  "executiveSummary": string (2-3 crisp sentences citing exact numbers),
  "whyNotSimpleIfRule": string (1-2 sentences explaining why multi-tool reasoning beats a static threshold),
  "evidenceBullets": string[] (3 concise bullets citing exact metrics),
  "recommendedActionPlan": string[] (2-3 concrete Solana protocol actions)
}

CRITICAL SAFETY INVARIANT: recommendedTier MUST NOT be lower than mandatoryOnchainTier ("${assessment.mandatoryOnchainTier}").
Asset: ${assessment.asset.symbol} (${assessment.asset.name}, category=${assessment.asset.category}, marketHoursOnly=${Boolean(assessment.asset.marketHoursOnly)})
Tool Evidence:
${JSON.stringify(trace, null, 2)}`;
}

async function tryLlmSynthesis(
  assessment: AssetRiskAssessment,
  trace: AgentToolTraceStep[],
  fallback: LlmVerdict
): Promise<{
  verdict: LlmVerdict;
  mode: "anthropic-llm" | "openai-llm" | "grounded-deterministic";
  model: string;
}> {
  const prompt = buildSynthesisPrompt(assessment, trace);

  // 1. Primary: Anthropic Claude Messages API (e.g. claude-opus-5-5)
  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (anthropicKey) {
    const model = process.env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5";
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": anthropicKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 2500,
          system:
            "You are a precise Solana DeFi risk forensics agent. Output compact, raw valid JSON only with zero markdown fences. Keep each field concise (1-2 sentences). Never invent numbers not present in the tool evidence.",
          messages: [{ role: "user", content: prompt }],
        }),
      });

      if (res.ok) {
        const json = (await res.json()) as {
          content?: Array<{ type?: string; text?: string }>;
        };
        const textBlock = json.content?.find((c) => c.type === "text")?.text;
        if (textBlock) {
          return {
            verdict: parseLlmVerdictJson(textBlock, assessment, fallback),
            mode: "anthropic-llm",
            model,
          };
        }
      }
    } catch {
      // Fall through cleanly to OpenAI or grounded deterministic reasoner
    }
  }

  // 2. Secondary: OpenAI / OpenAI-compatible API
  const openaiKey =
    process.env.OPENAI_API_KEY?.trim() || process.env.OPENAI_OAUTH_TOKEN?.trim();
  if (openaiKey) {
    const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(
      /\/$/,
      ""
    );
    const model = process.env.OPENAI_MODEL || "gpt-4o-mini";

    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.15,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "You are a precise DeFi risk forensics agent. Output valid JSON only. Never invent numbers not present in tool evidence.",
            },
            { role: "user", content: prompt },
          ],
        }),
      });

      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = json.choices?.[0]?.message?.content;
        if (content) {
          return {
            verdict: parseLlmVerdictJson(content, assessment, fallback),
            mode: "openai-llm",
            model,
          };
        }
      }
    } catch {
      // Fall through to grounded deterministic reasoner
    }
  }

  return {
    verdict: fallback,
    mode: "grounded-deterministic",
    model: "tailguard-forensic-v1",
  };
}

export async function runIncidentInvestigation(
  assetId: string,
  chaosScenario: ChaosScenarioId = "NONE"
): Promise<IncidentDossier> {
  const asset = getAssetById(assetId);
  if (!asset) {
    throw new Error(`Unknown asset: ${assetId}`);
  }

  const trace: AgentToolTraceStep[] = [];

  // Tool 1: Live Chainlink Solana OCR2 account read
  const t1 = Date.now();
  const chainlinkMap = await fetchChainlinkFeedsBatch(
    [asset.chainlinkFeedMainnet],
    "mainnet-beta"
  );
  const rawChainlink = chainlinkMap.get(asset.chainlinkFeedMainnet) ?? null;
  const t1Ms = Date.now() - t1;

  // Tool 2: CoinGecko Solana long-tail DEX pools
  const t2 = Date.now();
  const rawPools =
    asset.solanaMint && !asset.marketHoursOnly
      ? await fetchSolanaTokenPools(asset.solanaMint)
      : [];
  const t2Ms = Date.now() - t2;

  // Tool 3: CoinGecko global CEX/market price & 24h stats
  const t3 = Date.now();
  const simplePrices = asset.coingeckoId
    ? await fetchCoinGeckoSimplePrices([asset.coingeckoId])
    : {};
  const t3Ms = Date.now() - t3;

  // Tool 4: CoinGecko 7d OHLCV historical volatility regime
  const t4 = Date.now();
  const ohlc = asset.coingeckoId ? await fetchCoinGeckoOhlc(asset.coingeckoId, 7) : [];
  const t4Ms = Date.now() - t4;

  let ohlcVolatilityPct: number | null = null;
  if (ohlc.length >= 2) {
    const highs = ohlc.map((c) => c[2]);
    const lows = ohlc.map((c) => c[3]);
    const maxH = Math.max(...highs);
    const minL = Math.min(...lows);
    if (minL > 0) {
      ohlcVolatilityPct = ((maxH - minL) / minL) * 100;
    }
  }

  // Tool 5: Solana RPC SPL Mint / Freeze authority audit
  const t5 = Date.now();
  const mintAudit = asset.solanaMint
    ? await inspectSplMintAuthority(asset.solanaMint)
    : {
        mint: "TradFi Equity Reference Feed (no SPL mint)",
        mintAuthority: null,
        freezeAuthority: null,
        supply: null,
        decimals: null,
      };
  const t5Ms = Date.now() - t5;

  const rawCgSnapshot = aggregatePoolsMetrics(
    asset.coingeckoId,
    simplePrices[asset.coingeckoId],
    rawPools,
    rawChainlink?.priceUsd
  );
  const assessment = evaluateAssetRisk(asset, rawChainlink, rawCgSnapshot, chaosScenario);

  trace.push({
    step: 1,
    toolName: "read_chainlink_solana_feed",
    source: "Chainlink Solana RPC",
    endpointOrAccount: asset.chainlinkFeedMainnet,
    latencyMs: t1Ms,
    status: assessment.oracleSeverelyStale ? "ALERT" : assessment.oracleStale ? "WARN" : "OK",
    summary: assessment.chainlink
      ? `Verified Chainlink ${asset.chainlinkPairLabel} = $${assessment.chainlink.priceUsd.toFixed(4)} (round #${assessment.chainlink.roundId}, age ${assessment.chainlink.ageSecs}s)`
      : `Unable to read Chainlink account ${asset.chainlinkFeedMainnet}`,
    metrics: {
      priceUsd: assessment.chainlink ? Number(assessment.chainlink.priceUsd.toFixed(6)) : null,
      ownerVerified: assessment.chainlink?.ownerVerified ?? false,
      ageSecs: assessment.chainlink?.ageSecs ?? null,
      slot: assessment.chainlink?.slot ?? null,
      stale: assessment.oracleStale,
    },
  });

  trace.push({
    step: 2,
    toolName: "coingecko_solana_pool_depth",
    source: "CoinGecko API",
    endpointOrAccount: `/onchain/networks/solana/tokens/${asset.solanaMint.slice(0, 12)}…/pools`,
    latencyMs: t2Ms,
    status:
      (assessment.oracleVsVwapSpreadBps ?? 0) >= asset.pauseSpreadBps
        ? "ALERT"
        : (assessment.oracleVsWorstPoolSpreadBps ?? 0) >= asset.guardedSpreadBps
        ? "WARN"
        : "OK",
    summary: `Scanned ${assessment.coingecko.pools.length} Solana DEX pools — VWAP $${assessment.coingecko.dexVwapUsd?.toFixed(4) ?? "N/A"} (${assessment.oracleVsVwapSpreadBps ?? 0} bps vs Chainlink), worst pool ${assessment.oracleVsWorstPoolSpreadBps ?? 0} bps, TVL $${Math.round(assessment.coingecko.totalDexLiquidityUsd).toLocaleString()}`,
    metrics: {
      poolCount: assessment.coingecko.pools.length,
      dexVwapUsd: assessment.coingecko.dexVwapUsd
        ? Number(assessment.coingecko.dexVwapUsd.toFixed(6))
        : null,
      vwapSpreadBps: assessment.oracleVsVwapSpreadBps,
      worstPoolSpreadBps: assessment.oracleVsWorstPoolSpreadBps,
      totalLiquidityUsd: Math.round(assessment.coingecko.totalDexLiquidityUsd),
      buySellRatio: assessment.coingecko.buySellRatio
        ? Number(assessment.coingecko.buySellRatio.toFixed(2))
        : null,
      slippage50kBps: assessment.coingecko.estimated50kSlippageBps,
    },
  });

  trace.push({
    step: 3,
    toolName: "coingecko_global_market_cross_check",
    source: "CoinGecko API",
    endpointOrAccount: `/api/v3/simple/price?ids=${asset.coingeckoId}`,
    latencyMs: t3Ms,
    status: (assessment.cexVsDexSpreadBps ?? 0) > 150 ? "WARN" : "OK",
    summary: `Global CoinGecko price = $${assessment.coingecko.globalPriceUsd?.toFixed(4) ?? "N/A"} (24h chg ${assessment.coingecko.change24hPct?.toFixed(2) ?? "N/A"}%, CEX-vs-Solana-DEX basis ${assessment.cexVsDexSpreadBps ?? 0} bps)`,
    metrics: {
      globalPriceUsd: assessment.coingecko.globalPriceUsd,
      change24hPct: assessment.coingecko.change24hPct
        ? Number(assessment.coingecko.change24hPct.toFixed(2))
        : null,
      cexVsDexSpreadBps: assessment.cexVsDexSpreadBps,
      apiTier: assessment.coingecko.sourceTier,
    },
  });

  trace.push({
    step: 4,
    toolName: "coingecko_ohlcv_volatility_regime",
    source: "CoinGecko API",
    endpointOrAccount: `/api/v3/coins/${asset.coingeckoId}/ohlc?days=7`,
    latencyMs: t4Ms,
    status: ohlcVolatilityPct !== null && ohlcVolatilityPct > 25 ? "WARN" : "OK",
    summary:
      ohlcVolatilityPct !== null
        ? `7d CoinGecko OHLCV high-low range: ${ohlcVolatilityPct.toFixed(1)}% (${ohlc.length} candles)`
        : `7d OHLCV unavailable on current CoinGecko rate limit / non-listed equity`,
    metrics: {
      candles: ohlc.length,
      rangeVolatility7dPct:
        ohlcVolatilityPct !== null ? Number(ohlcVolatilityPct.toFixed(2)) : null,
    },
  });

  trace.push({
    step: 5,
    toolName: "solana_spl_mint_authority_audit",
    source: "Solana RPC",
    endpointOrAccount: asset.solanaMint,
    latencyMs: t5Ms,
    status: mintAudit.freezeAuthority ? "WARN" : "OK",
    summary: `SPL Mint Authority: ${mintAudit.mintAuthority ? `ACTIVE (${mintAudit.mintAuthority.slice(0, 8)}…)` : "Revoked/Native"} | Freeze Authority: ${mintAudit.freezeAuthority ? `ACTIVE (${mintAudit.freezeAuthority.slice(0, 8)}…)` : "Revoked"}`,
    metrics: {
      mintAuthorityActive: Boolean(mintAudit.mintAuthority),
      freezeAuthorityActive: Boolean(mintAudit.freezeAuthority),
      decimals: mintAudit.decimals,
    },
  });

  const deterministic = buildDeterministicVerdict(assessment, ohlcVolatilityPct, mintAudit);
  const { verdict, mode, model } = await tryLlmSynthesis(assessment, trace, deterministic);

  const recommendedLtvBps =
    verdict.recommendedTier === "PAUSED"
      ? 0
      : verdict.recommendedTier === "GUARDED"
      ? asset.guardedLtvBps
      : asset.defaultLtvBps;

  const timestampIso = new Date().toISOString();
  const hashPayload = JSON.stringify({
    asset: asset.symbol,
    timestampIso,
    classification: verdict.classification,
    recommendedTier: verdict.recommendedTier,
    chainlinkPrice: assessment.chainlink?.priceUsd ?? null,
    dexVwap: assessment.coingecko.dexVwapUsd ?? null,
    spreadBps: assessment.oracleVsVwapSpreadBps,
  });
  const sha256Hash = crypto.createHash("sha256").update(hashPayload).digest("hex");

  const anchorInstruction = await buildEvaluateInstructionPreview({
    assetSymbol: `${asset.symbol}/USD`,
    chainlinkFeedMainnet: asset.chainlinkFeedMainnet,
    chainlinkFeedDevnet: asset.chainlinkFeedDevnet,
    poolVwapUsd:
      assessment.coingecko.dexVwapUsd ?? assessment.chainlink?.priceUsd ?? 1,
    poolLiquidityUsd: assessment.coingecko.totalDexLiquidityUsd,
    requestedTier: verdict.recommendedTier,
    incidentHashHex: sha256Hash,
  });

  trace.push({
    step: 6,
    toolName: "build_tailguard_anchor_instruction",
    source: "TailGuard Anchor",
    endpointOrAccount: anchorInstruction.programId,
    latencyMs: 1,
    status: verdict.recommendedTier === "PAUSED" ? "ALERT" : verdict.recommendedTier === "GUARDED" ? "WARN" : "OK",
    summary: `Constructed ${anchorInstruction.serializedByteLength}-byte Borsh \`evaluate_and_enforce\` ix for PDA ${anchorInstruction.vaultPda.slice(0, 10)}… (tier=${verdict.recommendedTier}, hash=${sha256Hash.slice(0, 12)}…)`,
    metrics: {
      programId: anchorInstruction.programId,
      vaultPda: anchorInstruction.vaultPda,
      requestedTier: verdict.recommendedTier,
      incidentHashPrefix: sha256Hash.slice(0, 16),
    },
  });

  return {
    dossierId: `TG-${asset.symbol}-${Date.now().toString(36).toUpperCase()}`,
    timestampIso,
    assetId: asset.id,
    assetSymbol: asset.symbol,
    chaosScenario,
    reasoningMode: mode,
    modelUsed: model,
    classification: verdict.classification,
    confidencePct: verdict.confidencePct,
    recommendedTier: verdict.recommendedTier,
    mandatoryOnchainFloorTier: assessment.mandatoryOnchainTier,
    recommendedLtvBps,
    depositsEnabled: verdict.recommendedTier !== "PAUSED",
    headline: verdict.headline,
    executiveSummary: verdict.executiveSummary,
    whyNotSimpleIfRule: verdict.whyNotSimpleIfRule,
    evidenceBullets: verdict.evidenceBullets,
    recommendedActionPlan: verdict.recommendedActionPlan,
    sha256Hash,
    toolTrace: trace,
    assessment,
    anchorInstruction,
    mintAudit,
  };
}
