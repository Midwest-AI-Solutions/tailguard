import { CHAINLINK_STORE_PROGRAM_ID } from "./registry";

export interface ChainlinkRoundReading {
  feedAddress: string;
  cluster: "mainnet-beta" | "devnet";
  owner: string;
  ownerVerified: boolean;
  description: string;
  decimals: number;
  roundId: number;
  slot: number;
  timestamp: number;
  ageSecs: number;
  priceUsd: number;
  rawAnswer: string;
}

const EXPECTED_DISCRIMINATOR = [0x60, 0xb3, 0x45, 0x42, 0x80, 0x81, 0x49, 0x75];
const HEADER_LEN = 200;
const RECORD_LEN = 48;

const SOLANA_MAINNET_RPC =
  process.env.SOLANA_MAINNET_RPC || "https://api.mainnet-beta.solana.com";
const SOLANA_DEVNET_RPC =
  process.env.SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";

function decodeTransmissionsBuffer(
  buf: Buffer,
  feedAddress: string,
  owner: string,
  cluster: "mainnet-beta" | "devnet",
  nowUnix: number
): ChainlinkRoundReading | null {
  if (buf.length < HEADER_LEN + RECORD_LEN) return null;

  for (let i = 0; i < 8; i++) {
    if (buf[i] !== EXPECTED_DISCRIMINATOR[i]) return null;
  }

  const version = buf[8];
  if (version !== 2) return null;

  const description = buf
    .subarray(106, 138)
    .toString("utf8")
    .replace(/\0+$/, "")
    .trim();
  const decimals = buf[138];
  const roundId = buf.readUInt32LE(143);
  const liveLength = buf.readUInt32LE(148);
  const liveCursor = buf.readUInt32LE(152);
  if (liveLength === 0) return null;

  const latestIdx = liveCursor === 0 ? liveLength - 1 : liveCursor - 1;
  const off = HEADER_LEN + latestIdx * RECORD_LEN;
  if (off + RECORD_LEN > buf.length) return null;

  const slot = Number(buf.readBigUInt64LE(off));
  const timestamp = buf.readUInt32LE(off + 8);
  const lo = buf.readBigUInt64LE(off + 16);
  const hi = buf.readBigInt64LE(off + 24);
  const rawAnswer = (hi << BigInt(64)) | lo;
  const priceUsd = Number(rawAnswer) / Math.pow(10, decimals);

  return {
    feedAddress,
    cluster,
    owner,
    ownerVerified: owner === CHAINLINK_STORE_PROGRAM_ID,
    description,
    decimals,
    roundId,
    slot,
    timestamp,
    ageSecs: Math.max(0, nowUnix - timestamp),
    priceUsd,
    rawAnswer: rawAnswer.toString(),
  };
}

export async function fetchChainlinkFeedsBatch(
  feedAddresses: string[],
  cluster: "mainnet-beta" | "devnet" = "mainnet-beta"
): Promise<Map<string, ChainlinkRoundReading>> {
  const unique = Array.from(new Set(feedAddresses));
  const rpcUrl = cluster === "mainnet-beta" ? SOLANA_MAINNET_RPC : SOLANA_DEVNET_RPC;
  const results = new Map<string, ChainlinkRoundReading>();
  if (unique.length === 0) return results;

  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getMultipleAccounts",
      params: [unique, { encoding: "base64", commitment: "confirmed" }],
    }),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`Solana RPC error (${res.status}) on ${cluster}`);
  }

  const json = (await res.json()) as {
    result?: { value: Array<{ owner: string; data: [string, string] } | null> };
  };
  const values = json.result?.value ?? [];
  const nowUnix = Math.floor(Date.now() / 1000);

  unique.forEach((addr, idx) => {
    const acc = values[idx];
    if (!acc || !acc.data?.[0]) return;
    const buf = Buffer.from(acc.data[0], "base64");
    const parsed = decodeTransmissionsBuffer(buf, addr, acc.owner, cluster, nowUnix);
    if (parsed) {
      results.set(addr, parsed);
    }
  });

  return results;
}

export interface SplMintAuthorityInfo {
  mint: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  supply: string | null;
  decimals: number | null;
}

export async function inspectSplMintAuthority(
  mint: string
): Promise<SplMintAuthorityInfo> {
  try {
    const res = await fetch(SOLANA_MAINNET_RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getAccountInfo",
        params: [mint, { encoding: "jsonParsed", commitment: "confirmed" }],
      }),
      cache: "no-store",
    });
    const json = (await res.json()) as {
      result?: {
        value?: {
          data?: {
            parsed?: {
              info?: {
                mintAuthority?: string | null;
                freezeAuthority?: string | null;
                supply?: string;
                decimals?: number;
              };
            };
          };
        };
      };
    };
    const info = json.result?.value?.data?.parsed?.info;
    return {
      mint,
      mintAuthority: info?.mintAuthority ?? null,
      freezeAuthority: info?.freezeAuthority ?? null,
      supply: info?.supply ?? null,
      decimals: info?.decimals ?? null,
    };
  } catch {
    return {
      mint,
      mintAuthority: null,
      freezeAuthority: null,
      supply: null,
      decimals: null,
    };
  }
}
