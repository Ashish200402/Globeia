import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { lookupCustomerOrder } from "@/lib/orders-service";
import { checkRateLimit, STATUS_RATE_LIMIT } from "@/lib/redis";

export const dynamic = "force-dynamic";

const statusQuerySchema = z.object({
  reference: z.string().min(1, "Reference number is required."),
  email: z.string().min(1, "Email address is required."),
});

function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(
    `papertrail:rl:status:${ip}`,
    STATUS_RATE_LIMIT.limit,
    STATUS_RATE_LIMIT.windowSeconds
  );

  const rateHeaders = {
    "X-RateLimit-Limit": String(rateLimit.limit),
    "X-RateLimit-Remaining": String(rateLimit.remaining),
    "X-RateLimit-Store": rateLimit.store,
  };

  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many status lookup attempts. Please wait a moment and try again." },
      {
        status: 429,
        headers: {
          ...rateHeaders,
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400, headers: rateHeaders }
    );
  }

  const parsed = statusQuerySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please enter both your order reference and email address." },
      { status: 400, headers: rateHeaders }
    );
  }

  const order = await lookupCustomerOrder(
    parsed.data.reference,
    parsed.data.email
  );

  if (!order) {
    // Deliberately generic response to prevent order enumeration.
    return NextResponse.json(
      {
        error:
          "Order not found. Please check your reference number and email address and try again.",
      },
      { status: 404, headers: rateHeaders }
    );
  }

  return NextResponse.json({ order }, { headers: rateHeaders });
}
