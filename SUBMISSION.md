# TailGuard — Superteam Earn Hackathon Submission Kit

## Core Links
- **Track:** AI Agents with CoinGecko Data (*Long Tail: A CoinGecko API Hackathon on Solana*)
- **Live Public Demo (AWS HTTPS):** https://sgdzql3axxd2ps73uul32z7kvy0nnrim.lambda-url.us-east-1.on.aws/
- **GitHub Repository:** https://github.com/Midwest-AI-Solutions/tailguard
- **Solana Devnet Program ID:** `6hGuDyD1ZYrLBv4nVHPbMjVpDzm445DNsmtFd65ukUTQ`
  - Explorer: https://solscan.io/account/6hGuDyD1ZYrLBv4nVHPbMjVpDzm445DNsmtFd65ukUTQ?cluster=devnet
  - Deploy Tx (Slot 529937603): https://solscan.io/tx/4k6x7wv8As1CKioavA5kyoJaNGMPrwMSP6XEAeZgcGcexwsGXv4inqexKg3x9Dd7gTe1Fg8dDQuwdqAmW7ZBevYi?cluster=devnet
- **Superteam Earn Profile:** https://superteam.fun/earn/t/richardpagan

## One-Liner
Oracle-vs-Long-Tail AI Risk Sentinel & Solana Anchor Circuit Breaker uniting live Chainlink Solana Data Feeds, CoinGecko Analyst API long-tail pool intelligence, a 6-tool forensic AI investigator, and verifiable on-chain vault protection.

## Full Description
Solana lending markets, perp DEXs, and RWA vaults rely on **Chainlink Data Feeds** for pricing collateral, but depegs, bad debt, and liquidity crises start in **long-tail Solana DEX pools** or during **TradFi after-hours equity pauses**. Meanwhile, naive `if max_pool_spread > 3% then pause` bots are easily griefed by a single `$18k` thin-pool wick.

**TailGuard** solves both sides of that fault line:
1. **Live Chainlink × CoinGecko Watchtower:** Directly decodes 8 live Solana Mainnet Chainlink OCR2 feeds (`HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny`) — `SOL`, `JLP`, `WBTC`, `JUP`, `EURC`, `cbBTC` (vs `BTC/USD`), `USDAI`, and live TradFi equity feed **`Bullish BLSH`** — against **CoinGecko Analyst Pro API** (`/onchain/networks/solana/tokens/{mint}/pools`, `/simple/price`, `/coins/{id}/ohlc`). Computes liquidity-weighted Solana DEX VWAP, worst-pool outliers, spoofed-TVL filtering, 24h buy/sell skew, `$50k` exit slippage, and 7-day volatility.
2. **6-Tool Verifiable AI Investigator:** Executes 6 grounded tools (`read_chainlink_solana_feed`, `coingecko_solana_pool_depth`, `coingecko_global_market_cross_check`, `coingecko_ohlcv_volatility_regime`, `solana_spl_mint_authority_audit`, `build_tailguard_anchor_instruction`) and prints the complete latency-timed trace alongside its root-cause verdict (`LIQUIDITY_DRAIN_DISLOCATION`, `ORACLE_MARKET_HOURS_STALE`, `SINGLE_POOL_SPOOF_NOISE`, `DEPEG_OR_WRAPPED_DRIFT`, `HEALTHY_NOMINAL`).
3. **Defense-in-Depth Solana Anchor Program (`sBPFv3`, live on Devnet):** Authenticates live Chainlink OCR2 accounts on-chain via zero-CPI account reads, enforces a **mandatory on-chain safety floor** (`NORMAL -> ELEVATED -> GUARDED -> PAUSED`) that even a compromised AI guardian cannot downgrade, blocks deposits when paused or stale (`VaultPausedBySentinel` / `StaleOracleFeed`), anchors the SHA-256 hash of the AI incident dossier on-chain, and requires protocol authority + fresh Chainlink verification to reset.

## Verified Devnet Transactions
- **Initialize Vault + Live Devnet Chainlink Read (`NORMAL`):** https://solscan.io/tx/42sjTQi1RfzcbXPwXxbJv83TLBqjsxpAvBSArnMMNQznW176R99BE3HZx6xBN1XjgUD8yEXRezjPxz3ceiNqmQh4?cluster=devnet
- **Guarded Deposit Accepted (`0.01 SOL`):** https://solscan.io/tx/2SVRbByU739vPhYZ5E1hzb7cL13irXVvetnixPWjBQf5rzCjib5PtfRhSotPQ7v1mq6etSLqn4nLpcS5dAaRXgBy?cluster=devnet
- **Circuit Breaker Tripped (`PAUSED`, 593 bps spread, LTV -> 0%):** https://solscan.io/tx/tHPCcauP8n3whB7tikLdnpdJMVFFo73qeRCGzUqmHK7f2WJfrMhYxCcRKhLLBntkpmnZgM4wLxNkNudRfHKKfKi?cluster=devnet
- **Live AWS-to-Solana Devnet Recovery (`reset_vault`):** https://solscan.io/tx/3Rztgj9pMUNJG9w4WVtrDn4Es3f87h8Si9bHp52UxXGYuJ6DanDiXfueNUMWXM7qc8kw5m6ErYqJ11q99NPawAB7?cluster=devnet

## 90-Second Demo Script
1. **0:00–0:20:** Open the live AWS HTTPS URL, show `8/8` verified Mainnet Chainlink feeds, `CoinGecko: analyst-pro`, and real live TradFi weekend staleness on `BLSH` already flagged `PAUSED`.
2. **0:20–0:45:** Click **5.4% DEX Pool Drain (JLP)** -> watch 6 tools classify `LIQUIDITY_DRAIN_DISLOCATION` -> `PAUSED` (`0%` LTV). Click **Enforce On-Chain** (open Solscan link) -> click **Test 0.01 SOL Dep** to show Devnet rejecting deposits on-chain.
3. **0:45–1:10:** Click **Thin-Pool Spoof Trap (SOL)** -> prove false-positive resistance (`$18k` pool prints `820 bps` wick, AI verifies deep SOL liquidity via CoinGecko and keeps vault `ELEVATED` with `75%` LTV instead of halting the protocol).
4. **1:10–1:30:** Click **Reset Vault** to verify live Chainlink freshness recovery on Devnet.

## X / Twitter Launch Post Draft
> Built **TailGuard** for the @coingecko_api × @superteam Long Tail Solana Hackathon.
>
> Instead of another AI trading bot, TailGuard is an **Oracle-vs-Long-Tail AI Risk Sentinel + Anchor Circuit Breaker** on Solana:
> - Reads live Chainlink OCR2 feeds on Solana Mainnet & Devnet (including TradFi equity weekend staleness!)
> - Audits long-tail Solana DEX pool depth, VWAP spreads, buy/sell skew & 7d OHLCV via CoinGecko Analyst API
> - Runs a 6-tool forensic AI agent that stops systemic LP drains on-chain while ignoring `$18k` thin-pool spoof wicks
>
> Live demo: https://sgdzql3axxd2ps73uul32z7kvy0nnrim.lambda-url.us-east-1.on.aws/
> Code: https://github.com/Midwest-AI-Solutions/tailguard
