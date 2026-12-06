use anchor_lang::prelude::*;

pub const VAULT_SEED: &[u8] = b"tailguard_vault";

/// Official Chainlink Data Feeds OCR2 Store Program on Solana Mainnet & Devnet.
pub const CHAINLINK_STORE_PROGRAM_ID: Pubkey =
    pubkey!("HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny");

/// Anchor account discriminator for Chainlink OCR2 `Transmissions` accounts.
/// Verified against live Solana Mainnet & Devnet Chainlink accounts.
pub const TRANSMISSIONS_DISCRIMINATOR: [u8; 8] = [0x60, 0xb3, 0x45, 0x42, 0x80, 0x81, 0x49, 0x75];

pub const TRANSMISSIONS_HEADER_LEN: usize = 200;
pub const TRANSMISSION_RECORD_LEN: usize = 48;

pub const MAX_BPS: u16 = 10_000;
pub const TARGET_PRICE_DECIMALS: u8 = 8;

pub const TIER_NORMAL: u8 = 0;
pub const TIER_ELEVATED: u8 = 1;
pub const TIER_GUARDED: u8 = 2;
pub const TIER_PAUSED: u8 = 3;
