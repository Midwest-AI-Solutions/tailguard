import crypto from "crypto";
import { PublicKey } from "@solana/web3.js";
import { TAILGUARD_PROGRAM_ID } from "./registry";
import { RiskTier, tierToNum } from "./risk-engine";

const VAULT_SEED = Buffer.from("tailguard_vault");

export function padAssetSymbol(symbol: string): Buffer {
  const buf = Buffer.alloc(16, 0);
  Buffer.from(symbol.slice(0, 16), "utf8").copy(buf);
  return buf;
}

export async function deriveSentinelVaultPda(
  authorityPubkey: string,
  assetSymbol: string
): Promise<{ pda: string; bump: number }> {
  const programId = new PublicKey(TAILGUARD_PROGRAM_ID);
  const authority = new PublicKey(authorityPubkey);
  const [pda, bump] = await PublicKey.findProgramAddress(
    [VAULT_SEED, authority.toBytes(), padAssetSymbol(assetSymbol)],
    programId
  );
  return { pda: pda.toBase58(), bump };
}

function anchorInstructionDiscriminator(name: string): Buffer {
  return crypto
    .createHash("sha256")
    .update(`global:${name}`)
    .digest()
    .subarray(0, 8);
}

export interface AnchorInstructionPreview {
  programId: string;
  instructionName: string;
  discriminatorHex: string;
  vaultPda: string;
  chainlinkFeedDevnet: string;
  chainlinkFeedMainnet: string;
  poolVwapE8: string;
  poolLiquidityUsd: string;
  requestedTier: RiskTier;
  requestedTierNum: number;
  incidentHashHex: string;
  serializedDataBase64: string;
  serializedByteLength: number;
}

/**
 * Builds the exact Anchor-compatible Borsh instruction buffer for
 * `contracts::evaluate_and_enforce(EvaluateParams)` so judges can inspect
 * or broadcast the exact on-chain Solana circuit-breaker payload.
 */
export async function buildEvaluateInstructionPreview(params: {
  authorityPubkey?: string;
  assetSymbol: string;
  chainlinkFeedMainnet: string;
  chainlinkFeedDevnet: string;
  poolVwapUsd: number;
  poolLiquidityUsd: number;
  requestedTier: RiskTier;
  incidentHashHex: string;
}): Promise<AnchorInstructionPreview> {
  const authority =
    params.authorityPubkey || "11111111111111111111111111111111";
  const { pda } = await deriveSentinelVaultPda(authority, params.assetSymbol);

  const disc = anchorInstructionDiscriminator("evaluate_and_enforce");
  const poolVwapE8 = BigInt(Math.max(1, Math.round(params.poolVwapUsd * 1e8)));
  const poolLiq = BigInt(Math.max(0, Math.round(params.poolLiquidityUsd)));
  const tierNum = tierToNum(params.requestedTier);
  const hashBytes = Buffer.from(params.incidentHashHex, "hex");

  // EvaluateParams Borsh layout:
  // pool_vwap_e8: u64 (8) + pool_liquidity_usd: u64 (8) + requested_tier: u8 (1) + incident_hash: [u8; 32] (32)
  const payload = Buffer.alloc(8 + 8 + 8 + 1 + 32);
  disc.copy(payload, 0);
  payload.writeBigUInt64LE(poolVwapE8, 8);
  payload.writeBigUInt64LE(poolLiq, 16);
  payload.writeUInt8(tierNum, 24);
  hashBytes.subarray(0, 32).copy(payload, 25);

  return {
    programId: TAILGUARD_PROGRAM_ID,
    instructionName: "evaluate_and_enforce",
    discriminatorHex: disc.toString("hex"),
    vaultPda: pda,
    chainlinkFeedMainnet: params.chainlinkFeedMainnet,
    chainlinkFeedDevnet: params.chainlinkFeedDevnet,
    poolVwapE8: poolVwapE8.toString(),
    poolLiquidityUsd: poolLiq.toString(),
    requestedTier: params.requestedTier,
    requestedTierNum: tierNum,
    incidentHashHex: params.incidentHashHex,
    serializedDataBase64: payload.toString("base64"),
    serializedByteLength: payload.length,
  };
}
