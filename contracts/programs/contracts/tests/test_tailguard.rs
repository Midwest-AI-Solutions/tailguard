use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{clock::Clock, instruction::Instruction, system_program},
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    contracts::{
        constants::*,
        instructions::{EvaluateParams, InitializeVaultParams},
        state::SentinelVault,
    },
    litesvm::LiteSVM,
    solana_sdk::{
        account::Account,
        message::{Message, VersionedMessage},
        signature::Keypair,
        signer::Signer,
        transaction::VersionedTransaction,
    },
};

fn pad_symbol(s: &str) -> [u8; 16] {
    let mut out = [0u8; 16];
    let bytes = s.as_bytes();
    let len = bytes.len().min(16);
    out[..len].copy_from_slice(&bytes[..len]);
    out
}

/// Constructs a byte-exact Chainlink OCR2 Store v2 `Transmissions` account (248 bytes).
fn build_chainlink_transmissions_bytes(
    description: &str,
    decimals: u8,
    round_id: u32,
    slot: u64,
    timestamp: u32,
    answer: i128,
) -> Vec<u8> {
    let mut buf = vec![0u8; TRANSMISSIONS_HEADER_LEN + TRANSMISSION_RECORD_LEN];
    buf[0..8].copy_from_slice(&TRANSMISSIONS_DISCRIMINATOR);
    buf[8] = 2; // version
    buf[9] = 1; // state
    let dbytes = description.as_bytes();
    let dlen = dbytes.len().min(32);
    buf[106..106 + dlen].copy_from_slice(&dbytes[..dlen]);
    buf[138] = decimals;
    buf[143..147].copy_from_slice(&round_id.to_le_bytes());
    buf[147] = 1; // granularity
    buf[148..152].copy_from_slice(&1u32.to_le_bytes()); // live_length = 1
    buf[152..156].copy_from_slice(&0u32.to_le_bytes()); // live_cursor = 0

    let off = TRANSMISSIONS_HEADER_LEN;
    buf[off..off + 8].copy_from_slice(&slot.to_le_bytes());
    buf[off + 8..off + 12].copy_from_slice(&timestamp.to_le_bytes());
    buf[off + 16..off + 32].copy_from_slice(&answer.to_le_bytes());
    buf
}

fn set_chainlink_feed_account(
    svm: &mut LiteSVM,
    feed_pubkey: Pubkey,
    owner: Pubkey,
    data: Vec<u8>,
) {
    let account = Account {
        lamports: 10_000_000,
        data,
        owner,
        executable: false,
        rent_epoch: 0,
    };
    svm.set_account(feed_pubkey, account).unwrap();
}

fn setup_svm() -> (LiteSVM, Pubkey, Keypair, Keypair, Pubkey, Pubkey, [u8; 16]) {
    let program_id = contracts::id();
    let authority = Keypair::new();
    let guardian = Keypair::new();
    let feed_pubkey = Pubkey::new_unique();
    let symbol = pad_symbol("SOL/USD");
    let (vault, _) = Pubkey::find_program_address(
        &[VAULT_SEED, authority.pubkey().as_ref(), &symbol],
        &program_id,
    );

    let mut svm = LiteSVM::new();
    let bytes = include_bytes!(concat!(
        env!("CARGO_TARGET_TMPDIR"),
        "/../deploy/contracts.so"
    ));
    svm.add_program(program_id, bytes);
    svm.airdrop(&authority.pubkey(), 10_000_000_000).unwrap();
    svm.airdrop(&guardian.pubkey(), 2_000_000_000).unwrap();

    // Set deterministic clock unix_timestamp = 1_796_515_900
    let mut clock: Clock = svm.get_sysvar();
    clock.unix_timestamp = 1_796_515_900;
    clock.slot = 477_974_250;
    svm.set_sysvar(&clock);

    // Inject fresh Chainlink SOL/USD = $56.70000000 (updated 60s ago)
    let feed_data = build_chainlink_transmissions_bytes(
        "SOL / USD",
        8,
        28_925_894,
        477_974_201,
        1_796_515_840,
        5_670_000_000,
    );
    set_chainlink_feed_account(&mut svm, feed_pubkey, CHAINLINK_STORE_PROGRAM_ID, feed_data);

    // Initialize vault
    let ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::InitializeVault {
            params: InitializeVaultParams {
                asset_symbol: symbol,
                guardian: guardian.pubkey(),
                chainlink_feed: feed_pubkey,
                max_staleness_secs: 600,
                guarded_spread_bps: 150, // 1.5%
                pause_spread_bps: 400,   // 4.0%
                default_ltv_bps: 7500,   // 75%
                guarded_ltv_bps: 4000,   // 40%
                max_guarded_deposit_lamports: 500_000_000, // 0.5 SOL
            },
        }
        .data(),
        contracts::accounts::InitializeVault {
            authority: authority.pubkey(),
            vault,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(&[ix], Some(&authority.pubkey()), &bh);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[&authority]).unwrap();
    svm.send_transaction(tx).unwrap();

    (svm, program_id, authority, guardian, feed_pubkey, vault, symbol)
}

fn read_vault(svm: &LiteSVM, vault: &Pubkey) -> SentinelVault {
    let acc = svm.get_account(vault).unwrap();
    let mut data: &[u8] = &acc.data;
    SentinelVault::try_deserialize(&mut data).unwrap()
}

#[test]
fn test_full_circuit_breaker_lifecycle() {
    let (mut svm, program_id, authority, guardian, feed_pubkey, vault, _) = setup_svm();

    // 1. Deposit 1 SOL succeeds in NORMAL mode
    let dep_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::DepositGuarded {
            amount_lamports: 1_000_000_000,
        }
        .data(),
        contracts::accounts::DepositGuarded {
            depositor: authority.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[dep_ix],
            Some(&authority.pubkey()),
            &bh,
        )),
        &[&authority],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_ok());
    assert_eq!(read_vault(&svm, &vault).total_deposited_lamports, 1_000_000_000);

    // 2. Guardian reports 2.0% long-tail DEX dislocation ($55.566 vs $56.70) -> GUARDED
    let incident_hash_1 = [0xAA; 32];
    let eval_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::EvaluateAndEnforce {
            params: EvaluateParams {
                pool_vwap_e8: 5_556_600_000,
                pool_liquidity_usd: 1_250_000,
                requested_tier: TIER_GUARDED,
                incident_hash: incident_hash_1,
            },
        }
        .data(),
        contracts::accounts::EvaluateAndEnforce {
            caller: guardian.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[eval_ix],
            Some(&guardian.pubkey()),
            &bh,
        )),
        &[&guardian],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_ok());

    let state = read_vault(&svm, &vault);
    assert_eq!(state.risk_tier, TIER_GUARDED);
    assert_eq!(state.active_ltv_bps, 4000);
    assert!(state.deposits_enabled);
    assert_eq!(state.last_spread_bps, 200);
    assert_eq!(state.last_incident_hash, incident_hash_1);
    assert_eq!(state.incident_count, 1);

    // 3. Large deposit (0.8 SOL > 0.5 SOL guarded cap) must REVERT
    let big_dep_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::DepositGuarded {
            amount_lamports: 800_000_000,
        }
        .data(),
        contracts::accounts::DepositGuarded {
            depositor: authority.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[big_dep_ix],
            Some(&authority.pubkey()),
            &bh,
        )),
        &[&authority],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_err());

    // 4. Severe 5.5% dislocation ($53.5815 vs $56.70) -> forces PAUSED even if guardian requests GUARDED
    let incident_hash_2 = [0xBB; 32];
    let eval_pause_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::EvaluateAndEnforce {
            params: EvaluateParams {
                pool_vwap_e8: 5_358_150_000,
                pool_liquidity_usd: 180_000,
                requested_tier: TIER_NORMAL, // compromised guardian tries to under-report!
                incident_hash: incident_hash_2,
            },
        }
        .data(),
        contracts::accounts::EvaluateAndEnforce {
            caller: guardian.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[eval_pause_ix],
            Some(&guardian.pubkey()),
            &bh,
        )),
        &[&guardian],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_ok());

    let state = read_vault(&svm, &vault);
    assert_eq!(state.risk_tier, TIER_PAUSED);
    assert_eq!(state.active_ltv_bps, 0);
    assert!(!state.deposits_enabled);
    assert_eq!(state.last_spread_bps, 550);
    assert_eq!(state.last_incident_hash, incident_hash_2);
    assert_eq!(state.incident_count, 2);

    // 5. Even tiny deposit reverts when PAUSED
    let tiny_dep_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::DepositGuarded {
            amount_lamports: 10_000,
        }
        .data(),
        contracts::accounts::DepositGuarded {
            depositor: authority.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[tiny_dep_ix],
            Some(&authority.pubkey()),
            &bh,
        )),
        &[&authority],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_err());

    // 6. Authority resets back to NORMAL after fresh Chainlink check
    let reset_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::ResetVault {}.data(),
        contracts::accounts::ResetVault {
            authority: authority.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[reset_ix],
            Some(&authority.pubkey()),
            &bh,
        )),
        &[&authority],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_ok());

    let state = read_vault(&svm, &vault);
    assert_eq!(state.risk_tier, TIER_NORMAL);
    assert_eq!(state.active_ltv_bps, 7500);
    assert!(state.deposits_enabled);
}

#[test]
fn test_rejects_spoofed_oracle_and_unauthorized_caller() {
    let (mut svm, program_id, _authority, guardian, feed_pubkey, vault, _) = setup_svm();

    // Attacker tries to call evaluate_and_enforce
    let attacker = Keypair::new();
    svm.airdrop(&attacker.pubkey(), 1_000_000_000).unwrap();
    let bad_caller_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::EvaluateAndEnforce {
            params: EvaluateParams {
                pool_vwap_e8: 5_670_000_000,
                pool_liquidity_usd: 10_000_000,
                requested_tier: TIER_PAUSED,
                incident_hash: [1u8; 32],
            },
        }
        .data(),
        contracts::accounts::EvaluateAndEnforce {
            caller: attacker.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[bad_caller_ix],
            Some(&attacker.pubkey()),
            &bh,
        )),
        &[&attacker],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_err());

    // Spoofed feed owner (owned by system_program instead of CHAINLINK_STORE_PROGRAM_ID)
    let spoofed_data = build_chainlink_transmissions_bytes(
        "SOL / USD",
        8,
        1,
        477_974_201,
        1_796_515_840,
        5_670_000_000,
    );
    set_chainlink_feed_account(&mut svm, feed_pubkey, system_program::ID, spoofed_data);

    let spoof_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::EvaluateAndEnforce {
            params: EvaluateParams {
                pool_vwap_e8: 5_670_000_000,
                pool_liquidity_usd: 10_000_000,
                requested_tier: TIER_NORMAL,
                incident_hash: [0u8; 32],
            },
        }
        .data(),
        contracts::accounts::EvaluateAndEnforce {
            caller: guardian.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[spoof_ix],
            Some(&guardian.pubkey()),
            &bh,
        )),
        &[&guardian],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_err());
}

#[test]
fn test_stale_oracle_blocks_deposits_and_forces_pause() {
    let (mut svm, program_id, authority, guardian, feed_pubkey, vault, _) = setup_svm();

    // Simulate weekend TradFi equity staleness: oracle last updated 2,500s ago (> 3 * 600s)
    let stale_data = build_chainlink_transmissions_bytes(
        "Bullish BLSH",
        8,
        99,
        477_900_000,
        1_796_513_400,
        1_741_457_500,
    );
    set_chainlink_feed_account(&mut svm, feed_pubkey, CHAINLINK_STORE_PROGRAM_ID, stale_data);

    // Deposit must revert with StaleOracleFeed
    let dep_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::DepositGuarded {
            amount_lamports: 100_000,
        }
        .data(),
        contracts::accounts::DepositGuarded {
            depositor: authority.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[dep_ix],
            Some(&authority.pubkey()),
            &bh,
        )),
        &[&authority],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_err());

    // Guardian evaluation detects severe staleness (> 3x max_staleness) -> auto-forces PAUSED
    let eval_ix = Instruction::new_with_bytes(
        program_id,
        &contracts::instruction::EvaluateAndEnforce {
            params: EvaluateParams {
                pool_vwap_e8: 1_741_457_500, // 0 bps spread, but oracle is severely stale!
                pool_liquidity_usd: 500_000,
                requested_tier: TIER_NORMAL,
                incident_hash: [0xCC; 32],
            },
        }
        .data(),
        contracts::accounts::EvaluateAndEnforce {
            caller: guardian.pubkey(),
            vault,
            chainlink_feed: feed_pubkey,
        }
        .to_account_metas(None),
    );
    let bh = svm.latest_blockhash();
    let tx = VersionedTransaction::try_new(
        VersionedMessage::Legacy(Message::new_with_blockhash(
            &[eval_ix],
            Some(&guardian.pubkey()),
            &bh,
        )),
        &[&guardian],
    )
    .unwrap();
    assert!(svm.send_transaction(tx).is_ok());

    let state = read_vault(&svm, &vault);
    assert_eq!(state.risk_tier, TIER_PAUSED);
    assert!(!state.deposits_enabled);
}
