use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct SentinelVault {
    pub authority: Pubkey,
    pub guardian: Pubkey,
    pub asset_symbol: [u8; 16],
    pub chainlink_feed: Pubkey,
    pub max_staleness_secs: u64,
    pub guarded_spread_bps: u16,
    pub pause_spread_bps: u16,
    pub default_ltv_bps: u16,
    pub guarded_ltv_bps: u16,
    pub active_ltv_bps: u16,
    pub risk_tier: u8,
    pub deposits_enabled: bool,
    pub total_deposited_lamports: u64,
    pub max_guarded_deposit_lamports: u64,
    pub last_oracle_price_e8: u64,
    pub last_oracle_timestamp: i64,
    pub last_pool_vwap_e8: u64,
    pub last_spread_bps: u16,
    pub last_pool_liquidity_usd: u64,
    pub last_incident_hash: [u8; 32],
    pub incident_count: u32,
    pub last_updated_slot: u64,
    pub bump: u8,
}

#[event]
pub struct CircuitBreakerEvent {
    pub vault: Pubkey,
    pub asset_symbol: [u8; 16],
    pub previous_tier: u8,
    pub new_tier: u8,
    pub oracle_price_e8: u64,
    pub pool_vwap_e8: u64,
    pub spread_bps: u16,
    pub oracle_age_secs: u64,
    pub active_ltv_bps: u16,
    pub deposits_enabled: bool,
    pub incident_hash: [u8; 32],
    pub slot: u64,
}
