use anchor_lang::prelude::*;

use crate::{constants::*, error::TailGuardError};

#[derive(Debug, Clone, Copy)]
pub struct ParsedChainlinkRound {
    pub price_e8: u64,
    pub raw_answer: i128,
    pub decimals: u8,
    pub timestamp: i64,
    pub slot: u64,
    pub round_id: u32,
}

/// Parses and authenticates a live Solana Chainlink OCR2 Store `Transmissions` account
/// using direct zero-CPI account reads.
///
/// Verified byte layout (header = 200 bytes, each Transmission = 48 bytes):
/// - `0..8`: Anchor discriminator `[0x60, 0xb3, 0x45, 0x42, 0x80, 0x81, 0x49, 0x75]`
/// - `8`: `version: u8` (must be 2)
/// - `138`: `decimals: u8`
/// - `143..147`: `latest_round_id: u32`
/// - `148..152`: `live_length: u32`
/// - `152..156`: `live_cursor: u32`
/// - `200 + idx * 48`:
///     - `+0..8`: `slot: u64`
///     - `+8..12`: `timestamp: u32`
///     - `+16..32`: `answer: i128`
pub fn read_verified_chainlink_round(
    feed_account: &AccountInfo,
    expected_feed: &Pubkey,
    now_unix: i64,
) -> Result<ParsedChainlinkRound> {
    require_keys_eq!(
        *feed_account.owner,
        CHAINLINK_STORE_PROGRAM_ID,
        TailGuardError::InvalidChainlinkOwner
    );
    require_keys_eq!(
        feed_account.key(),
        *expected_feed,
        TailGuardError::ChainlinkFeedMismatch
    );

    let data = feed_account
        .try_borrow_data()
        .map_err(|_| error!(TailGuardError::MalformedChainlinkAccount))?;

    require!(
        data.len() >= TRANSMISSIONS_HEADER_LEN + TRANSMISSION_RECORD_LEN,
        TailGuardError::MalformedChainlinkAccount
    );
    require!(
        data[0..8] == TRANSMISSIONS_DISCRIMINATOR,
        TailGuardError::MalformedChainlinkAccount
    );

    let version = data[8];
    require!(version == 2, TailGuardError::MalformedChainlinkAccount);

    let decimals = data[138];
    require!(decimals <= 18, TailGuardError::MalformedChainlinkAccount);

    let round_id = u32::from_le_bytes(
        data[143..147]
            .try_into()
            .map_err(|_| error!(TailGuardError::MalformedChainlinkAccount))?,
    );
    let live_length = u32::from_le_bytes(
        data[148..152]
            .try_into()
            .map_err(|_| error!(TailGuardError::MalformedChainlinkAccount))?,
    );
    let live_cursor = u32::from_le_bytes(
        data[152..156]
            .try_into()
            .map_err(|_| error!(TailGuardError::MalformedChainlinkAccount))?,
    );

    require!(live_length > 0, TailGuardError::MalformedChainlinkAccount);

    let latest_idx = if live_cursor == 0 {
        live_length.checked_sub(1).ok_or(TailGuardError::MathOverflow)?
    } else {
        live_cursor.checked_sub(1).ok_or(TailGuardError::MathOverflow)?
    } as usize;

    let offset = TRANSMISSIONS_HEADER_LEN
        .checked_add(
            latest_idx
                .checked_mul(TRANSMISSION_RECORD_LEN)
                .ok_or(TailGuardError::MathOverflow)?,
        )
        .ok_or(TailGuardError::MathOverflow)?;
    let end = offset
        .checked_add(TRANSMISSION_RECORD_LEN)
        .ok_or(TailGuardError::MathOverflow)?;
    require!(end <= data.len(), TailGuardError::MalformedChainlinkAccount);

    let slot = u64::from_le_bytes(
        data[offset..offset + 8]
            .try_into()
            .map_err(|_| error!(TailGuardError::MalformedChainlinkAccount))?,
    );
    let ts_u32 = u32::from_le_bytes(
        data[offset + 8..offset + 12]
            .try_into()
            .map_err(|_| error!(TailGuardError::MalformedChainlinkAccount))?,
    );
    let raw_answer = i128::from_le_bytes(
        data[offset + 16..offset + 32]
            .try_into()
            .map_err(|_| error!(TailGuardError::MalformedChainlinkAccount))?,
    );

    require!(raw_answer > 0, TailGuardError::NonPositiveOraclePrice);

    let timestamp = i64::from(ts_u32);
    require!(
        timestamp > 0 && timestamp <= now_unix,
        TailGuardError::InvalidOracleTimestamp
    );

    let price_e8 = scale_to_e8(raw_answer as u128, decimals)?;

    Ok(ParsedChainlinkRound {
        price_e8,
        raw_answer,
        decimals,
        timestamp,
        slot,
        round_id,
    })
}

pub fn scale_to_e8(value: u128, decimals: u8) -> Result<u64> {
    let scaled = if decimals == TARGET_PRICE_DECIMALS {
        value
    } else if decimals < TARGET_PRICE_DECIMALS {
        let pow = 10u128
            .checked_pow(u32::from(TARGET_PRICE_DECIMALS - decimals))
            .ok_or(TailGuardError::MathOverflow)?;
        value.checked_mul(pow).ok_or(TailGuardError::MathOverflow)?
    } else {
        let pow = 10u128
            .checked_pow(u32::from(decimals - TARGET_PRICE_DECIMALS))
            .ok_or(TailGuardError::MathOverflow)?;
        value.checked_div(pow).ok_or(TailGuardError::MathOverflow)?
    };
    u64::try_from(scaled).map_err(|_| error!(TailGuardError::MathOverflow))
}

/// Computes `|oracle_e8 - pool_e8| * 10_000 / oracle_e8` capped at `u16::MAX`.
pub fn compute_spread_bps(oracle_e8: u64, pool_e8: u64) -> Result<u16> {
    require!(oracle_e8 > 0, TailGuardError::NonPositiveOraclePrice);
    let diff = u128::from(oracle_e8.abs_diff(pool_e8));
    let bps = diff
        .checked_mul(u128::from(MAX_BPS))
        .ok_or(TailGuardError::MathOverflow)?
        .checked_div(u128::from(oracle_e8))
        .ok_or(TailGuardError::MathOverflow)?;
    Ok(u16::try_from(bps).unwrap_or(u16::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::solana_program::system_program;

    fn mock_transmissions(
        decimals: u8,
        round_id: u32,
        live_length: u32,
        live_cursor: u32,
        write_idx: usize,
        slot: u64,
        ts: u32,
        answer: i128,
    ) -> Vec<u8> {
        let mut buf = vec![0u8; TRANSMISSIONS_HEADER_LEN + (live_length as usize) * TRANSMISSION_RECORD_LEN];
        buf[0..8].copy_from_slice(&TRANSMISSIONS_DISCRIMINATOR);
        buf[8] = 2;
        buf[9] = 1;
        buf[106..115].copy_from_slice(b"SOL / USD");
        buf[138] = decimals;
        buf[143..147].copy_from_slice(&round_id.to_le_bytes());
        buf[147] = 1;
        buf[148..152].copy_from_slice(&live_length.to_le_bytes());
        buf[152..156].copy_from_slice(&live_cursor.to_le_bytes());

        let off = TRANSMISSIONS_HEADER_LEN + write_idx * TRANSMISSION_RECORD_LEN;
        buf[off..off + 8].copy_from_slice(&slot.to_le_bytes());
        buf[off + 8..off + 12].copy_from_slice(&ts.to_le_bytes());
        buf[off + 16..off + 32].copy_from_slice(&answer.to_le_bytes());
        buf
    }

    #[test]
    fn test_scale_to_e8_all_chainlink_decimals() {
        assert_eq!(scale_to_e8(5_670_000_000, 8).unwrap(), 5_670_000_000);
        assert_eq!(scale_to_e8(1_196_639, 6).unwrap(), 119_663_900);
        assert_eq!(
            scale_to_e8(1_002_953_000_000_000_000, 18).unwrap(),
            100_295_300
        );
    }

    #[test]
    fn test_compute_spread_bps_precision_and_rejection() {
        assert_eq!(compute_spread_bps(5_670_000_000, 5_670_000_000).unwrap(), 0);
        assert_eq!(compute_spread_bps(5_670_000_000, 5_556_600_000).unwrap(), 200);
        assert_eq!(compute_spread_bps(5_670_000_000, 5_358_150_000).unwrap(), 550);
        assert!(compute_spread_bps(0, 100).is_err());
    }

    #[test]
    fn test_read_verified_chainlink_round_valid_and_ring_buffer() {
        let feed_key = Pubkey::new_unique();
        let mut lamports = 10_000_000u64;
        // Ring buffer of 4 entries, cursor = 0 -> latest is index 3
        let mut data = mock_transmissions(8, 28_925_894, 4, 0, 3, 477_974_201, 1_796_515_840, 5_670_000_000);
        let owner = CHAINLINK_STORE_PROGRAM_ID;
        let info = AccountInfo::new(&feed_key, false, false, &mut lamports, &mut data, &owner, false, 0);

        let parsed = read_verified_chainlink_round(&info, &feed_key, 1_796_515_900).unwrap();
        assert_eq!(parsed.price_e8, 5_670_000_000);
        assert_eq!(parsed.round_id, 28_925_894);
        assert_eq!(parsed.slot, 477_974_201);
        assert_eq!(parsed.timestamp, 1_796_515_840);
    }

    #[test]
    fn test_read_verified_chainlink_round_adversarial_rejections() {
        let feed_key = Pubkey::new_unique();
        let other_key = Pubkey::new_unique();
        let valid_owner = CHAINLINK_STORE_PROGRAM_ID;
        let fake_owner = system_program::ID;

        // 1. Spoofed owner rejected
        let mut lamports = 1_000_000u64;
        let mut data = mock_transmissions(8, 1, 1, 0, 0, 100, 1_796_515_840, 5_670_000_000);
        let bad_owner_info = AccountInfo::new(&feed_key, false, false, &mut lamports, &mut data, &fake_owner, false, 0);
        assert!(read_verified_chainlink_round(&bad_owner_info, &feed_key, 1_796_515_900).is_err());

        // 2. Wrong feed pubkey rejected
        let mut lamports2 = 1_000_000u64;
        let mut data2 = mock_transmissions(8, 1, 1, 0, 0, 100, 1_796_515_840, 5_670_000_000);
        let info2 = AccountInfo::new(&feed_key, false, false, &mut lamports2, &mut data2, &valid_owner, false, 0);
        assert!(read_verified_chainlink_round(&info2, &other_key, 1_796_515_900).is_err());

        // 3. Non-positive oracle answer rejected
        let mut lamports3 = 1_000_000u64;
        let mut data3 = mock_transmissions(8, 1, 1, 0, 0, 100, 1_796_515_840, 0);
        let info3 = AccountInfo::new(&feed_key, false, false, &mut lamports3, &mut data3, &valid_owner, false, 0);
        assert!(read_verified_chainlink_round(&info3, &feed_key, 1_796_515_900).is_err());

        // 4. Future oracle timestamp rejected
        let mut lamports4 = 1_000_000u64;
        let mut data4 = mock_transmissions(8, 1, 1, 0, 0, 100, 1_796_516_500, 5_670_000_000);
        let info4 = AccountInfo::new(&feed_key, false, false, &mut lamports4, &mut data4, &valid_owner, false, 0);
        assert!(read_verified_chainlink_round(&info4, &feed_key, 1_796_515_900).is_err());

        // 5. Corrupted discriminator rejected
        let mut lamports5 = 1_000_000u64;
        let mut data5 = mock_transmissions(8, 1, 1, 0, 0, 100, 1_796_515_840, 5_670_000_000);
        data5[0] ^= 0xFF;
        let info5 = AccountInfo::new(&feed_key, false, false, &mut lamports5, &mut data5, &valid_owner, false, 0);
        assert!(read_verified_chainlink_round(&info5, &feed_key, 1_796_515_900).is_err());
    }
}
