import { NextResponse } from "next/server";
import { fetchChainlinkFeedsBatch } from "@/lib/chainlink";
import {
  aggregatePoolsMetrics,
  fetchCoinGeckoSimplePrices,
  fetchSolanaTokenPools,
  getCoinGeckoTierInfo,
  type SolanaDexPool,
} from "@/lib/coingecko";
import { MONITORED_ASSETS, TAILGUARD_PROGRAM_ID } from "@/lib/registry";
import { evaluateAssetRisk } from "@/lib/risk-engine";

export async function GET() {
  try {
    const mainnetFeeds = MONITORED_ASSETS.map((a) => a.chainlinkFeedMainnet);
    const devnetFeeds = MONITORED_ASSETS.map((a) => a.chainlinkFeedDevnet);
    const cgIds = MONITORED_ASSETS.map((a) => a.coingeckoId).filter(Boolean);

    const [mainnetChainlinkMap, devnetChainlinkMap, simplePrices, poolEntries] =
      await Promise.all([
        fetchChainlinkFeedsBatch(mainnetFeeds, "mainnet-beta"),
        fetchChainlinkFeedsBatch(devnetFeeds, "devnet").catch(() => new Map()),
        fetchCoinGeckoSimplePrices(cgIds),
        Promise.all(
          MONITORED_ASSETS.map(async (asset): Promise<[string, SolanaDexPool[]]> => {
            // Skip irrelevant SOL pool fetch for TradFi equity feed BLSH
            if (asset.marketHoursOnly) {
              return [asset.id, []];
            }
            const pools = await fetchSolanaTokenPools(asset.solanaMint);
            return [asset.id, pools];
          })
        ),
      ]);

    const poolsByAsset = new Map(poolEntries);

    const assessments = MONITORED_ASSETS.map((asset) => {
      const cl = mainnetChainlinkMap.get(asset.chainlinkFeedMainnet) ?? null;
      const pools = poolsByAsset.get(asset.id) ?? [];
      const cg = aggregatePoolsMetrics(
        asset.coingeckoId,
        simplePrices[asset.coingeckoId],
        pools,
        cl?.priceUsd
      );
      return evaluateAssetRisk(asset, cl, cg, "NONE");
    });

    const devnetMirrorSummary = Array.from(devnetChainlinkMap.values()).map((r) => ({
      feedAddress: r.feedAddress,
      description: r.description,
      priceUsd: r.priceUsd,
      ageSecs: r.ageSecs,
      slot: r.slot,
      ownerVerified: r.ownerVerified,
    }));

    const hasAnthropic = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
    const hasOpenAi = Boolean(
      process.env.OPENAI_API_KEY?.trim() || process.env.OPENAI_OAUTH_TOKEN?.trim()
    );

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      programId: TAILGUARD_PROGRAM_ID,
      coingeckoTier: getCoinGeckoTierInfo().tier,
      llmConfigured: hasAnthropic || hasOpenAi,
      llmProvider: hasAnthropic ? "anthropic" : hasOpenAi ? "openai" : "deterministic",
      llmModel: hasAnthropic
        ? process.env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5"
        : hasOpenAi
        ? process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini"
        : "tailguard-forensic-v1",
      assessments,
      devnetFeeds: devnetMirrorSummary,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to poll sentinel";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
