use anchor_lang::prelude::*;

use crate::{constants::*, error::TailGuardError, state::SentinelVault};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct InitializeVaultParams {
    pub asset_symbol: [u8; 16],
    pub guardian: Pubkey,
    pub chainlink_feed: Pubkey,
    pub max_staleness_secs: u64,
    pub guarded_spread_bps: u16,
    pub pause_spread_bps: u16,
    pub default_ltv_bps: u16,
    pub guarded_ltv_bps: u16,
    pub max_guarded_deposit_lamports: u64,
}

#[derive(Accounts)]
#[instruction(params: InitializeVaultParams)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + SentinelVault::INIT_SPACE,
        seeds = [VAULT_SEED, authority.key().as_ref(), &params.asset_symbol],
        bump
    )]
    pub vault: Account<'info, SentinelVault>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_vault(
    ctx: Context<InitializeVault>,
    params: InitializeVaultParams,
) -> Result<()> {
    require!(
        params.max_staleness_secs > 0,
        TailGuardError::InvalidRiskParameters
    );
    require!(
        params.guarded_spread_bps > 0
            && params.guarded_spread_bps < params.pause_spread_bps
            && params.pause_spread_bps <= MAX_BPS,
        TailGuardError::InvalidRiskParameters
    );
    require!(
        params.guarded_ltv_bps <= params.default_ltv_bps && params.default_ltv_bps <= MAX_BPS,
        TailGuardError::InvalidRiskParameters
    );

    let vault = &mut ctx.accounts.vault;
    vault.authority = ctx.accounts.authority.key();
    vault.guardian = params.guardian;
    vault.asset_symbol = params.asset_symbol;
    vault.chainlink_feed = params.chainlink_feed;
    vault.max_staleness_secs = params.max_staleness_secs;
    vault.guarded_spread_bps = params.guarded_spread_bps;
    vault.pause_spread_bps = params.pause_spread_bps;
    vault.default_ltv_bps = params.default_ltv_bps;
    vault.guarded_ltv_bps = params.guarded_ltv_bps;
    vault.active_ltv_bps = params.default_ltv_bps;
    vault.risk_tier = TIER_NORMAL;
    vault.deposits_enabled = true;
    vault.total_deposited_lamports = 0;
    vault.max_guarded_deposit_lamports = params.max_guarded_deposit_lamports;
    vault.last_oracle_price_e8 = 0;
    vault.last_oracle_timestamp = 0;
    vault.last_pool_vwap_e8 = 0;
    vault.last_spread_bps = 0;
    vault.last_pool_liquidity_usd = 0;
    vault.last_incident_hash = [0u8; 32];
    vault.incident_count = 0;
    vault.last_updated_slot = Clock::get()?.slot;
    vault.bump = ctx.bumps.vault;

    msg!("TailGuard SentinelVault initialized");
    Ok(())
}
