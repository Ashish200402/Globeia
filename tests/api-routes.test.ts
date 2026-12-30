import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as ordersGet } from "@/app/api/orders/route";
import { GET as orderDetailGet } from "@/app/api/orders/[reference]/route";
import { POST as transitionPost } from "@/app/api/orders/[reference]/transition/route";
import { POST as statusPost } from "@/app/api/status/route";
import { prisma } from "@/lib/db";
import { resetMemoryRateLimitForTests } from "@/lib/redis";

beforeEach(() => {
  resetMemoryRateLimitForTests();
});

describe("HTTP API route handlers", () => {
  it("GET /api/health returns PostgreSQL status and Redis status", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      databaseEngine: string;
      database: string;
      redis: string;
    };
    expect(body.status).toBe("ok");
    expect(body.databaseEngine).toBe("postgresql");
    expect(body.database).toBe("connected");
    expect(["connected", "disabled", "unavailable"]).toContain(body.redis);
  });

  it("GET /api/orders supports stage and risk filters and rejects invalid filters with 400", async () => {
    const allRes = await ordersGet(new NextRequest("http://localhost:3000/api/orders"));
    expect(allRes.status).toBe(200);
    expect(["HIT", "MISS", "BYPASS"]).toContain(allRes.headers.get("X-Cache"));
    const allBody = (await allRes.json()) as {
      orders: Array<{ reference: string }>;
      summary: { total: number; late: number; atRisk: number; onHold: number };
      topPriority: Array<{ rank: number }>;
    };
    expect(allBody.summary.total).toBe(12);
    expect(allBody.topPriority).toHaveLength(10);

    const holdRes = await ordersGet(
      new NextRequest("http://localhost:3000/api/orders?stage=ON_HOLD")
    );
    expect(holdRes.status).toBe(200);
    const holdBody = (await holdRes.json()) as {
      orders: Array<{ reference: string }>;
    };
    expect(holdBody.orders.map((o) => o.reference).sort()).toEqual([
      "PT-1004",
      "PT-1009",
    ]);

    const riskRes = await ordersGet(
      new NextRequest("http://localhost:3000/api/orders?risk=LATE_OR_AT_RISK")
    );
    expect(riskRes.status).toBe(200);
    const riskBody = (await riskRes.json()) as {
      orders: Array<{ reference: string }>;
    };
    expect(riskBody.orders).toHaveLength(
      allBody.summary.late + allBody.summary.atRisk
    );

    const badStage = await ordersGet(
      new NextRequest("http://localhost:3000/api/orders?stage=BOGUS")
    );
    expect(badStage.status).toBe(400);

    const badRisk = await ordersGet(
      new NextRequest("http://localhost:3000/api/orders?risk=BOGUS")
    );
    expect(badRisk.status).toBe(400);
  });

  it("GET /api/orders/[reference] returns order detail or 404", async () => {
    const okRes = await orderDetailGet(
      new Request("http://localhost:3000/api/orders/PT-1006"),
      { params: Promise.resolve({ reference: "pt-1006" }) }
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      order: { reference: string; slaDayOne: string; dueDate: string };
    };
    expect(okBody.order.reference).toBe("PT-1006");
    expect(okBody.order.slaDayOne).toBe("2027-01-04");
    expect(okBody.order.dueDate).toBe("2027-01-15");

    const missingRes = await orderDetailGet(
      new Request("http://localhost:3000/api/orders/PT-9999"),
      { params: Promise.resolve({ reference: "PT-9999" }) }
    );
    expect(missingRes.status).toBe(404);
  });

  it("POST /api/orders/[reference]/transition rejects illegal calls with 400/409 and leaves DB unchanged", async () => {
    const beforePt1005 = await prisma.order.findUniqueOrThrow({
      where: { reference: "PT-1005" },
      include: { history: true },
    });

    // Invalid JSON -> 400
    const badJsonRes = await transitionPost(
      new NextRequest("http://localhost:3000/api/orders/PT-1001/transition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad json",
      }),
      { params: Promise.resolve({ reference: "PT-1001" }) }
    );
    expect(badJsonRes.status).toBe(400);

    // Missing holdReason -> 400
    const blankReasonRes = await transitionPost(
      new NextRequest("http://localhost:3000/api/orders/PT-1001/transition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "HOLD",
          actorName: "API Tester",
          holdReason: "   ",
        }),
      }),
      { params: Promise.resolve({ reference: "PT-1001" }) }
    );
    expect(blankReasonRes.status).toBe(400);

    // Hold DELIVERED order -> 409
    const holdDeliveredRes = await transitionPost(
      new NextRequest("http://localhost:3000/api/orders/PT-1005/transition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "HOLD",
          actorName: "API Tester",
          holdReason: "Should fail",
        }),
      }),
      { params: Promise.resolve({ reference: "PT-1005" }) }
    );
    expect(holdDeliveredRes.status).toBe(409);

    // Skip stage -> 409
    const skipRes = await transitionPost(
      new NextRequest("http://localhost:3000/api/orders/PT-1001/transition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ADVANCE",
          toStage: "DELIVERED",
          actorName: "API Tester",
        }),
      }),
      { params: Promise.resolve({ reference: "PT-1001" }) }
    );
    expect(skipRes.status).toBe(409);

    const afterPt1005 = await prisma.order.findUniqueOrThrow({
      where: { reference: "PT-1005" },
      include: { history: true },
    });
    expect(afterPt1005.stage).toBe(beforePt1005.stage);
    expect(afterPt1005.history.length).toBe(beforePt1005.history.length);

    // Non-existent order -> 404
    const notFoundRes = await transitionPost(
      new NextRequest("http://localhost:3000/api/orders/PT-9999/transition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ADVANCE",
          actorName: "API Tester",
        }),
      }),
      { params: Promise.resolve({ reference: "PT-9999" }) }
    );
    expect(notFoundRes.status).toBe(404);
  });

  it("POST /api/status supports normalized email lookup, hides internal data, and returns generic 404", async () => {
    const okRes = await statusPost(
      new NextRequest("http://localhost:3000/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reference: " pt-1003 ",
          email: "Mei.Tanaka@Example.com ",
        }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("X-RateLimit-Limit")).toBe("20");
    const okJson = await okRes.text();
    expect(okJson).toContain("PT-1003");
    expect(okJson).not.toContain("System Seed");
    expect(okJson).not.toContain("actorName");
    expect(okJson).not.toContain("RECEIVED");

    const mismatchRes = await statusPost(
      new NextRequest("http://localhost:3000/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reference: "PT-1003",
          email: "wrong@example.com",
        }),
      })
    );
    expect(mismatchRes.status).toBe(404);
    const mismatchBody = (await mismatchRes.json()) as { error: string };
    expect(mismatchBody.error).toMatch(/order not found/i);

    const missingFieldsRes = await statusPost(
      new NextRequest("http://localhost:3000/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: "PT-1003" }),
      })
    );
    expect(missingFieldsRes.status).toBe(400);
  });
});
