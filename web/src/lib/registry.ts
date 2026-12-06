export type AssetCategory =
  | "MAJOR_CRYPTO"
  | "DEFI_LP"
  | "WRAPPED_BTC"
  | "STABLECOIN"
  | "TRADFI_EQUITY";

export interface MonitoredAssetConfig {
  id: string;
  symbol: string;
  name: string;
  category: AssetCategory;
  coingeckoId: string;
  solanaMint: string;
  chainlinkFeedMainnet: string;
  chainlinkFeedDevnet: string;
  chainlinkPairLabel: string;
  heartbeatSecs: number;
  maxStalenessSecs: number;
  guardedSpreadBps: number;
  pauseSpreadBps: number;
  defaultLtvBps: number;
  guardedLtvBps: number;
  /** True for TradFi assets whose Chainlink feeds follow equity market hours */
  marketHoursOnly?: boolean;
  /** Optional synthetic reference note when asset is an exchange rate or equity */
  notes?: string;
}

export const CHAINLINK_STORE_PROGRAM_ID =
  "HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny";

export const TAILGUARD_PROGRAM_ID =
  "6hGuDyD1ZYrLBv4nVHPbMjVpDzm445DNsmtFd65ukUTQ";

export const MONITORED_ASSETS: MonitoredAssetConfig[] = [
  {
    id: "sol",
    symbol: "SOL",
    name: "Solana",
    category: "MAJOR_CRYPTO",
    coingeckoId: "solana",
    solanaMint: "So11111111111111111111111111111111111111112",
    chainlinkFeedMainnet: "CH31Xns5z3M1cTAbKW34jcxPPciazARpijcHj9rxtemt",
    chainlinkFeedDevnet: "99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR",
    chainlinkPairLabel: "SOL / USD",
    heartbeatSecs: 180,
    maxStalenessSecs: 600,
    guardedSpreadBps: 150,
    pauseSpreadBps: 350,
    defaultLtvBps: 7500,
    guardedLtvBps: 4500,
  },
  {
    id: "jlp",
    symbol: "JLP",
    name: "Jupiter Perps LP",
    category: "DEFI_LP",
    coingeckoId: "jupiter-perpetuals-liquidity-provider-token",
    solanaMint: "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4",
    chainlinkFeedMainnet: "AyxByfn15hAEhR4G2jR89kqEXZwbaWX4sgyTpGCxSom8",
    chainlinkFeedDevnet: "99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR",
    chainlinkPairLabel: "JLP / USD",
    heartbeatSecs: 180,
    maxStalenessSecs: 600,
    guardedSpreadBps: 120,
    pauseSpreadBps: 350,
    defaultLtvBps: 7000,
    guardedLtvBps: 3500,
    notes: "High-demand Solana DeFi collateral; DEX pools can diverge during volatility spikes.",
  },
  {
    id: "wbtc",
    symbol: "WBTC",
    name: "Wrapped Bitcoin (Portal)",
    category: "WRAPPED_BTC",
    coingeckoId: "wrapped-bitcoin",
    solanaMint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
    chainlinkFeedMainnet: "6ZQGhGCYPySaET2ktqJ893KA8J5SmgYVUYCvR9aCdoMg",
    chainlinkFeedDevnet: "6PxBx93S8x3tno1TsFZwT5VqP8drrRCbCXygEXYNkFJe",
    chainlinkPairLabel: "WBTC / USD",
    heartbeatSecs: 180,
    maxStalenessSecs: 600,
    guardedSpreadBps: 80,
    pauseSpreadBps: 250,
    defaultLtvBps: 8000,
    guardedLtvBps: 5000,
    notes: "Bridged BTC collateral monitored against native BTC/USD and Solana DEX pools.",
  },
  {
    id: "jup",
    symbol: "JUP",
    name: "Jupiter",
    category: "DEFI_LP",
    coingeckoId: "jupiter-exchange-solana",
    solanaMint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    chainlinkFeedMainnet: "HasZT2Yt6GqneB6b9JVqUtGYWLqMTfS6HC9dK3LYgpQH",
    chainlinkFeedDevnet: "HXoZZBWv25N4fm2vfSKnHXTeDJ31qaAcWZe3ZKeM6dQv",
    chainlinkPairLabel: "JUP / USD",
    heartbeatSecs: 180,
    maxStalenessSecs: 600,
    guardedSpreadBps: 150,
    pauseSpreadBps: 400,
    defaultLtvBps: 6000,
    guardedLtvBps: 3000,
  },
  {
    id: "eurc",
    symbol: "EURC",
    name: "Euro Coin",
    category: "STABLECOIN",
    coingeckoId: "euro-coin",
    solanaMint: "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr",
    chainlinkFeedMainnet: "6GAPXtBGkRY81eUPevQpyhmm6oyT7tdFnHHHLxvZ8SAT",
    chainlinkFeedDevnet: "2EmfL3MqL3YHABudGNmajjCpR13NNEn9Y4LWxbDm6SwR",
    chainlinkPairLabel: "EURC / USD",
    heartbeatSecs: 180,
    maxStalenessSecs: 600,
    guardedSpreadBps: 50,
    pauseSpreadBps: 150,
    defaultLtvBps: 8500,
    guardedLtvBps: 5000,
    notes: "FX-pegged stablecoin on Solana; thin weekend FX liquidity can trigger pool drift.",
  },
  {
    id: "cbbtc",
    symbol: "cbBTC",
    name: "Coinbase Wrapped BTC (vs BTC/USD)",
    category: "WRAPPED_BTC",
    coingeckoId: "coinbase-wrapped-btc",
    solanaMint: "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij",
    chainlinkFeedMainnet: "Cv4T27XbjVoKUYwP72NQQanvZeA7W4YF9L4EnYT9kx5o",
    chainlinkFeedDevnet: "6PxBx93S8x3tno1TsFZwT5VqP8drrRCbCXygEXYNkFJe",
    chainlinkPairLabel: "BTC / USD",
    heartbeatSecs: 180,
    maxStalenessSecs: 600,
    guardedSpreadBps: 80,
    pauseSpreadBps: 250,
    defaultLtvBps: 8000,
    guardedLtvBps: 5000,
    notes: "Compares Solana cbBTC DEX pools directly against Chainlink canonical BTC/USD feed.",
  },
  {
    id: "usdai",
    symbol: "USDAI",
    name: "USDai Synthetic Dollar",
    category: "STABLECOIN",
    coingeckoId: "usd-ai",
    solanaMint: "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH",
    chainlinkFeedMainnet: "9zHV4DyFdhMeD4fzjwnQKiopk7FNCBSJ6wyFYUcdvqD",
    chainlinkFeedDevnet: "8QQSUPtdRTboa4bKyMftVNRfGFsB4Vp9d7r39hGKi53e",
    chainlinkPairLabel: "USDAI / USD",
    heartbeatSecs: 600,
    maxStalenessSecs: 1200,
    guardedSpreadBps: 50,
    pauseSpreadBps: 150,
    defaultLtvBps: 8000,
    guardedLtvBps: 4000,
    notes: "Long-tail stablecoin feed on Solana Mainnet.",
  },
  {
    id: "blsh",
    symbol: "BLSH",
    name: "Bullish Equity Feed (TradFi Hours)",
    category: "TRADFI_EQUITY",
    coingeckoId: "",
    solanaMint: "",
    chainlinkFeedMainnet: "7pvL5847JJ3WsGDZgqSamLzZYNcS7sHSekeqCgSmyQqL",
    chainlinkFeedDevnet: "99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR",
    chainlinkPairLabel: "Bullish BLSH",
    heartbeatSecs: 480,
    maxStalenessSecs: 3600,
    guardedSpreadBps: 150,
    pauseSpreadBps: 400,
    defaultLtvBps: 5000,
    guardedLtvBps: 2500,
    marketHoursOnly: true,
    notes: "Live Solana Mainnet Chainlink equity feed — pauses outside TradFi market hours (nights/weekends).",
  },
];

export function getAssetById(id: string): MonitoredAssetConfig | undefined {
  return MONITORED_ASSETS.find(
    (a) => a.id.toLowerCase() === id.toLowerCase() || a.symbol.toLowerCase() === id.toLowerCase()
  );
}
