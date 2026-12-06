export interface SolanaDexPool {
  poolAddress: string;
  name: string;
  dex: string;
  priceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
  priceChange1hPct: number;
  priceChange24hPct: number;
  buys24h: number;
  sells24h: number;
  poolCreatedAt: string | null;
}

export interface CoinGeckoAssetSnapshot {
  coingeckoId: string;
  globalPriceUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  pools: SolanaDexPool[];
  dexVwapUsd: number | null;
  totalDexLiquidityUsd: number;
  topPoolSharePct: number;
  buySellRatio: number | null;
  estimated50kSlippageBps: number | null;
  sourceTier: "analyst-pro" | "demo" | "public-geckoterminal";
  fetchedAt: number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 45_000;
const priceCache = new Map<string, CacheEntry<Record<string, { usd?: number; usd_24h_vol?: number; usd_24h_change?: number }>>>();
const poolCache = new Map<string, CacheEntry<SolanaDexPool[]>>();
const ohlcCache = new Map<string, CacheEntry<Array<[number, number, number, number, number]>>>();

export function getCoinGeckoTierInfo(): {
  tier: "analyst-pro" | "demo" | "public-geckoterminal";
  baseUrl: string;
  headers: Record<string, string>;
} {
  const apiKey = process.env.COINGECKO_API_KEY?.trim();
  const explicitTier = process.env.COINGECKO_TIER?.trim().toLowerCase();

  if (apiKey && explicitTier !== "demo") {
    return {
      tier: "analyst-pro",
      baseUrl: "https://pro-api.coingecko.com/api/v3",
      headers: {
        Accept: "application/json",
        "x-cg-pro-api-key": apiKey,
      },
    };
  }
  if (apiKey && explicitTier === "demo") {
    return {
      tier: "demo",
      baseUrl: "https://api.coingecko.com/api/v3",
      headers: {
        Accept: "application/json",
        "x-cg-demo-api-key": apiKey,
      },
    };
  }
  return {
    tier: "public-geckoterminal",
    baseUrl: "https://api.coingecko.com/api/v3",
    headers: {
      Accept: "application/json",
      "User-Agent": "TailGuard-Sentinel/1.0",
    },
  };
}

export async function fetchCoinGeckoSimplePrices(
  ids: string[]
): Promise<Record<string, { usd?: number; usd_24h_vol?: number; usd_24h_change?: number }>> {
  const sortedKey = Array.from(new Set(ids)).sort().join(",");
  const cached = priceCache.get(sortedKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const { baseUrl, headers } = getCoinGeckoTierInfo();
  const url = `${baseUrl}/simple/price?ids=${encodeURIComponent(sortedKey)}&vs_currencies=usd&include_24hr_vol=true&include_24hr_change=true`;

  try {
    const res = await fetch(url, { headers, cache: "no-store" });
    if (!res.ok) {
      return cached?.value ?? {};
    }
    const data = (await res.json()) as Record<
      string,
      { usd?: number; usd_24h_vol?: number; usd_24h_change?: number }
    >;
    priceCache.set(sortedKey, { value: data, expiresAt: Date.now() + CACHE_TTL_MS });
    return data;
  } catch {
    return cached?.value ?? {};
  }
}

interface RawGtPool {
  id: string;
  attributes: {
    address?: string;
    name?: string;
    base_token_price_usd?: string | null;
    quote_token_price_usd?: string | null;
    reserve_in_usd?: string | null;
    pool_created_at?: string | null;
    volume_usd?: { h24?: string | null };
    price_change_percentage?: { h1?: string | null; h24?: string | null };
    transactions?: { h24?: { buys?: number; sells?: number } };
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

export async function fetchSolanaTokenPools(mint: string): Promise<SolanaDexPool[]> {
  const cached = poolCache.get(mint);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const { tier, baseUrl, headers } = getCoinGeckoTierInfo();
  // Analyst/Pro plan supports CoinGecko's unified /onchain endpoint; public falls back to CoinGecko's GeckoTerminal v2 API
  const url =
    tier === "analyst-pro"
      ? `${baseUrl}/onchain/networks/solana/tokens/${mint}/pools?page=1`
      : `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}/pools?page=1`;

  try {
    const res = await fetch(url, { headers, cache: "no-store" });
    if (!res.ok) {
      return cached?.value ?? [];
    }
    const json = (await res.json()) as { data?: RawGtPool[] };
    const tokenKey = `solana_${mint}`;
    const parsed: SolanaDexPool[] = [];

    for (const item of json.data ?? []) {
      const attrs = item.attributes;
      const baseId = item.relationships?.base_token?.data?.id;
      const quoteId = item.relationships?.quote_token?.data?.id;

      let priceStr: string | null | undefined = null;
      if (baseId === tokenKey) {
        priceStr = attrs.base_token_price_usd;
      } else if (quoteId === tokenKey) {
        priceStr = attrs.quote_token_price_usd;
      } else {
        priceStr = attrs.base_token_price_usd;
      }

      const priceUsd = Number(priceStr ?? 0);
      const reserveUsd = Number(attrs.reserve_in_usd ?? 0);
      const volume24hUsd = Number(attrs.volume_usd?.h24 ?? 0);

      if (!Number.isFinite(priceUsd) || priceUsd <= 0 || reserveUsd < 1_000) {
        continue;
      }
      // Filter spoofed-TVL junk pools (e.g. $500M+ reported reserve with <0.5% daily turnover)
      if (reserveUsd > 250_000_000 && volume24hUsd < reserveUsd * 0.005) {
        continue;
      }

      parsed.push({
        poolAddress: attrs.address || item.id.replace("solana_", ""),
        name: attrs.name || "Unknown Pool",
        dex: item.relationships?.dex?.data?.id || "solana-dex",
        priceUsd,
        reserveUsd,
        volume24hUsd,
        priceChange1hPct: Number(attrs.price_change_percentage?.h1 ?? 0),
        priceChange24hPct: Number(attrs.price_change_percentage?.h24 ?? 0),
        buys24h: attrs.transactions?.h24?.buys ?? 0,
        sells24h: attrs.transactions?.h24?.sells ?? 0,
        poolCreatedAt: attrs.pool_created_at ?? null,
      });
    }

    parsed.sort((a, b) => b.reserveUsd - a.reserveUsd);
    const trimmed = parsed.slice(0, 10);
    poolCache.set(mint, { value: trimmed, expiresAt: Date.now() + CACHE_TTL_MS });
    return trimmed;
  } catch {
    return cached?.value ?? [];
  }
}

export async function fetchCoinGeckoOhlc(
  coingeckoId: string,
  days: 1 | 7 | 14 | 30 = 7
): Promise<Array<[number, number, number, number, number]>> {
  const key = `${coingeckoId}:${days}`;
  const cached = ohlcCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const { baseUrl, headers } = getCoinGeckoTierInfo();
  const url = `${baseUrl}/coins/${encodeURIComponent(coingeckoId)}/ohlc?vs_currency=usd&days=${days}`;
  try {
    const res = await fetch(url, { headers, cache: "no-store" });
    if (!res.ok) return cached?.value ?? [];
    const data = (await res.json()) as Array<[number, number, number, number, number]>;
    if (Array.isArray(data)) {
      ohlcCache.set(key, { value: data, expiresAt: Date.now() + 120_000 });
      return data;
    }
    return [];
  } catch {
    return cached?.value ?? [];
  }
}

export function aggregatePoolsMetrics(
  coingeckoId: string,
  simpleEntry: { usd?: number; usd_24h_vol?: number; usd_24h_change?: number } | undefined,
  pools: SolanaDexPool[],
  referencePriceUsd?: number
): CoinGeckoAssetSnapshot {
  const { tier } = getCoinGeckoTierInfo();

  // Filter out obviously misquoted junk pools (> 35% away with tiny liquidity < $25k) from VWAP
  // while keeping them visible in the pools array for anomaly detection!
  const cleanPools = pools.filter((p) => {
    if (!referencePriceUsd || referencePriceUsd <= 0) return true;
    const ratio = p.priceUsd / referencePriceUsd;
    if (p.reserveUsd < 25_000 && (ratio > 1.35 || ratio < 0.65)) return false;
    return ratio > 0.2 && ratio < 5.0;
  });

  const activePools = cleanPools.length > 0 ? cleanPools : pools;
  const totalDexLiquidityUsd = activePools.reduce((sum, p) => sum + p.reserveUsd, 0);

  let dexVwapUsd: number | null = null;
  if (totalDexLiquidityUsd > 0) {
    dexVwapUsd =
      activePools.reduce((sum, p) => sum + p.priceUsd * p.reserveUsd, 0) /
      totalDexLiquidityUsd;
  }

  const topPoolSharePct =
    totalDexLiquidityUsd > 0 && activePools[0]
      ? (activePools[0].reserveUsd / totalDexLiquidityUsd) * 100
      : 0;

  const totalBuys = activePools.reduce((s, p) => s + p.buys24h, 0);
  const totalSells = activePools.reduce((s, p) => s + p.sells24h, 0);
  const buySellRatio = totalSells > 0 ? totalBuys / totalSells : totalBuys > 0 ? 2.0 : null;

  // Constant-product approx price impact for a $50k exit across top pool reserve (half-reserve = single side)
  const topReserve = activePools[0]?.reserveUsd ?? 0;
  const estimated50kSlippageBps =
    topReserve > 0 ? Math.min(9999, Math.round((50_000 / (topReserve * 0.5 + 50_000)) * 10_000)) : null;

  return {
    coingeckoId,
    globalPriceUsd: simpleEntry?.usd ?? null,
    volume24hUsd: simpleEntry?.usd_24h_vol ?? null,
    change24hPct: simpleEntry?.usd_24h_change ?? null,
    pools: activePools,
    dexVwapUsd,
    totalDexLiquidityUsd,
    topPoolSharePct,
    buySellRatio,
    estimated50kSlippageBps,
    sourceTier: tier,
    fetchedAt: Date.now(),
  };
}
