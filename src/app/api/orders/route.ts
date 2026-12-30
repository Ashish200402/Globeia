import { NextRequest, NextResponse } from "next/server";
import { listOrdersData } from "@/lib/orders-service";
import { ALL_STAGES, RISK_FILTERS, type RiskFilter } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const stageParam = searchParams.get("stage")?.trim().toUpperCase() || "ALL";
  const riskParam = searchParams.get("risk")?.trim().toUpperCase() || "ALL";

  if (stageParam !== "ALL" && !(ALL_STAGES as readonly string[]).includes(stageParam)) {
    return NextResponse.json(
      { error: `Invalid stage filter "${stageParam}".` },
      { status: 400 }
    );
  }

  if (!(RISK_FILTERS as readonly string[]).includes(riskParam)) {
    return NextResponse.json(
      { error: `Invalid risk filter "${riskParam}".` },
      { status: 400 }
    );
  }

  const data = await listOrdersData({
    stage: stageParam,
    risk: riskParam as RiskFilter,
  });

  const { cacheStatus, ...body } = data;
  return NextResponse.json(body, {
    headers: {
      "X-Cache": cacheStatus ?? "BYPASS",
    },
  });
}
