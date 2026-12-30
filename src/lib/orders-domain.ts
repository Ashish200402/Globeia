import { getToday } from "@/lib/config";
import { getNextStage } from "@/lib/transitions";
import {
  SERVICE_LABELS,
  SLA_TARGET_WORKING_DAYS,
  STAGE_LABELS,
  isOrderStage,
  isServiceType,
  type OrderRecord,
  type OrderSummaryCounts,
  type OrderView,
  type RiskFilter,
} from "@/lib/types";
import {
  calculateDueDate,
  calculateSlaStatus,
  getSlaDayOne,
  isWorkingDay,
  workingDaysBetween,
} from "@/lib/working-days";

/** Normalizes email addresses consistently for seeding, storage, and lookup. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Normalizes order references consistently for storage and lookup. */
export function normalizeReference(reference: string): string {
  return reference.trim().toUpperCase();
}

/**
 * Duplicate fingerprint key used to flag possible accidental double submissions
 * (e.g., PT-1007 & PT-1008 for Priya Nair) without deleting either order.
 */
function buildDuplicateKey(order: Pick<
  OrderRecord,
  "customerName" | "email" | "service" | "receivedOn" | "neededBy"
>): string {
  return [
    order.customerName.trim().toLowerCase(),
    normalizeEmail(order.email),
    order.service,
    order.receivedOn,
    order.neededBy ?? "",
  ].join("|");
}

/** Maps each duplicate order reference to the list of matching sibling references. */
export function detectDuplicateGroups(orders: OrderRecord[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const order of orders) {
    const key = buildDuplicateKey(order);
    const list = groups.get(key) ?? [];
    list.push(order.reference);
    groups.set(key, list);
  }

  const duplicatesByRef = new Map<string, string[]>();
  for (const refs of groups.values()) {
    if (refs.length > 1) {
      const sorted = [...refs].sort();
      for (const ref of sorted) {
        duplicatesByRef.set(
          ref,
          sorted.filter((other) => other !== ref)
        );
      }
    }
  }
  return duplicatesByRef;
}

/** Enriches raw DB order records with computed SLA fields, stage metrics, and edge-case flags. */
export function enrichOrders(
  orders: OrderRecord[],
  today: string = getToday()
): OrderView[] {
  const duplicatesByRef = detectDuplicateGroups(orders);

  return orders.map((order) => {
    if (!isServiceType(order.service)) {
      throw new Error(`Invalid service "${order.service}" on order ${order.reference}`);
    }
    if (!isOrderStage(order.stage)) {
      throw new Error(`Invalid stage "${order.stage}" on order ${order.reference}`);
    }

    const heldFrom =
      order.heldFrom !== null && isOrderStage(order.heldFrom)
        ? order.heldFrom
        : null;
    const dueDate = calculateDueDate(order.receivedOn, order.service);
    const slaStatus = calculateSlaStatus(dueDate, order.stage, today);
    const duplicateOfReferences = duplicatesByRef.get(order.reference) ?? [];

    return {
      id: order.id,
      reference: order.reference,
      customerName: order.customerName,
      email: order.email,
      service: order.service,
      serviceLabel: SERVICE_LABELS[order.service],
      slaTargetDays: SLA_TARGET_WORKING_DAYS[order.service],
      receivedOn: order.receivedOn,
      slaDayOne: getSlaDayOne(order.receivedOn),
      dueDate,
      workingDaysUntilDue: workingDaysBetween(today, dueDate),
      workingDaysInStage: Math.max(0, workingDaysBetween(order.stageSince, today)),
      stage: order.stage,
      stageLabel: STAGE_LABELS[order.stage],
      stageSince: order.stageSince,
      neededBy: order.neededBy,
      workingDaysUntilNeededBy: order.neededBy
        ? workingDaysBetween(today, order.neededBy)
        : null,
      heldFrom,
      holdReason: order.holdReason,
      slaStatus,
      nextStage: getNextStage(order.stage),
      flags: {
        isPossibleDuplicate: duplicateOfReferences.length > 0,
        duplicateOfReferences,
        isMissingHoldReason:
          order.stage === "ON_HOLD" && (!order.holdReason || !order.holdReason.trim()),
        isTightNeededBy:
          order.neededBy !== null &&
          order.stage !== "DELIVERED" &&
          order.neededBy < dueDate,
        isWeekendReceipt: !isWorkingDay(order.receivedOn),
      },
      updatedAt: order.updatedAt.toISOString(),
    };
  });
}

/** Filters enriched orders by stage and SLA risk filter. */
export function filterOrders(
  orders: OrderView[],
  stageFilter: string = "ALL",
  riskFilter: RiskFilter = "ALL"
): OrderView[] {
  return orders.filter((order) => {
    if (stageFilter !== "ALL" && order.stage !== stageFilter) {
      return false;
    }
    if (riskFilter === "LATE" && order.slaStatus !== "LATE") {
      return false;
    }
    if (riskFilter === "AT_RISK" && order.slaStatus !== "AT_RISK") {
      return false;
    }
    if (
      riskFilter === "LATE_OR_AT_RISK" &&
      order.slaStatus !== "LATE" &&
      order.slaStatus !== "AT_RISK"
    ) {
      return false;
    }
    return true;
  });
}

/** Computes top-level summary metrics from the full list of enriched orders. */
export function summarizeOrders(orders: OrderView[]): OrderSummaryCounts {
  return {
    total: orders.length,
    open: orders.filter((o) => o.stage !== "DELIVERED").length,
    late: orders.filter((o) => o.slaStatus === "LATE").length,
    atRisk: orders.filter((o) => o.slaStatus === "AT_RISK").length,
    onTrack: orders.filter((o) => o.slaStatus === "ON_TRACK").length,
    delivered: orders.filter((o) => o.slaStatus === "DELIVERED").length,
    onHold: orders.filter((o) => o.stage === "ON_HOLD").length,
    possibleDuplicates: orders.filter((o) => o.flags.isPossibleDuplicate).length,
    missingHoldReason: orders.filter((o) => o.flags.isMissingHoldReason).length,
  };
}
