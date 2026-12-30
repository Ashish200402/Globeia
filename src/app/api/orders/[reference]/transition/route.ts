import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ServiceError, transitionOrder } from "@/lib/orders-service";
import { ALL_STAGES, TRANSITION_ACTIONS } from "@/lib/types";

export const dynamic = "force-dynamic";

const transitionBodySchema = z.object({
  action: z.enum(TRANSITION_ACTIONS),
  actorName: z.string({ required_error: "actorName is required." }),
  holdReason: z.string().nullable().optional(),
  toStage: z.enum(ALL_STAGES).nullable().optional(),
  expectedFromStage: z.enum(ALL_STAGES).nullable().optional(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ reference: string }> }
) {
  const { reference } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const parsed = transitionBodySchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return NextResponse.json(
      {
        error: firstIssue
          ? `${firstIssue.path.join(".") || "body"}: ${firstIssue.message}`
          : "Invalid transition payload.",
      },
      { status: 400 }
    );
  }

  try {
    const order = await transitionOrder(reference, parsed.data);
    return NextResponse.json({ order });
  } catch (err) {
    if (err instanceof ServiceError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("Unexpected transition error:", err);
    return NextResponse.json(
      { error: "Failed to transition order due to an unexpected server error." },
      { status: 500 }
    );
  }
}
