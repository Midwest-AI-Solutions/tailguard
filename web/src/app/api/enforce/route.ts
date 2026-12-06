import { NextRequest, NextResponse } from "next/server";
import { executeDevnetCircuitBreaker } from "@/lib/devnet-executor";
import { RiskTier } from "@/lib/risk-engine";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: "evaluate_and_enforce" | "deposit_guarded" | "reset_vault";
      assetId?: string;
      poolVwapUsd?: number;
      poolLiquidityUsd?: number;
      requestedTier?: RiskTier;
      incidentHashHex?: string;
      depositSol?: number;
    };

    const action = body.action || "evaluate_and_enforce";
    const assetId = body.assetId || "sol";

    const result = await executeDevnetCircuitBreaker({
      action,
      assetId,
      poolVwapUsd: body.poolVwapUsd,
      poolLiquidityUsd: body.poolLiquidityUsd,
      requestedTier: body.requestedTier,
      incidentHashHex: body.incidentHashHex,
      depositSol: body.depositSol,
    });

    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Devnet execution error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
