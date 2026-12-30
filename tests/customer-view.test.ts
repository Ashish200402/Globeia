import { describe, expect, it } from "vitest";
import { toCustomerOrderView } from "@/lib/customer-view";
import { enrichOrders, normalizeEmail } from "@/lib/orders-domain";
import type { OrderRecord } from "@/lib/types";

const TODAY = "2027-01-11";

describe("email normalization", () => {
  it("trims whitespace and lowercases emails (PT-1003 case)", () => {
    expect(normalizeEmail("Mei.Tanaka@Example.com ")).toBe("mei.tanaka@example.com");
    expect(normalizeEmail("  USER@DOMAIN.ORG\t")).toBe("user@domain.org");
  });
});

describe("customer view sanitizer", () => {
  it("never leaks internal enums, actor names, history, duplicate flags, or raw hold reasons", () => {
    const now = new Date("2027-01-11T09:00:00Z");
    const orders: OrderRecord[] = [
      {
        id: 1,
        reference: "PT-1004",
        customerName: "Lucas Pereira",
        email: "lucas.pereira@example.com",
        service: "POLICE_CERT",
        receivedOn: "2027-01-04",
        stage: "ON_HOLD",
        stageSince: "2027-01-06",
        neededBy: null,
        heldFrom: "DOCS_CHECKED",
        holdReason: "INTERNAL NOTE: Passport scan unreadable - suspect edit",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 2,
        reference: "PT-1004-DUP",
        customerName: "Lucas Pereira",
        email: "lucas.pereira@example.com",
        service: "POLICE_CERT",
        receivedOn: "2027-01-04",
        stage: "ON_HOLD",
        stageSince: "2027-01-06",
        neededBy: null,
        heldFrom: "DOCS_CHECKED",
        holdReason: "INTERNAL NOTE: Passport scan unreadable - suspect edit",
        createdAt: now,
        updatedAt: now,
      },
    ];

    const [enriched] = enrichOrders(orders, TODAY);
    const customerView = toCustomerOrderView(enriched!);
    const serialized = JSON.stringify(customerView);

    expect(serialized).not.toContain("Passport scan unreadable");
    expect(serialized).not.toContain("suspect edit");
    expect(serialized).not.toContain("DOCS_CHECKED");
    expect(serialized).not.toContain("ON_HOLD");
    expect(serialized).not.toContain("POLICE_CERT");
    expect(serialized).not.toContain("PT-1004-DUP");
    expect(serialized).not.toContain("actorName");
    expect(serialized).not.toContain("history");
    expect(serialized).not.toContain("duplicate");
    expect(serialized).not.toContain("heldFrom");
    expect(customerView.statusHeadline).toMatch(/action needed/i);
    expect(customerView.statusDescription).toMatch(/emailed you/i);
  });

  it("uses plain-English copy for linear stages", () => {
    const now = new Date("2027-01-11T09:00:00Z");
    const [enriched] = enrichOrders(
      [
        {
          id: 1,
          reference: "PT-1002",
          customerName: "Daniel Okoro",
          email: "daniel.okoro@example.com",
          service: "APOSTILLE",
          receivedOn: "2026-12-31",
          stage: "DOCS_CHECKED",
          stageSince: "2027-01-04",
          neededBy: "2027-01-13",
          heldFrom: null,
          holdReason: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
      TODAY
    );

    const view = toCustomerOrderView(enriched!);
    expect(view.statusHeadline).toMatch(/verified/i);
    expect(JSON.stringify(view)).not.toContain("DOCS_CHECKED");
    expect(view.estimatedDueDate).toBe("Jan 11, 2027");
  });
});
