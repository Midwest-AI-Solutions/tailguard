pub mod chainlink;
pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("6hGuDyD1ZYrLBv4nVHPbMjVpDzm445DNsmtFd65ukUTQ");

#[program]
pub mod contracts {
    use super::*;

    pub fn initialize_vault(
        ctx: Context<InitializeVault>,
        params: InitializeVaultParams,
    ) -> Result<()> {
        crate::instructions::initialize_vault::handle_initialize_vault(ctx, params)
    }

    pub fn evaluate_and_enforce(
        ctx: Context<EvaluateAndEnforce>,
        params: EvaluateParams,
    ) -> Result<()> {
        crate::instructions::evaluate_and_enforce::handle_evaluate_and_enforce(ctx, params)
    }

    pub fn deposit_guarded(ctx: Context<DepositGuarded>, amount_lamports: u64) -> Result<()> {
        crate::instructions::deposit_guarded::handle_deposit_guarded(ctx, amount_lamports)
    }

    pub fn reset_vault(ctx: Context<ResetVault>) -> Result<()> {
        crate::instructions::reset_vault::handle_reset_vault(ctx)
    }
}
