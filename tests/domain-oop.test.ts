import { describe, expect, it } from "vitest";
import {
  ConflictError,
  NotFoundError,
  ServiceError,
  ValidationError,
} from "@/lib/errors";
import { enrichOrders } from "@/lib/orders-domain";
import {
  DEFAULT_PRIORITY_RULES,
  PriorityScorer,
  type PriorityRule,
} from "@/lib/priority";
import { OrderStateMachine } from "@/lib/transitions";
import type { OrderRecord } from "@/lib/types";

const TODAY = "2027-01-11";

function makeOrder(
  reference: string,
  overrides: Partial<OrderRecord> = {}
): OrderRecord {
  const now = new Date("2027-01-11T09:00:00Z");
  return {
    id: 1,
    reference,
    customerName: "Sample Customer",
    email: `${reference.toLowerCase()}@example.com`,
    service: "POLICE_CERT",
    receivedOn: "2027-01-08",
    stage: "RECEIVED",
    stageSince: "2027-01-08",
    neededBy: null,
    heldFrom: null,
    holdReason: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("OOP design contracts", () => {
  it("models typed HTTP domain errors extending ServiceError", () => {
    const v = new ValidationError("Bad input");
    const n = new NotFoundError("Missing");
    const c = new ConflictError("Illegal move");

    expect(v).toBeInstanceOf(ServiceError);
    expect(v.status).toBe(400);
    expect(v.name).toBe("ValidationError");

    expect(n).toBeInstanceOf(ServiceError);
    expect(n.status).toBe(404);
    expect(n.name).toBe("NotFoundError");

    expect(c).toBeInstanceOf(ServiceError);
    expect(c.status).toBe(409);
    expect(c.name).toBe("ConflictError");
  });

  it("supports composing custom PriorityRule strategies into PriorityScorer", () => {
    const vipBoostRule: PriorityRule = {
      name: "vip-boost",
      evaluate(order) {
        return order.reference === "PT-VIP"
          ? {
              bucket: "actionabilityAdjustment",
              points: 200,
              reasons: ["VIP escalation"],
            }
          : { bucket: "actionabilityAdjustment", points: 0, reasons: [] };
      },
    };

    const customScorer = new PriorityScorer([
      ...DEFAULT_PRIORITY_RULES,
      vipBoostRule,
    ]);

    const views = enrichOrders(
      [
        makeOrder("PT-NORMAL", { receivedOn: "2026-12-23", id: 1 }), // late
        makeOrder("PT-VIP", { receivedOn: "2027-01-08", id: 2 }), // on track but VIP
      ],
      TODAY
    );

    const ranked = customScorer.rankTop(views);
    expect(ranked[0]!.order.reference).toBe("PT-VIP");
    expect(ranked[0]!.reason).toMatch(/VIP escalation/i);
  });

  it("exposes OrderStateMachine as an independent reusable object", () => {
    const sm = new OrderStateMachine();
    expect(sm.getNextStage("RECEIVED")).toBe("DOCS_CHECKED");
    expect(sm.getNextStage("DELIVERED")).toBeNull();
    expect(sm.getNextStage("ON_HOLD")).toBeNull();

    const result = sm.validate(
      { stage: "ISSUED", heldFrom: null },
      { action: "ADVANCE", actorName: "Reviewer" }
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.toStage).toBe("DELIVERED");
    }
  });
});
