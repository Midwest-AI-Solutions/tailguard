use anchor_lang::prelude::*;

use crate::{
    chainlink::read_verified_chainlink_round,
    constants::*,
    error::TailGuardError,
    state::SentinelVault,
};

#[derive(Accounts)]
pub struct ResetVault<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut,
        seeds = [VAULT_SEED, vault.authority.as_ref(), &vault.asset_symbol],
        bump = vault.bump,
        has_one = authority @ TailGuardError::UnauthorizedAuthority
    )]
    pub vault: Account<'info, SentinelVault>,
    /// CHECK: Verified via `read_verified_chainlink_round` before allowing recovery.
    pub chainlink_feed: UncheckedAccount<'info>,
}

pub fn handle_reset_vault(ctx: Context<ResetVault>) -> Result<()> {
    let clock = Clock::get()?;
    let vault = &mut ctx.accounts.vault;

    let round = read_verified_chainlink_round(
        &ctx.accounts.chainlink_feed.to_account_info(),
        &vault.chainlink_feed,
        clock.unix_timestamp,
    )?;

    let oracle_age = u64::try_from(
        clock
            .unix_timestamp
            .checked_sub(round.timestamp)
            .ok_or(TailGuardError::InvalidOracleTimestamp)?,
    )
    .map_err(|_| error!(TailGuardError::InvalidOracleTimestamp))?;
    require!(
        oracle_age <= vault.max_staleness_secs,
        TailGuardError::StaleOracleFeed
    );

    vault.risk_tier = TIER_NORMAL;
    vault.active_ltv_bps = vault.default_ltv_bps;
    vault.deposits_enabled = true;
    vault.last_oracle_price_e8 = round.price_e8;
    vault.last_oracle_timestamp = round.timestamp;
    vault.last_updated_slot = clock.slot;

    msg!("TailGuard SentinelVault reset to NORMAL after verified Chainlink freshness check");
    Ok(())
}
