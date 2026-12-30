import { NextResponse } from "next/server";
import { getOrderDetail } from "@/lib/orders-service";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ reference: string }> }
) {
  const { reference } = await context.params;
  const order = await getOrderDetail(reference);

  if (!order) {
    return NextResponse.json(
      { error: `Order "${reference.trim().toUpperCase()}" not found.` },
      { status: 404 }
    );
  }

  return NextResponse.json({ order });
}
