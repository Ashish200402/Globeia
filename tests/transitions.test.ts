import { describe, expect, it } from "vitest";
import { validateTransition } from "@/lib/transitions";
import type { OrderStage } from "@/lib/types";

describe("transition state machine rules", () => {
  it("walks cleanly step-by-step from RECEIVED to DELIVERED", () => {
    const path: OrderStage[] = [
      "RECEIVED",
      "DOCS_CHECKED",
      "SUBMITTED",
      "ISSUED",
      "DELIVERED",
    ];

    for (let i = 0; i < path.length - 1; i++) {
      const from = path[i]!;
      const expectedTo = path[i + 1]!;
      const res = validateTransition(
        { stage: from, heldFrom: null },
        { action: "ADVANCE", actorName: "  Samira  " }
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.plan.fromStage).toBe(from);
        expect(res.plan.toStage).toBe(expectedTo);
        expect(res.plan.actorName).toBe("Samira");
        expect(res.plan.heldFrom).toBeNull();
        expect(res.plan.holdReason).toBeNull();
      }
    }
  });

  it("rejects skipping stages (e.g., RECEIVED -> SUBMITTED)", () => {
    const res = validateTransition(
      { stage: "RECEIVED", heldFrom: null },
      { action: "ADVANCE", toStage: "SUBMITTED", actorName: "Alex" }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(409);
      expect(res.error).toMatch(/one step at a time/i);
    }
  });

  it("rejects moving backward (e.g., SUBMITTED -> DOCS_CHECKED)", () => {
    const res = validateTransition(
      { stage: "SUBMITTED", heldFrom: null },
      { action: "ADVANCE", toStage: "DOCS_CHECKED", actorName: "Alex" }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(409);
      expect(res.error).toMatch(/backward/i);
    }
  });

  it("rejects advancing or holding a DELIVERED order", () => {
    const advanceRes = validateTransition(
      { stage: "DELIVERED", heldFrom: null },
      { action: "ADVANCE", actorName: "Alex" }
    );
    expect(advanceRes.ok).toBe(false);
    if (!advanceRes.ok) expect(advanceRes.status).toBe(409);

    const holdRes = validateTransition(
      { stage: "DELIVERED", heldFrom: null },
      { action: "HOLD", holdReason: "Trying to hold", actorName: "Alex" }
    );
    expect(holdRes.ok).toBe(false);
    if (!holdRes.ok) expect(holdRes.status).toBe(409);
  });

  it("requires non-empty trimmed holdReason when placing an order ON_HOLD", () => {
    for (const badReason of [undefined, null, "", "   \t\n  "]) {
      const res = validateTransition(
        { stage: "RECEIVED", heldFrom: null },
        { action: "HOLD", holdReason: badReason, actorName: "Alex" }
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.status).toBe(400);
        expect(res.error).toMatch(/holdReason/i);
      }
    }
  });

  it("stores heldFrom and trimmed holdReason when placing a valid order ON_HOLD", () => {
    const res = validateTransition(
      { stage: "DOCS_CHECKED", heldFrom: null },
      {
        action: "HOLD",
        holdReason: "  Need clearer passport scan  ",
        actorName: "Dana",
      }
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.plan.toStage).toBe("ON_HOLD");
      expect(res.plan.heldFrom).toBe("DOCS_CHECKED");
      expect(res.plan.holdReason).toBe("Need clearer passport scan");
    }
  });

  it("rejects holding an order that is already ON_HOLD", () => {
    const res = validateTransition(
      { stage: "ON_HOLD", heldFrom: "RECEIVED" },
      { action: "HOLD", holdReason: "Another reason", actorName: "Alex" }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(409);
  });

  it("rejects advancing while ON_HOLD", () => {
    const res = validateTransition(
      { stage: "ON_HOLD", heldFrom: "RECEIVED" },
      { action: "ADVANCE", actorName: "Alex" }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(409);
  });

  it("returns strictly to heldFrom when resuming and clears hold fields", () => {
    const badTarget = validateTransition(
      { stage: "ON_HOLD", heldFrom: "DOCS_CHECKED" },
      { action: "RESUME", toStage: "SUBMITTED", actorName: "Dana" }
    );
    expect(badTarget.ok).toBe(false);
    if (!badTarget.ok) expect(badTarget.status).toBe(409);

    const okRes = validateTransition(
      { stage: "ON_HOLD", heldFrom: "DOCS_CHECKED" },
      { action: "RESUME", actorName: "Dana" }
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.plan.fromStage).toBe("ON_HOLD");
      expect(okRes.plan.toStage).toBe("DOCS_CHECKED");
      expect(okRes.plan.heldFrom).toBeNull();
      expect(okRes.plan.holdReason).toBeNull();
    }
  });

  it("rejects RESUME when order is not ON_HOLD", () => {
    const res = validateTransition(
      { stage: "RECEIVED", heldFrom: null },
      { action: "RESUME", actorName: "Dana" }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(409);
  });

  it("requires non-empty actorName for every mutation", () => {
    for (const badActor of ["", "   "]) {
      const res = validateTransition(
        { stage: "RECEIVED", heldFrom: null },
        { action: "ADVANCE", actorName: badActor }
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.status).toBe(400);
        expect(res.error).toMatch(/actorName/i);
      }
    }
  });

  it("rejects stale expectedFromStage with 409", () => {
    const res = validateTransition(
      { stage: "SUBMITTED", heldFrom: null },
      {
        action: "ADVANCE",
        actorName: "Alex",
        expectedFromStage: "DOCS_CHECKED",
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(409);
  });
});
