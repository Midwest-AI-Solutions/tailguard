# TailGuard — Oracle-vs-Long-Tail AI Risk Sentinel & Solana Circuit Breaker

Built for the **Superteam Earn × CoinGecko API "Long Tail" Hackathon on Solana** (*AI Agents with CoinGecko Data* track).

* **Live Demo (AWS HTTPS):** https://sgdzql3axxd2ps73uul32z7kvy0nnrim.lambda-url.us-east-1.on.aws/
* **GitHub Repo:** https://github.com/Midwest-AI-Solutions/tailguard
* **Solana Devnet Program:** [`6hGuDyD1ZYrLBv4nVHPbMjVpDzm445DNsmtFd65ukUTQ`](https://solscan.io/account/6hGuDyD1ZYrLBv4nVHPbMjVpDzm445DNsmtFd65ukUTQ?cluster=devnet)
* **Superteam Earn Profile:** https://superteam.fun/earn/t/richardpagan

## What TailGuard Solves

Solana lending protocols, perpetual DEXs, and RWA vaults price collateral using **Chainlink Data Feeds**, yet depegs, bad debt, and manipulation almost always erupt first in **long-tail Solana DEX pools** or during **TradFi after-hours equity pauses**.

Meanwhile, naive threshold bots (`if spread > 3% then pause`) can be griefed into halting healthy protocols via a single thin `$18k` pool wick.

**TailGuard** pairs:
1. **Chainlink Solana Data Feeds (`HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny`)** — live zero-CPI reads of 8 Solana Mainnet feeds (including `SOL/USD`, `JLP/USD`, `WBTC/USD`, `JUP/USD`, `EURC/USD`, `BTC/USD` vs `cbBTC`, `USDAI/USD`, and live TradFi equity feed **`Bullish BLSH`**) plus 6 live Solana Devnet feeds.
2. **CoinGecko API + On-Chain Solana Pool Depth** — aggregates multi-pool Solana DEX VWAP, worst-pool outlier spreads, reserve depth, 24h buy/sell skew, `$50k` exit slippage, CEX-vs-DEX basis, and 7-day OHLCV volatility.
3. **6-Tool AI Incident Investigator Agent** — executes verifiable live tool calls (`read_chainlink_solana_feed`, `coingecko_solana_pool_depth`, `coingecko_global_market_cross_check`, `coingecko_ohlcv_volatility_regime`, `solana_spl_mint_authority_audit`, `build_tailguard_anchor_instruction`) to distinguish **systemic liquidity drains** and **TradFi market-hours staleness** from **isolated thin-pool spoof noise**.
4. **TailGuard Solana Anchor Program (`contracts/programs/contracts`)** — a `SentinelVault` PDA circuit breaker that authenticates live Chainlink OCR2 accounts on-chain, enforces a **mandatory on-chain safety floor** (`NORMAL → ELEVATED → GUARDED → PAUSED`) that even a compromised guardian cannot downgrade, blocks deposits when paused or stale, and anchors the SHA-256 hash of the AI incident dossier on-chain.

## Repository Structure

```text
tailguard/
├── contracts/               # Solana Anchor 1.2.2 program + LiteSVM adversarial tests
│   └── programs/contracts/
│       ├── src/
│       │   ├── chainlink.rs       # Zero-CPI Chainlink OCR2 Store v2 account parser & validator
│       │   ├── state.rs           # SentinelVault PDA & CircuitBreakerEvent
│       │   └── instructions/      # initialize_vault, evaluate_and_enforce, deposit_guarded, reset_vault
│       └── tests/test_tailguard.rs
└── web/                     # Next.js 16 Mission Control UI + Sentinel & AI Agent APIs
    └── src/
        ├── lib/
        │   ├── registry.ts        # Verified Mainnet & Devnet Chainlink Solana feed registry
        │   ├── chainlink.ts       # Batched Solana RPC Chainlink OCR2 & SPL mint authority reader
        │   ├── coingecko.ts       # CoinGecko Analyst Pro / Demo / GeckoTerminal pool & OHLCV engine
        │   ├── risk-engine.ts     # Deterministic tripwire + 3 Chaos Replay scenarios
        │   ├── solana-vault.ts    # Anchor PDA derivation & Borsh instruction builder
        │   └── agent/investigator.ts # 6-tool AI Incident Investigator (OpenAI-compatible + deterministic fallback)
        ├── app/api/
        │   ├── sentinel/route.ts
        │   └── investigate/route.ts
        └── components/TailGuardDashboard.tsx
```

## Quick Start

### 1. Run the Mission Control Web App
```bash
cd web
cp .env.example .env.local   # Optional: add COINGECKO_API_KEY (Analyst plan) & OPENAI_API_KEY
pnpm install
pnpm dev
```
Open `http://localhost:3000`. Works immediately with `$0` setup using live Chainlink Solana RPC + CoinGecko Public/GeckoTerminal endpoints + Grounded Forensic Mode. Plug in your free hackathon **CoinGecko Analyst API key** (`COINGECKO_API_KEY`, `COINGECKO_TIER=pro`) and **OpenAI / OpenAI-compatible key** (`OPENAI_API_KEY`, optional `OPENAI_BASE_URL`) in `web/.env.local` for full Analyst Pro + LLM synthesis.

### 2. Live Solana Devnet Deployment (Verified On-Chain)
* **Cluster:** Solana Devnet (`4.5.0-rc.1`, `sBPFv3`)
* **Program ID:** [`6hGuDyD1ZYrLBv4nVHPbMjVpDzm445DNsmtFd65ukUTQ`](https://solscan.io/account/6hGuDyD1ZYrLBv4nVHPbMjVpDzm445DNsmtFd65ukUTQ?cluster=devnet)
* **Deploy Transaction:** [`4k6x7wv8As1CKioavA5kyoJaNGMPrwMSP6XEAeZgcGcexwsGXv4inqexKg3x9Dd7gTe1Fg8dDQuwdqAmW7ZBevYi`](https://solscan.io/tx/4k6x7wv8As1CKioavA5kyoJaNGMPrwMSP6XEAeZgcGcexwsGXv4inqexKg3x9Dd7gTe1Fg8dDQuwdqAmW7ZBevYi?cluster=devnet) (Slot `529937603`)
* **Verified End-to-End Devnet Circuit-Breaker Lifecycle:**
  1. `initialize_vault` + `evaluate_and_enforce` (`NORMAL`, live Chainlink Devnet `SOL/USD` `99B2bT...ynrR`): [`42sjTQi1...`](https://solscan.io/tx/42sjTQi1RfzcbXPwXxbJv83TLBqjsxpAvBSArnMMNQznW176R99BE3HZx6xBN1XjgUD8yEXRezjPxz3ceiNqmQh4?cluster=devnet)
  2. `deposit_guarded` (`0.01 SOL` accepted in `NORMAL`): [`2SVRbByU...`](https://solscan.io/tx/2SVRbByU739vPhYZ5E1hzb7cL13irXVvetnixPWjBQf5rzCjib5PtfRhSotPQ7v1mq6etSLqn4nLpcS5dAaRXgBy?cluster=devnet)
  3. `evaluate_and_enforce` (`PAUSED` tripped on-chain at `593 bps` spread, LTV `0%`): [`tHPCcauP...`](https://solscan.io/tx/tHPCcauP8n3whB7tikLdnpdJMVFFo73qeRCGzUqmHK7f2WJfrMhYxCcRKhLLBntkpmnZgM4wLxNkNudRfHKKfKi?cluster=devnet)
  4. `deposit_guarded` (`0.01 SOL` while `PAUSED`): **Reverted on-chain** (`VaultPausedBySentinel`)
  5. `reset_vault` (authority reset after live Chainlink freshness check): [`3BjLRLf8...`](https://solscan.io/tx/3BjLRLf8qUyGgaVwxNdwvpRgzvH38SvDb3Da4n5uJW29gc9racgxeUnCxq3hNhop6drvPFQ7uUwsJJhd4q3H7bt7?cluster=devnet)

### 3. Build & Test Locally
```bash
cd contracts
cargo-build-sbf --arch v3 --manifest-path programs/contracts/Cargo.toml --sbf-out-dir target/deploy
cargo test -- --nocapture   # 5 unit tests + 3 full SBF LiteSVM adversarial tests
```

## Attribution
Market prices, OHLCV history, and Solana on-chain DEX pool analytics are powered by **CoinGecko API**. On-chain reference feeds are read directly from **Chainlink Data Feeds on Solana** (`HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny`).
