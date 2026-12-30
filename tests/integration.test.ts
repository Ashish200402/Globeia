import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedOrders } from "../prisma/seed";
import {
  getOrderDetail,
  listOrdersData,
  lookupCustomerOrder,
  ServiceError,
  transitionOrder,
} from "@/lib/orders-service";

const TEST_SCHEMA = "test_integration";

function withSchema(baseUrl: string, schema: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set("schema", schema);
  return url.toString();
}

const BASE_DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
let prisma: PrismaClient;
let testDbUrl = "";

beforeAll(async () => {
  if (!BASE_DB_URL.startsWith("postgres")) {
    throw new Error(
      'PostgreSQL DATABASE_URL is required in .env (e.g. "postgresql://postgres:PASSWORD@localhost:5432/papertrail?schema=public").'
    );
  }

  testDbUrl = withSchema(BASE_DB_URL, TEST_SCHEMA);

  prisma = new PrismaClient({
    datasources: { db: { url: testDbUrl } },
  });

  // Start from a clean isolated schema so real public data is never touched.
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${TEST_SCHEMA}" CASCADE`);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${TEST_SCHEMA}"`);

  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: testDbUrl },
    stdio: "pipe",
  });
});

afterAll(async () => {
  if (prisma) {
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${TEST_SCHEMA}" CASCADE`);
    await prisma.$disconnect();
  }
});

describe("seeded DB & full lifecycle integration", () => {
  it("seeds all 12 orders idempotently", async () => {
    const first = await seedOrders(prisma);
    expect(first).toEqual({ created: 12, skipped: 0, total: 12 });

    const second = await seedOrders(prisma);
    expect(second).toEqual({ created: 0, skipped: 12, total: 12 });

    const count = await prisma.order.count();
    const historyCount = await prisma.orderHistory.count();
    expect(count).toBe(12);
    expect(historyCount).toBe(12);
  });

  it("matches exact computed due dates and SLA statuses for all 12 orders on 2027-01-11", async () => {
    const data = await listOrdersData({ db: prisma, today: "2027-01-11" });
    const byRef = new Map(data.orders.map((o) => [o.reference, o]));

    const expected: Record<string, { due: string; status: string }> = {
      "PT-1001": { due: "2027-01-07", status: "LATE" },
      "PT-1002": { due: "2027-01-11", status: "AT_RISK" },
      "PT-1003": { due: "2027-01-12", status: "AT_RISK" },
      "PT-1004": { due: "2027-01-18", status: "ON_TRACK" },
      "PT-1005": { due: "2026-12-30", status: "DELIVERED" },
      "PT-1006": { due: "2027-01-15", status: "ON_TRACK" },
      "PT-1007": { due: "2027-01-13", status: "AT_RISK" },
      "PT-1008": { due: "2027-01-13", status: "AT_RISK" },
      "PT-1009": { due: "2027-01-06", status: "LATE" },
      "PT-1010": { due: "2027-01-08", status: "LATE" },
      "PT-1011": { due: "2027-01-22", status: "ON_TRACK" },
      "PT-1012": { due: "2027-01-08", status: "LATE" },
    };

    for (const [ref, exp] of Object.entries(expected)) {
      const order = byRef.get(ref);
      expect(order, `Missing ${ref}`).toBeDefined();
      expect(order!.dueDate, `${ref} dueDate`).toBe(exp.due);
      expect(order!.slaStatus, `${ref} slaStatus`).toBe(exp.status);
    }

    expect(data.summary).toMatchObject({
      total: 12,
      open: 11,
      late: 4,
      atRisk: 4,
      onTrack: 3,
      delivered: 1,
      onHold: 2,
      possibleDuplicates: 2,
      missingHoldReason: 1,
    });

    // Edge cases
    expect(byRef.get("PT-1003")!.email).toBe("mei.tanaka@example.com");
    expect(byRef.get("PT-1006")!.slaDayOne).toBe("2027-01-04");
    expect(byRef.get("PT-1006")!.flags.isWeekendReceipt).toBe(true);
    expect(byRef.get("PT-1007")!.flags.isPossibleDuplicate).toBe(true);
    expect(byRef.get("PT-1007")!.flags.duplicateOfReferences).toEqual(["PT-1008"]);
    expect(byRef.get("PT-1008")!.flags.isPossibleDuplicate).toBe(true);
    expect(byRef.get("PT-1008")!.flags.duplicateOfReferences).toEqual(["PT-1007"]);
    expect(byRef.get("PT-1009")!.holdReason).toBeNull();
    expect(byRef.get("PT-1009")!.flags.isMissingHoldReason).toBe(true);
    expect(byRef.get("PT-1011")!.flags.isTightNeededBy).toBe(true);

    // Top 10 excludes PT-1005 (DELIVERED)
    expect(data.topPriority).toHaveLength(10);
    expect(data.topPriority.every((p) => p.order.reference !== "PT-1005")).toBe(true);
  });

  it("handles customer lookup with normalized email and prevents enumeration", async () => {
    const found = await lookupCustomerOrder(" pt-1003 ", "MEI.TANAKA@example.com  ", {
      db: prisma,
      today: "2027-01-11",
    });
    expect(found).not.toBeNull();
    expect(found!.reference).toBe("PT-1003");
    expect(JSON.stringify(found)).not.toContain("System Seed");

    const wrongEmail = await lookupCustomerOrder("PT-1003", "wrong@example.com", {
      db: prisma,
      today: "2027-01-11",
    });
    expect(wrongEmail).toBeNull();

    const unknownRef = await lookupCustomerOrder("PT-9999", "mei.tanaka@example.com", {
      db: prisma,
      today: "2027-01-11",
    });
    expect(unknownRef).toBeNull();
  });

  it("atomically updates Order + OrderHistory inside $transaction and rolls back invalid calls", async () => {
    const before = await getOrderDetail("PT-1011", { db: prisma, today: "2027-01-11" });
    expect(before!.stage).toBe("RECEIVED");
    expect(before!.history).toHaveLength(1);

    // Invalid skip -> 409 and ZERO new history rows
    await expect(
      transitionOrder(
        "PT-1011",
        { action: "ADVANCE", toStage: "SUBMITTED", actorName: "Tester" },
        { db: prisma, today: "2027-01-11" }
      )
    ).rejects.toMatchObject({ status: 409 });

    // Invalid hold without reason -> 400 and ZERO new history rows
    await expect(
      transitionOrder(
        "PT-1011",
        { action: "HOLD", holdReason: "   ", actorName: "Tester" },
        { db: prisma, today: "2027-01-11" }
      )
    ).rejects.toMatchObject({ status: 400 });

    const unchanged = await getOrderDetail("PT-1011", { db: prisma, today: "2027-01-11" });
    expect(unchanged!.stage).toBe("RECEIVED");
    expect(unchanged!.history).toHaveLength(1);

    // Valid ADVANCE -> DOCS_CHECKED
    const advanced = await transitionOrder(
      "PT-1011",
      { action: "ADVANCE", actorName: "Samira" },
      { db: prisma, today: "2027-01-11" }
    );
    expect(advanced.stage).toBe("DOCS_CHECKED");
    expect(advanced.history).toHaveLength(2);
    expect(advanced.history[0]).toMatchObject({
      action: "ADVANCE",
      fromStage: "RECEIVED",
      toStage: "DOCS_CHECKED",
      actorName: "Samira",
    });

    // Valid HOLD -> ON_HOLD (heldFrom = DOCS_CHECKED)
    const held = await transitionOrder(
      "PT-1011",
      { action: "HOLD", holdReason: "Need updated utility bill", actorName: "Samira" },
      { db: prisma, today: "2027-01-11" }
    );
    expect(held.stage).toBe("ON_HOLD");
    expect(held.heldFrom).toBe("DOCS_CHECKED");
    expect(held.holdReason).toBe("Need updated utility bill");
    expect(held.history).toHaveLength(3);

    // Valid RESUME -> back to DOCS_CHECKED, clears hold fields
    const resumed = await transitionOrder(
      "PT-1011",
      { action: "RESUME", actorName: "Ravi" },
      { db: prisma, today: "2027-01-11" }
    );
    expect(resumed.stage).toBe("DOCS_CHECKED");
    expect(resumed.heldFrom).toBeNull();
    expect(resumed.holdReason).toBeNull();
    expect(resumed.history).toHaveLength(4);

    // Attempt to hold DELIVERED PT-1005 -> 409, zero history created
    try {
      await transitionOrder(
        "PT-1005",
        { action: "HOLD", holdReason: "Late hold attempt", actorName: "Samira" },
        { db: prisma, today: "2027-01-11" }
      );
      expect.unreachable("Should have thrown ServiceError");
    } catch (err) {
      expect(err).toBeInstanceOf(ServiceError);
      expect((err as ServiceError).status).toBe(409);
    }

    const pt1005 = await getOrderDetail("PT-1005", { db: prisma, today: "2027-01-11" });
    expect(pt1005!.stage).toBe("DELIVERED");
    expect(pt1005!.history).toHaveLength(1);

    // PT-1009 (seeded ON_HOLD with holdReason: null) cannot skip on resume, but resumes cleanly to DOCS_CHECKED
    await expect(
      transitionOrder(
        "PT-1009",
        { action: "RESUME", toStage: "SUBMITTED", actorName: "Samira" },
        { db: prisma, today: "2027-01-11" }
      )
    ).rejects.toMatchObject({ status: 409 });

    const pt1009Resumed = await transitionOrder(
      "PT-1009",
      { action: "RESUME", actorName: "Samira" },
      { db: prisma, today: "2027-01-11" }
    );
    expect(pt1009Resumed.stage).toBe("DOCS_CHECKED");
    expect(pt1009Resumed.heldFrom).toBeNull();
    expect(pt1009Resumed.holdReason).toBeNull();
  });
});
