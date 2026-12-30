import { describe, expect, it } from "vitest";
import { enrichOrders } from "@/lib/orders-domain";
import { selectTopPriorityOrders } from "@/lib/priority";
import type { OrderRecord } from "@/lib/types";

const TODAY = "2027-01-11";

function makeRecord(overrides: Partial<OrderRecord> & Pick<OrderRecord, "reference">): OrderRecord {
  const now = new Date("2027-01-11T09:00:00Z");
  return {
    id: 1,
    customerName: "Test User",
    email: "test@example.com",
    service: "POLICE_CERT",
    receivedOn: "2027-01-04",
    stage: "RECEIVED",
    stageSince: "2027-01-04",
    neededBy: null,
    heldFrom: null,
    holdReason: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Part 2 priority scorer", () => {
  it("excludes DELIVERED orders and caps output at 10 items", () => {
    const records: OrderRecord[] = [];
    for (let i = 1; i <= 14; i++) {
      records.push(
        makeRecord({
          id: i,
          reference: `PT-${2000 + i}`,
          email: `user${i}@example.com`,
          stage: i === 1 ? "DELIVERED" : "RECEIVED",
        })
      );
    }

    const enriched = enrichOrders(records, TODAY);
    const top10 = selectTopPriorityOrders(enriched);

    expect(top10).toHaveLength(10);
    expect(top10.every((item) => item.order.stage !== "DELIVERED")).toBe(true);
    expect(top10[0]!.rank).toBe(1);
    expect(top10[9]!.rank).toBe(10);
    expect(top10.every((item) => item.reason.length > 0)).toBe(true);
  });

  it("ranks overdue orders above comfortable on-track orders and explains why", () => {
    const records = [
      makeRecord({
        id: 1,
        reference: "PT-ONTRACK",
        receivedOn: "2027-01-08",
        stageSince: "2027-01-08",
        neededBy: "2027-01-29",
      }),
      makeRecord({
        id: 2,
        reference: "PT-LATE",
        service: "FINGERPRINT",
        receivedOn: "2027-01-04", // due Jan 7 (2 wd late)
        stage: "ISSUED",
        stageSince: "2027-01-06",
      }),
      makeRecord({
        id: 3,
        reference: "PT-HOLD-FRESH",
        receivedOn: "2027-01-04", // due Jan 18
        stage: "ON_HOLD",
        heldFrom: "RECEIVED",
        holdReason: "Awaiting scan",
        stageSince: "2027-01-08",
      }),
    ];

    const top = selectTopPriorityOrders(enrichOrders(records, TODAY));
    expect(top[0]!.order.reference).toBe("PT-LATE");
    expect(top[0]!.reason).toMatch(/Late by 2 working days/i);
    expect(top[0]!.reason).toMatch(/quick step to deliver/i);
    expect(top[top.length - 1]!.order.reference).toBe("PT-HOLD-FRESH");
  });

  it("surfaces undocumented ON_HOLD orders above fresh documented holds", () => {
    const records = [
      makeRecord({
        id: 1,
        reference: "PT-DOC-HOLD",
        receivedOn: "2027-01-04",
        stage: "ON_HOLD",
        heldFrom: "RECEIVED",
        holdReason: "Blurry ID",
        stageSince: "2027-01-07",
      }),
      makeRecord({
        id: 2,
        reference: "PT-MISSING-HOLD",
        receivedOn: "2027-01-04",
        stage: "ON_HOLD",
        heldFrom: "DOCS_CHECKED",
        holdReason: null,
        stageSince: "2027-01-07",
      }),
    ];

    const top = selectTopPriorityOrders(enrichOrders(records, TODAY));
    expect(top[0]!.order.reference).toBe("PT-MISSING-HOLD");
    expect(top[0]!.reason).toMatch(/missing reason/i);
  });
});
