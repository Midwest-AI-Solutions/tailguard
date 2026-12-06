use anchor_lang::prelude::*;

use crate::{
    chainlink::{compute_spread_bps, read_verified_chainlink_round},
    constants::*,
    error::TailGuardError,
    state::{CircuitBreakerEvent, SentinelVault},
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct EvaluateParams {
    pub pool_vwap_e8: u64,
    pub pool_liquidity_usd: u64,
    pub requested_tier: u8,
    pub incident_hash: [u8; 32],
}

#[derive(Accounts)]
pub struct EvaluateAndEnforce<'info> {
    pub caller: Signer<'info>,
    #[account(
        mut,
        seeds = [VAULT_SEED, vault.authority.as_ref(), &vault.asset_symbol],
        bump = vault.bump,
        constraint = (caller.key() == vault.guardian || caller.key() == vault.authority)
            @ TailGuardError::UnauthorizedGuardian
    )]
    pub vault: Account<'info, SentinelVault>,
    /// CHECK: Owner, address, discriminator, and bounds verified inside `read_verified_chainlink_round`.
    pub chainlink_feed: UncheckedAccount<'info>,
}

pub fn handle_evaluate_and_enforce(
    ctx: Context<EvaluateAndEnforce>,
    params: EvaluateParams,
) -> Result<()> {
    require!(
        params.requested_tier <= TIER_PAUSED,
        TailGuardError::InvalidRiskParameters
    );
    require!(params.pool_vwap_e8 > 0, TailGuardError::InvalidRiskParameters);

    let clock = Clock::get()?;
    let vault = &mut ctx.accounts.vault;
    let round = read_verified_chainlink_round(
        &ctx.accounts.chainlink_feed.to_account_info(),
        &vault.chainlink_feed,
        clock.unix_timestamp,
    )?;

    let oracle_age_secs = u64::try_from(
        clock
            .unix_timestamp
            .checked_sub(round.timestamp)
            .ok_or(TailGuardError::InvalidOracleTimestamp)?,
    )
    .map_err(|_| error!(TailGuardError::InvalidOracleTimestamp))?;

    let spread_bps = compute_spread_bps(round.price_e8, params.pool_vwap_e8)?;

    // Deterministic on-chain safety floor: even a compromised guardian cannot downgrade
    // below what the live Chainlink feed + long-tail spread requires.
    let mut mandatory_tier = TIER_NORMAL;
    if spread_bps >= vault.pause_spread_bps {
        mandatory_tier = TIER_PAUSED;
    } else if spread_bps >= vault.guarded_spread_bps {
        mandatory_tier = TIER_GUARDED;
    }

    let severe_staleness = vault
        .max_staleness_secs
        .checked_mul(3)
        .ok_or(TailGuardError::MathOverflow)?;
    if oracle_age_secs > severe_staleness {
        mandatory_tier = TIER_PAUSED;
    } else if oracle_age_secs > vault.max_staleness_secs {
        mandatory_tier = mandatory_tier.max(TIER_GUARDED);
    }

    // Guardian can escalate protection (e.g. CoinGecko detected LP rug/mint risk),
    // while authority or mandatory floor bounds downgrades.
    let previous_tier = vault.risk_tier;
    let effective_tier = if ctx.accounts.caller.key() == vault.authority {
        params.requested_tier.max(mandatory_tier)
    } else {
        // Automated guardian is monotonic-escalating unless on-chain state is already Normal
        previous_tier.max(params.requested_tier).max(mandatory_tier)
    };

    let (active_ltv_bps, deposits_enabled) = match effective_tier {
        TIER_NORMAL => (vault.default_ltv_bps, true),
        TIER_ELEVATED => (vault.default_ltv_bps, true),
        TIER_GUARDED => (vault.guarded_ltv_bps, true),
        _ => (0, false),
    };

    vault.risk_tier = effective_tier;
    vault.active_ltv_bps = active_ltv_bps;
    vault.deposits_enabled = deposits_enabled;
    vault.last_oracle_price_e8 = round.price_e8;
    vault.last_oracle_timestamp = round.timestamp;
    vault.last_pool_vwap_e8 = params.pool_vwap_e8;
    vault.last_spread_bps = spread_bps;
    vault.last_pool_liquidity_usd = params.pool_liquidity_usd;
    vault.last_incident_hash = params.incident_hash;
    vault.last_updated_slot = clock.slot;

    if effective_tier >= TIER_GUARDED {
        vault.incident_count = vault
            .incident_count
            .checked_add(1)
            .ok_or(TailGuardError::MathOverflow)?;
    }

    emit!(CircuitBreakerEvent {
        vault: vault.key(),
        asset_symbol: vault.asset_symbol,
        previous_tier,
        new_tier: effective_tier,
        oracle_price_e8: round.price_e8,
        pool_vwap_e8: params.pool_vwap_e8,
        spread_bps,
        oracle_age_secs,
        active_ltv_bps,
        deposits_enabled,
        incident_hash: params.incident_hash,
        slot: clock.slot,
    });

    Ok(())
}
