use anchor_lang::prelude::*;

#[error_code]
pub enum TailGuardError {
    #[msg("Chainlink feed account is not owned by the official Chainlink OCR2 Store program")]
    InvalidChainlinkOwner,
    #[msg("Provided Chainlink feed account does not match the vault's configured feed")]
    ChainlinkFeedMismatch,
    #[msg("Chainlink Transmissions account data is malformed or truncated")]
    MalformedChainlinkAccount,
    #[msg("Chainlink oracle reported a non-positive price")]
    NonPositiveOraclePrice,
    #[msg("Chainlink oracle timestamp is zero or in the future")]
    InvalidOracleTimestamp,
    #[msg("Chainlink oracle feed exceeds vault staleness limit")]
    StaleOracleFeed,
    #[msg("Signer is not authorized as the vault guardian or authority")]
    UnauthorizedGuardian,
    #[msg("Signer is not authorized as the vault authority")]
    UnauthorizedAuthority,
    #[msg("Vault deposits are paused by TailGuard sentinel circuit breaker")]
    VaultPausedBySentinel,
    #[msg("Deposit exceeds the reduced cap while vault is in GUARDED state")]
    GuardedDepositCapExceeded,
    #[msg("Invalid risk parameters or tier value")]
    InvalidRiskParameters,
    #[msg("Checked arithmetic overflow")]
    MathOverflow,
    #[msg("Deposit amount must be greater than zero")]
    ZeroDepositAmount,
}
