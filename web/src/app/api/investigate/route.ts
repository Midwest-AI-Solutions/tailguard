import { NextRequest, NextResponse } from "next/server";
import { runIncidentInvestigation } from "@/lib/agent/investigator";
import { ChaosScenarioId } from "@/lib/risk-engine";

const ALLOWED_SCENARIOS: ChaosScenarioId[] = [
  "NONE",
  "LP_DRAIN_DISLOCATION",
  "WEEKEND_EQUITY_STALE",
  "SINGLE_POOL_SPOOF",
];

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      assetId?: string;
      chaosScenario?: ChaosScenarioId;
    };
    const assetId = body.assetId || "sol";
    const chaosScenario =
      body.chaosScenario && ALLOWED_SCENARIOS.includes(body.chaosScenario)
        ? body.chaosScenario
        : "NONE";

    const dossier = await runIncidentInvestigation(assetId, chaosScenario);
    return NextResponse.json(dossier);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Investigation failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
