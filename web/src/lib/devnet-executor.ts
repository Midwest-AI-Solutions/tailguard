import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { getAssetById, TAILGUARD_PROGRAM_ID } from "./registry";
import { RiskTier, tierToNum } from "./risk-engine";
import { deriveSentinelVaultPda, padAssetSymbol } from "./solana-vault";

const DEVNET_RPC =
  process.env.SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";

function anchorDiscriminator(name: string): Buffer {
  return crypto
    .createHash("sha256")
    .update(`global:${name}`)
    .digest()
    .subarray(0, 8);
}

async function loadDevnetKeypair(): Promise<Keypair | null> {
  const inlineJson = process.env.TAILGUARD_DEVNET_KEYPAIR_JSON?.trim();
  if (inlineJson) {
    const raw = JSON.parse(inlineJson) as number[];
    return await Keypair.fromSecretKey(Uint8Array.from(raw));
  }

  const candidates = [
    process.env.TAILGUARD_DEVNET_KEYPAIR_PATH,
    path.join(os.homedir(), ".config/solana/tailguard/devnet-deployer.json"),
    path.resolve(process.cwd(), "../contracts/.keys/devnet-deployer.json"),
    path.resolve(process.cwd(), "contracts/.keys/devnet-deployer.json"),
  ].filter(Boolean) as string[];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as number[];
      return await Keypair.fromSecretKey(Uint8Array.from(raw));
    }
  }
  return null;
}

export interface DecodedOnchainVault {
  vaultPda: string;
  authority: string;
  guardian: string;
  chainlinkFeed: string;
  riskTier: RiskTier;
  activeLtvBps: number;
  depositsEnabled: boolean;
  totalDepositedLamports: string;
  lastOraclePriceUsd: number;
  lastPoolVwapUsd: number;
  lastSpreadBps: number;
  incidentCount: number;
  lastIncidentHashHex: string;
  lastUpdatedSlot: string;
}

function numToTier(n: number): RiskTier {
  if (n === 1) return "ELEVATED";
  if (n === 2) return "GUARDED";
  if (n >= 3) return "PAUSED";
  return "NORMAL";
}

export function decodeSentinelVaultAccount(
  vaultPda: string,
  data: Buffer
): DecodedOnchainVault | null {
  // 8 (disc) + 32 (authority) + 32 (guardian) + 16 (asset_symbol) + 32 (chainlink_feed)
  // + 8 (max_staleness) + 2 (guarded_spread) + 2 (pause_spread) + 2 (default_ltv)
  // + 2 (guarded_ltv) + 2 (active_ltv) + 1 (risk_tier) + 1 (deposits_enabled)
  // + 8 (total_deposited) + 8 (max_guarded_deposit) + 8 (last_oracle_price)
  // + 8 (last_oracle_ts) + 8 (last_pool_vwap) + 2 (last_spread_bps)
  // + 8 (last_pool_liq) + 32 (last_incident_hash) + 4 (incident_count) + 8 (last_updated_slot) + 1 (bump)
  if (data.length < 235) return null;

  let off = 8;
  const authority = new PublicKey(data.subarray(off, off + 32)).toBase58();
  off += 32;
  const guardian = new PublicKey(data.subarray(off, off + 32)).toBase58();
  off += 32;
  off += 16; // asset_symbol
  const chainlinkFeed = new PublicKey(data.subarray(off, off + 32)).toBase58();
  off += 32;
  off += 8 + 2 + 2 + 2 + 2; // config thresholds
  const activeLtvBps = data.readUInt16LE(off);
  off += 2;
  const riskTierNum = data.readUInt8(off);
  off += 1;
  const depositsEnabled = data.readUInt8(off) !== 0;
  off += 1;
  const totalDepositedLamports = data.readBigUInt64LE(off).toString();
  off += 8;
  off += 8; // max_guarded_deposit
  const lastOraclePriceE8 = Number(data.readBigUInt64LE(off));
  off += 8;
  off += 8; // last_oracle_timestamp
  const lastPoolVwapE8 = Number(data.readBigUInt64LE(off));
  off += 8;
  const lastSpreadBps = data.readUInt16LE(off);
  off += 2;
  off += 8; // last_pool_liquidity_usd
  const lastIncidentHashHex = data.subarray(off, off + 32).toString("hex");
  off += 32;
  const incidentCount = data.readUInt32LE(off);
  off += 4;
  const lastUpdatedSlot = data.readBigUInt64LE(off).toString();

  return {
    vaultPda,
    authority,
    guardian,
    chainlinkFeed,
    riskTier: numToTier(riskTierNum),
    activeLtvBps,
    depositsEnabled,
    totalDepositedLamports,
    lastOraclePriceUsd: lastOraclePriceE8 / 1e8,
    lastPoolVwapUsd: lastPoolVwapE8 / 1e8,
    lastSpreadBps,
    incidentCount,
    lastIncidentHashHex,
    lastUpdatedSlot,
  };
}

export interface DevnetExecutionResult {
  action: "evaluate_and_enforce" | "deposit_guarded" | "reset_vault";
  cluster: "devnet";
  programId: string;
  signerPubkey: string;
  vaultPda: string;
  initializedNow: boolean;
  signature: string | null;
  solscanUrl: string | null;
  status: "CONFIRMED" | "REVERTED_ONCHAIN" | "NOT_DEPLOYED";
  message: string;
  vaultState: DecodedOnchainVault | null;
}

export async function executeDevnetCircuitBreaker(params: {
  action: "evaluate_and_enforce" | "deposit_guarded" | "reset_vault";
  assetId: string;
  poolVwapUsd?: number;
  poolLiquidityUsd?: number;
  requestedTier?: RiskTier;
  incidentHashHex?: string;
  depositSol?: number;
}): Promise<DevnetExecutionResult> {
  const asset = getAssetById(params.assetId);
  if (!asset) throw new Error(`Unknown asset: ${params.assetId}`);

  const keypair = await loadDevnetKeypair();
  if (!keypair) {
    throw new Error("Devnet guardian keypair not found on server.");
  }

  const connection = new Connection(DEVNET_RPC, "confirmed");
  const programId = new PublicKey(TAILGUARD_PROGRAM_ID);
  const symbolLabel = `${asset.symbol}/USD`;
  const { pda } = await deriveSentinelVaultPda(
    keypair.publicKey.toBase58(),
    symbolLabel
  );
  const vaultPubkey = new PublicKey(pda);
  const feedPubkey = new PublicKey(asset.chainlinkFeedDevnet);

  // Check if program is deployed on Devnet
  const programInfo = await connection.getAccountInfo(programId);
  if (!programInfo || !programInfo.executable) {
    return {
      action: params.action,
      cluster: "devnet",
      programId: TAILGUARD_PROGRAM_ID,
      signerPubkey: keypair.publicKey.toBase58(),
      vaultPda: pda,
      initializedNow: false,
      signature: null,
      solscanUrl: null,
      status: "NOT_DEPLOYED",
      message: `Program ${TAILGUARD_PROGRAM_ID} is not yet deployed on Solana Devnet. Fund deployer ${keypair.publicKey.toBase58()} and run deploy.`,
      vaultState: null,
    };
  }

  // Auto-initialize Vault PDA on Devnet if missing
  let initializedNow = false;
  const existingVault = await connection.getAccountInfo(vaultPubkey);
  if (!existingVault) {
    const initDisc = anchorDiscriminator("initialize_vault");
    // InitializeVaultParams Borsh:
    // asset_symbol [u8;16] + guardian Pubkey(32) + chainlink_feed Pubkey(32)
    // + max_staleness_secs u64(8) + guarded_spread_bps u16(2) + pause_spread_bps u16(2)
    // + default_ltv_bps u16(2) + guarded_ltv_bps u16(2) + max_guarded_deposit_lamports u64(8)
    const buf = Buffer.alloc(8 + 16 + 32 + 32 + 8 + 2 + 2 + 2 + 2 + 8);
    let o = 0;
    initDisc.copy(buf, o);
    o += 8;
    padAssetSymbol(symbolLabel).copy(buf, o);
    o += 16;
    Buffer.from(keypair.publicKey.toBytes()).copy(buf, o);
    o += 32;
    Buffer.from(feedPubkey.toBytes()).copy(buf, o);
    o += 32;
    buf.writeBigUInt64LE(BigInt(asset.maxStalenessSecs), o);
    o += 8;
    buf.writeUInt16LE(asset.guardedSpreadBps, o);
    o += 2;
    buf.writeUInt16LE(asset.pauseSpreadBps, o);
    o += 2;
    buf.writeUInt16LE(asset.defaultLtvBps, o);
    o += 2;
    buf.writeUInt16LE(asset.guardedLtvBps, o);
    o += 2;
    buf.writeBigUInt64LE(BigInt(50_000_000), o); // 0.05 SOL guarded cap for live Devnet tests

    const initIx = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: keypair.publicKey, isSigner: true, isWritable: true },
        { pubkey: vaultPubkey, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: buf,
    });
    const tx = new Transaction().add(initIx);
    await sendAndConfirmTransaction(connection, tx, [keypair]);
    initializedNow = true;
  }

  let ix: TransactionInstruction;
  if (params.action === "evaluate_and_enforce") {
    const disc = anchorDiscriminator("evaluate_and_enforce");
    const vwapE8 = BigInt(Math.max(1, Math.round((params.poolVwapUsd ?? 50) * 1e8)));
    const liq = BigInt(Math.max(0, Math.round(params.poolLiquidityUsd ?? 1_000_000)));
    const tierNum = tierToNum(params.requestedTier ?? "NORMAL");
    const hashBuf = Buffer.from(
      (params.incidentHashHex || "0".repeat(64)).padEnd(64, "0").slice(0, 64),
      "hex"
    );
    const data = Buffer.alloc(8 + 8 + 8 + 1 + 32);
    disc.copy(data, 0);
    data.writeBigUInt64LE(vwapE8, 8);
    data.writeBigUInt64LE(liq, 16);
    data.writeUInt8(tierNum, 24);
    hashBuf.copy(data, 25);

    ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: keypair.publicKey, isSigner: true, isWritable: false },
        { pubkey: vaultPubkey, isSigner: false, isWritable: true },
        { pubkey: feedPubkey, isSigner: false, isWritable: false },
      ],
      data,
    });
  } else if (params.action === "deposit_guarded") {
    const disc = anchorDiscriminator("deposit_guarded");
    const lamports = BigInt(
      Math.max(1, Math.round((params.depositSol ?? 0.01) * 1_000_000_000))
    );
    const data = Buffer.alloc(8 + 8);
    disc.copy(data, 0);
    data.writeBigUInt64LE(lamports, 8);

    ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: keypair.publicKey, isSigner: true, isWritable: true },
        { pubkey: vaultPubkey, isSigner: false, isWritable: true },
        { pubkey: feedPubkey, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    });
  } else {
    const disc = anchorDiscriminator("reset_vault");
    ix = new TransactionInstruction({
      programId,
      keys: [
        { pubkey: keypair.publicKey, isSigner: true, isWritable: false },
        { pubkey: vaultPubkey, isSigner: false, isWritable: true },
        { pubkey: feedPubkey, isSigner: false, isWritable: false },
      ],
      data: disc,
    });
  }

  try {
    const tx = new Transaction().add(ix);
    const sig = await sendAndConfirmTransaction(connection, tx, [keypair]);
    const updatedAcc = await connection.getAccountInfo(vaultPubkey);
    const vaultState = updatedAcc
      ? decodeSentinelVaultAccount(pda, Buffer.from(updatedAcc.data))
      : null;

    return {
      action: params.action,
      cluster: "devnet",
      programId: TAILGUARD_PROGRAM_ID,
      signerPubkey: keypair.publicKey.toBase58(),
      vaultPda: pda,
      initializedNow,
      signature: sig,
      solscanUrl: `https://solscan.io/tx/${sig}?cluster=devnet`,
      status: "CONFIRMED",
      message: `Confirmed on Solana Devnet (${params.action})`,
      vaultState,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const updatedAcc = await connection.getAccountInfo(vaultPubkey);
    const vaultState = updatedAcc
      ? decodeSentinelVaultAccount(pda, Buffer.from(updatedAcc.data))
      : null;

    return {
      action: params.action,
      cluster: "devnet",
      programId: TAILGUARD_PROGRAM_ID,
      signerPubkey: keypair.publicKey.toBase58(),
      vaultPda: pda,
      initializedNow,
      signature: null,
      solscanUrl: null,
      status: "REVERTED_ONCHAIN",
      message: `Solana Devnet rejected tx (expected when circuit breaker blocks deposit): ${rawMsg.slice(0, 260)}`,
      vaultState,
    };
  }
}
