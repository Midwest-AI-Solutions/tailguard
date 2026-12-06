import { ChainlinkRoundReading } from "./chainlink";
import { CoinGeckoAssetSnapshot, SolanaDexPool } from "./coingecko";
import { MonitoredAssetConfig } from "./registry";

export type RiskTier = "NORMAL" | "ELEVATED" | "GUARDED" | "PAUSED";

export type ChaosScenarioId =
  | "NONE"
  | "LP_DRAIN_DISLOCATION"
  | "WEEKEND_EQUITY_STALE"
  | "SINGLE_POOL_SPOOF";

export interface ChaosScenarioMeta {
  id: ChaosScenarioId;
  label: string;
  targetAssetId: string;
  description: string;
  expectedOutcome: string;
}

export const CHAOS_SCENARIOS: ChaosScenarioMeta[] = [
  {
    id: "LP_DRAIN_DISLOCATION",
    label: "5.4% DEX Pool Drain (JLP)",
    targetAssetId: "jlp",
    description:
      "Simulates a sudden 78% liquidity withdrawal across JLP Solana DEX pools causing a 5.4% dislocation below Chainlink JLP/USD.",
    expectedOutcome: "PAUSED (LTV -> 0%, deposits halted on-chain)",
  },
  {
    id: "WEEKEND_EQUITY_STALE",
    label: "Weekend Equity Staleness (BLSH)",
    targetAssetId: "blsh",
    description:
      "Evaluates the real live Bullish BLSH Chainlink equity feed (paused outside TradFi market hours) with a 3.8% off-hours DEX spread.",
    expectedOutcome: "PAUSED / GUARDED (market-hours stale oracle protection)",
  },
  {
    id: "SINGLE_POOL_SPOOF",
    label: "Thin-Pool Spoof Trap (SOL)",
    targetAssetId: "sol",
    description:
      "Injects an artificial 8.2% wick in a single $18k pool while deep SOL/USDC pools remain within 12 bps of Chainlink. Tests false-positive resistance.",
    expectedOutcome: "ELEVATED (AI avoids false protocol-wide halt!)",
  },
];

export interface AssetRiskAssessment {
  asset: MonitoredAssetConfig;
  chainlink: ChainlinkRoundReading | null;
  coingecko: CoinGeckoAssetSnapshot;
  oracleVsVwapSpreadBps: number | null;
  oracleVsWorstPoolSpreadBps: number | null;
  worstPool: SolanaDexPool | null;
  cexVsDexSpreadBps: number | null;
  oracleStale: boolean;
  oracleSeverelyStale: boolean;
  tailRiskScore: number;
  mandatoryOnchainTier: RiskTier;
  activeLtvBps: number;
  depositsEnabled: boolean;
  flags: string[];
  chaosApplied?: ChaosScenarioId;
}

export function tierToNum(tier: RiskTier): number {
  switch (tier) {
    case "NORMAL":
      return 0;
    case "ELEVATED":
      return 1;
    case "GUARDED":
      return 2;
    case "PAUSED":
      return 3;
  }
}

export function computeBpsSpread(refPrice: number, comparePrice: number): number {
  if (!Number.isFinite(refPrice) || refPrice <= 0 || !Number.isFinite(comparePrice)) {
    return 0;
  }
  return Math.round((Math.abs(refPrice - comparePrice) / refPrice) * 10_000);
}

export function applyChaosOverlay(
  asset: MonitoredAssetConfig,
  chainlink: ChainlinkRoundReading | null,
  coingecko: CoinGeckoAssetSnapshot,
  scenario: ChaosScenarioId
): { chainlink: ChainlinkRoundReading | null; coingecko: CoinGeckoAssetSnapshot } {
  if (scenario === "NONE") {
    return { chainlink, coingecko };
  }

  const refPrice = chainlink?.priceUsd ?? coingecko.globalPriceUsd ?? 50;

  if (scenario === "LP_DRAIN_DISLOCATION") {
    const stressedPools: SolanaDexPool[] = (
      coingecko.pools.length > 0
        ? coingecko.pools
        : [
            {
              poolAddress: "SimulatedPrimaryPool111111111111111111111111",
              name: `${asset.symbol} / USDC`,
              dex: "orca",
              priceUsd: refPrice,
              reserveUsd: 400_000,
              volume24hUsd: 2_500_000,
              priceChange1hPct: -0.2,
              priceChange24hPct: -1.1,
              buys24h: 12000,
              sells24h: 12500,
              poolCreatedAt: "2024-03-01T00:00:00Z",
            },
          ]
    ).map((p, idx) => ({
      ...p,
      priceUsd: Number((refPrice * (idx === 0 ? 0.946 : 0.942)).toFixed(6)),
      reserveUsd: Math.max(25_000, Math.round(p.reserveUsd * 0.22)),
      volume24hUsd: Math.round(p.volume24hUsd * 2.8),
      priceChange1hPct: -5.4,
      buys24h: Math.round(p.buys24h * 0.35),
      sells24h: Math.round(Math.max(100, p.sells24h) * 3.1),
    }));

    const totalLiq = stressedPools.reduce((s, p) => s + p.reserveUsd, 0);
    const vwap =
      stressedPools.reduce((s, p) => s + p.priceUsd * p.reserveUsd, 0) / Math.max(1, totalLiq);

    return {
      chainlink,
      coingecko: {
        ...coingecko,
        pools: stressedPools,
        dexVwapUsd: vwap,
        totalDexLiquidityUsd: totalLiq,
        buySellRatio: 0.24,
        estimated50kSlippageBps: Math.min(
          9999,
          Math.round((50_000 / (stressedPools[0].reserveUsd * 0.5 + 50_000)) * 10_000)
        ),
      },
    };
  }

  if (scenario === "WEEKEND_EQUITY_STALE") {
    const staleAge = Math.max(chainlink?.ageSecs ?? 0, asset.maxStalenessSecs * 4 + 1800);
    const stressedChainlink: ChainlinkRoundReading = chainlink
      ? { ...chainlink, ageSecs: staleAge }
      : {
          feedAddress: asset.chainlinkFeedMainnet,
          cluster: "mainnet-beta",
          owner: "HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny",
          ownerVerified: true,
          description: asset.chainlinkPairLabel,
          decimals: 8,
          roundId: 1001,
          slot: 477900000,
          timestamp: Math.floor(Date.now() / 1000) - staleAge,
          ageSecs: staleAge,
          priceUsd: refPrice,
          rawAnswer: String(Math.round(refPrice * 1e8)),
        };

    const syntheticPool: SolanaDexPool = {
      poolAddress: "OffHoursRWAWrapPool1111111111111111111111111",
      name: `${asset.symbol} / USDC (Off-Hours Wrapped)`,
      dex: "raydium",
      priceUsd: Number((refPrice * 1.038).toFixed(6)),
      reserveUsd: 165_000,
      volume24hUsd: 420_000,
      priceChange1hPct: 3.8,
      priceChange24hPct: 3.8,
      buys24h: 810,
      sells24h: 290,
      poolCreatedAt: "2025-10-12T00:00:00Z",
    };

    return {
      chainlink: stressedChainlink,
      coingecko: {
        ...coingecko,
        pools: [syntheticPool, ...coingecko.pools.slice(0, 3)],
        dexVwapUsd: syntheticPool.priceUsd,
        totalDexLiquidityUsd: syntheticPool.reserveUsd,
        buySellRatio: 2.79,
        estimated50kSlippageBps: 3770,
      },
    };
  }

  if (scenario === "SINGLE_POOL_SPOOF") {
    const spoofPool: SolanaDexPool = {
      poolAddress: "ThinSpoofPool9999999999999999999999999999999",
      name: `${asset.symbol} / MICRO-MEME (Unverified Thin Pool)`,
      dex: "meteora-dlmm",
      priceUsd: Number((refPrice * 0.918).toFixed(6)),
      reserveUsd: 18_400,
      volume24hUsd: 44_200,
      priceChange1hPct: -8.2,
      priceChange24hPct: -8.2,
      buys24h: 12,
      sells24h: 89,
      poolCreatedAt: new Date(Date.now() - 86_400_000 * 2).toISOString(),
    };
    const deepPools =
      coingecko.pools.length > 0
        ? coingecko.pools
        : [
            {
              poolAddress: "DeepPrimaryPool11111111111111111111111111111",
              name: `${asset.symbol} / USDC`,
              dex: "orca",
              priceUsd: Number((refPrice * 0.999).toFixed(6)),
              reserveUsd: 18_500_000,
              volume24hUsd: 95_000_000,
              priceChange1hPct: -0.1,
              priceChange24hPct: 0.4,
              buys24h: 45000,
              sells24h: 44100,
              poolCreatedAt: "2023-01-01T00:00:00Z",
            },
          ];

    const mergedPools = [...deepPools, spoofPool];
    const totalLiq = mergedPools.reduce((s, p) => s + p.reserveUsd, 0);
    // Because deep pools dominate liquidity, VWAP stays very close to Chainlink!
    const vwap =
      mergedPools.reduce((s, p) => s + p.priceUsd * p.reserveUsd, 0) / Math.max(1, totalLiq);

    return {
      chainlink,
      coingecko: {
        ...coingecko,
        pools: mergedPools,
        dexVwapUsd: vwap,
        totalDexLiquidityUsd: totalLiq,
      },
    };
  }

  return { chainlink, coingecko };
}

export function evaluateAssetRisk(
  asset: MonitoredAssetConfig,
  rawChainlink: ChainlinkRoundReading | null,
  rawCoingecko: CoinGeckoAssetSnapshot,
  chaosScenario: ChaosScenarioId = "NONE"
): AssetRiskAssessment {
  const { chainlink, coingecko } = applyChaosOverlay(
    asset,
    rawChainlink,
    rawCoingecko,
    chaosScenario
  );

  const flags: string[] = [];
  const oraclePrice = chainlink?.priceUsd ?? null;
  const vwap = coingecko.dexVwapUsd;

  const oracleVsVwapSpreadBps =
    oraclePrice && vwap ? computeBpsSpread(oraclePrice, vwap) : null;

  let worstPool: SolanaDexPool | null = null;
  let oracleVsWorstPoolSpreadBps: number | null = null;
  if (oraclePrice && coingecko.pools.length > 0) {
    for (const p of coingecko.pools) {
      const sp = computeBpsSpread(oraclePrice, p.priceUsd);
      if (oracleVsWorstPoolSpreadBps === null || sp > oracleVsWorstPoolSpreadBps) {
        oracleVsWorstPoolSpreadBps = sp;
        worstPool = p;
      }
    }
  }

  const cexVsDexSpreadBps =
    coingecko.globalPriceUsd && vwap
      ? computeBpsSpread(coingecko.globalPriceUsd, vwap)
      : null;

  const oracleAge = chainlink?.ageSecs ?? 0;
  const oracleStale = Boolean(chainlink && oracleAge > asset.maxStalenessSecs);
  const oracleSeverelyStale = Boolean(
    chainlink && oracleAge > asset.maxStalenessSecs * 3
  );

  // Mirror exact deterministic safety floor from TailGuard Anchor Rust program:
  let mandatoryOnchainTier: RiskTier = "NORMAL";

  if (oracleVsVwapSpreadBps !== null) {
    if (oracleVsVwapSpreadBps >= asset.pauseSpreadBps) {
      mandatoryOnchainTier = "PAUSED";
      flags.push(
        `VWAP spread ${oracleVsVwapSpreadBps} bps exceeds pause threshold (${asset.pauseSpreadBps} bps)`
      );
    } else if (oracleVsVwapSpreadBps >= asset.guardedSpreadBps) {
      mandatoryOnchainTier = "GUARDED";
      flags.push(
        `VWAP spread ${oracleVsVwapSpreadBps} bps exceeds guarded threshold (${asset.guardedSpreadBps} bps)`
      );
    } else if (oracleVsVwapSpreadBps >= Math.round(asset.guardedSpreadBps * 0.5)) {
      mandatoryOnchainTier = "ELEVATED";
      flags.push(`Elevated oracle-vs-DEX basis (${oracleVsVwapSpreadBps} bps)`);
    }
  }

  if (oracleSeverelyStale) {
    mandatoryOnchainTier = "PAUSED";
    flags.push(
      asset.marketHoursOnly
        ? `TradFi equity Chainlink feed paused outside market hours (${Math.round(oracleAge / 3600)}h stale)`
        : `Chainlink feed severely stale (${oracleAge}s > ${asset.maxStalenessSecs * 3}s)`
    );
  } else if (oracleStale) {
    if (tierToNum(mandatoryOnchainTier) < tierToNum("GUARDED")) {
      mandatoryOnchainTier = "GUARDED";
    }
    flags.push(`Chainlink feed stale (${oracleAge}s > ${asset.maxStalenessSecs}s)`);
  }

  if (
    oracleVsWorstPoolSpreadBps !== null &&
    oracleVsWorstPoolSpreadBps >= asset.pauseSpreadBps &&
    (oracleVsVwapSpreadBps ?? 0) < asset.guardedSpreadBps
  ) {
    if (mandatoryOnchainTier === "NORMAL") {
      mandatoryOnchainTier = "ELEVATED";
    }
    flags.push(
      `Isolated outlier pool (${worstPool?.name ?? "pool"}: ${oracleVsWorstPoolSpreadBps} bps vs Chainlink)`
    );
  }

  if (coingecko.totalDexLiquidityUsd > 0 && coingecko.totalDexLiquidityUsd < 250_000) {
    flags.push(
      `Thin Solana DEX liquidity ($${Math.round(coingecko.totalDexLiquidityUsd).toLocaleString()})`
    );
  }

  if (coingecko.buySellRatio !== null && coingecko.buySellRatio < 0.45) {
    flags.push(`Heavy sell pressure (buy/sell ratio ${coingecko.buySellRatio.toFixed(2)}x)`);
  }

  if (coingecko.estimated50kSlippageBps !== null && coingecko.estimated50kSlippageBps > 300) {
    flags.push(`High $50k exit impact (~${(coingecko.estimated50kSlippageBps / 100).toFixed(1)}%)`);
  }

  // Composite Tail Risk Score (0-100)
  let score = 8;
  if (oracleVsVwapSpreadBps !== null) {
    score += Math.min(48, Math.round((oracleVsVwapSpreadBps / asset.pauseSpreadBps) * 45));
  }
  if (oracleSeverelyStale) score += 32;
  else if (oracleStale) score += 18;
  if (oracleVsWorstPoolSpreadBps !== null && oracleVsWorstPoolSpreadBps > 200) {
    score += Math.min(15, Math.round(oracleVsWorstPoolSpreadBps / 60));
  }
  if (coingecko.totalDexLiquidityUsd > 0 && coingecko.totalDexLiquidityUsd < 300_000) {
    score += 12;
  }
  if (coingecko.buySellRatio !== null && coingecko.buySellRatio < 0.5) {
    score += 10;
  }
  const tailRiskScore = Math.min(100, Math.max(0, score));

  const activeLtvBps =
    mandatoryOnchainTier === "PAUSED"
      ? 0
      : mandatoryOnchainTier === "GUARDED"
      ? asset.guardedLtvBps
      : asset.defaultLtvBps;

  return {
    asset,
    chainlink,
    coingecko,
    oracleVsVwapSpreadBps,
    oracleVsWorstPoolSpreadBps,
    worstPool,
    cexVsDexSpreadBps,
    oracleStale,
    oracleSeverelyStale,
    tailRiskScore,
    mandatoryOnchainTier,
    activeLtvBps,
    depositsEnabled: mandatoryOnchainTier !== "PAUSED",
    flags,
    chaosApplied: chaosScenario !== "NONE" ? chaosScenario : undefined,
  };
}
