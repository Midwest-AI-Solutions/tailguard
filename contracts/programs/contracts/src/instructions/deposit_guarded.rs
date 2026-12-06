use anchor_lang::prelude::*;

use crate::{
    chainlink::read_verified_chainlink_round,
    constants::*,
    error::TailGuardError,
    state::SentinelVault,
};

#[derive(Accounts)]
pub struct DepositGuarded<'info> {
    #[account(mut)]
    pub depositor: Signer<'info>,
    #[account(
        mut,
        seeds = [VAULT_SEED, vault.authority.as_ref(), &vault.asset_symbol],
        bump = vault.bump
    )]
    pub vault: Account<'info, SentinelVault>,
    /// CHECK: Owner, address, discriminator, and freshness verified inside `read_verified_chainlink_round`.
    pub chainlink_feed: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handle_deposit_guarded(ctx: Context<DepositGuarded>, amount_lamports: u64) -> Result<()> {
    require!(amount_lamports > 0, TailGuardError::ZeroDepositAmount);

    let clock = Clock::get()?;
    let vault = &mut ctx.accounts.vault;

    require!(
        vault.deposits_enabled && vault.risk_tier < TIER_PAUSED,
        TailGuardError::VaultPausedBySentinel
    );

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

    if vault.risk_tier == TIER_GUARDED {
        require!(
            amount_lamports <= vault.max_guarded_deposit_lamports,
            TailGuardError::GuardedDepositCapExceeded
        );
    }

    let cpi_accounts = anchor_lang::system_program::Transfer {
        from: ctx.accounts.depositor.to_account_info(),
        to: vault.to_account_info(),
    };
    let cpi_ctx = CpiContext::new(ctx.accounts.system_program.to_account_info(), cpi_accounts);
    anchor_lang::system_program::transfer(cpi_ctx, amount_lamports)?;

    vault.total_deposited_lamports = vault
        .total_deposited_lamports
        .checked_add(amount_lamports)
        .ok_or(TailGuardError::MathOverflow)?;
    vault.last_oracle_price_e8 = round.price_e8;
    vault.last_oracle_timestamp = round.timestamp;
    vault.last_updated_slot = clock.slot;

    Ok(())
}
