import { TOP_PRIORITY_LIMIT } from "@/lib/config";
import type {
  OrderView,
  PriorityBreakdown,
  PriorityOrderItem,
} from "@/lib/types";
import { formatMonthDay } from "@/lib/working-days";

const STALE_HOLD_DAYS_THRESHOLD = 5;
const STALE_STAGE_DAYS_THRESHOLD = 4;

export interface PriorityContribution {
  bucket: keyof Omit<PriorityBreakdown, "totalScore">;
  points: number;
  reasons: string[];
}

/**
 * Strategy interface for composable, independently testable scoring rules.
 * Adding a new factor (e.g., VIP customer tier) only requires implementing this interface.
 */
export interface PriorityRule {
  readonly name: string;
  evaluate(order: OrderView): PriorityContribution;
}

/** Scores SLA urgency based on working days past or remaining until dueDate. */
export class SlaUrgencyRule implements PriorityRule {
  public readonly name = "sla-urgency";

  public evaluate(order: OrderView): PriorityContribution {
    if (order.workingDaysUntilDue < 0) {
      const daysLate = Math.abs(order.workingDaysUntilDue);
      return {
        bucket: "slaScore",
        points: 60 + Math.min(daysLate, 10) * 10,
        reasons: [`Late by ${daysLate} working ${daysLate === 1 ? "day" : "days"}`],
      };
    }
    if (order.workingDaysUntilDue === 0) {
      return { bucket: "slaScore", points: 55, reasons: ["SLA due today"] };
    }
    if (order.workingDaysUntilDue === 1) {
      return {
        bucket: "slaScore",
        points: 42,
        reasons: ["SLA due in 1 working day"],
      };
    }
    if (order.workingDaysUntilDue === 2) {
      return {
        bucket: "slaScore",
        points: 30,
        reasons: ["SLA due in 2 working days"],
      };
    }
    if (order.workingDaysUntilDue <= 5) {
      return { bucket: "slaScore", points: 16, reasons: [] };
    }
    return { bucket: "slaScore", points: 6, reasons: [] };
  }
}

/** Scores customer-stated neededBy urgency, with a bonus when tighter than SLA. */
export class NeededByUrgencyRule implements PriorityRule {
  public readonly name = "needed-by-urgency";

  public evaluate(order: OrderView): PriorityContribution {
    if (order.neededBy === null || order.workingDaysUntilNeededBy === null) {
      return { bucket: "neededByScore", points: 0, reasons: [] };
    }

    let points = 0;
    const reasons: string[] = [];
    const daysLeft = order.workingDaysUntilNeededBy;

    if (daysLeft < 0) {
      points = 35 + Math.min(Math.abs(daysLeft), 5) * 5;
      reasons.push(`past needed-by ${formatMonthDay(order.neededBy)}`);
    } else if (daysLeft <= 1) {
      points = 28;
      reasons.push(`needed by ${formatMonthDay(order.neededBy)}`);
    } else if (daysLeft <= 3) {
      points = 18;
      reasons.push(`needed by ${formatMonthDay(order.neededBy)}`);
    } else if (daysLeft <= 5) {
      points = 8;
    }

    if (order.flags.isTightNeededBy) {
      points += 12;
      reasons.push(
        reasons.length === 0
          ? `needed by ${formatMonthDay(order.neededBy)} (before SLA due)`
          : "tighter than SLA"
      );
    }

    return { bucket: "neededByScore", points, reasons };
  }
}

/** Scores how long an order has remained in its current stage (stale/stuck detector). */
export class StaleStageRule implements PriorityRule {
  public readonly name = "stale-stage";

  public evaluate(order: OrderView): PriorityContribution {
    const daysInStage = order.workingDaysInStage;
    let points = Math.min(daysInStage, 10) * 2;
    const reasons: string[] = [];

    if (order.stage !== "ON_HOLD" && daysInStage >= STALE_STAGE_DAYS_THRESHOLD) {
      points += 8;
      reasons.push(`in ${order.stageLabel} for ${daysInStage} working days`);
    }

    return { bucket: "staleScore", points, reasons };
  }
}

/**
 * Adjusts priority by actionability:
 * - Quick wins (ISSUED) and undocumented holds are boosted.
 * - Stale holds (5+ working days) surface so they do not rot.
 * - Fresh documented holds step aside slightly so actionable orders move first.
 */
export class ActionabilityRule implements PriorityRule {
  public readonly name = "actionability";

  public evaluate(order: OrderView): PriorityContribution {
    if (order.stage === "ON_HOLD") {
      if (order.flags.isMissingHoldReason) {
        return {
          bucket: "actionabilityAdjustment",
          points: 10,
          reasons: ["on hold with missing reason"],
        };
      }
      if (order.workingDaysInStage >= STALE_HOLD_DAYS_THRESHOLD) {
        return {
          bucket: "actionabilityAdjustment",
          points: 5,
          reasons: [`stale hold (${order.workingDaysInStage} working days)`],
        };
      }
      return {
        bucket: "actionabilityAdjustment",
        points: -18,
        reasons: ["waiting on customer hold"],
      };
    }

    if (order.stage === "ISSUED") {
      return {
        bucket: "actionabilityAdjustment",
        points: 10,
        reasons: ["issued — quick step to deliver"],
      };
    }

    if (order.stage === "RECEIVED" || order.stage === "DOCS_CHECKED") {
      return { bucket: "actionabilityAdjustment", points: 4, reasons: [] };
    }

    return { bucket: "actionabilityAdjustment", points: 0, reasons: [] };
  }
}

/** Surfaces a duplicate warning in the "Why picked" text without hiding either order. */
export class DuplicateNoticeRule implements PriorityRule {
  public readonly name = "duplicate-notice";

  public evaluate(order: OrderView): PriorityContribution {
    if (!order.flags.isPossibleDuplicate) {
      return { bucket: "actionabilityAdjustment", points: 0, reasons: [] };
    }
    return {
      bucket: "actionabilityAdjustment",
      points: 0,
      reasons: [
        `possible duplicate (${order.flags.duplicateOfReferences.join(", ")})`,
      ],
    };
  }
}

export const DEFAULT_PRIORITY_RULES: readonly PriorityRule[] = [
  new SlaUrgencyRule(),
  new NeededByUrgencyRule(),
  new StaleStageRule(),
  new ActionabilityRule(),
  new DuplicateNoticeRule(),
];

/**
 * Deterministic priority engine composing an ordered list of PriorityRule strategies.
 */
export class PriorityScorer {
  private readonly rules: readonly PriorityRule[];

  constructor(rules: readonly PriorityRule[] = DEFAULT_PRIORITY_RULES) {
    this.rules = rules;
  }

  public score(order: OrderView): {
    breakdown: PriorityBreakdown;
    reason: string;
  } {
    const breakdown: PriorityBreakdown = {
      slaScore: 0,
      neededByScore: 0,
      staleScore: 0,
      actionabilityAdjustment: 0,
      totalScore: 0,
    };
    const reasons: string[] = [];

    for (const rule of this.rules) {
      const contribution = rule.evaluate(order);
      breakdown[contribution.bucket] += contribution.points;
      reasons.push(...contribution.reasons);
    }

    breakdown.totalScore =
      breakdown.slaScore +
      breakdown.neededByScore +
      breakdown.staleScore +
      breakdown.actionabilityAdjustment;

    if (reasons.length === 0) {
      reasons.push(
        `on track (due ${formatMonthDay(order.dueDate)}, ${order.workingDaysUntilDue} working days left)`
      );
    }

    const joined = reasons.join("; ");
    const reason = joined.charAt(0).toUpperCase() + joined.slice(1);

    return { breakdown, reason };
  }

  /** Selects and deterministically ranks up to `limit` open (non-DELIVERED) orders. */
  public rankTop(
    orders: OrderView[],
    limit: number = TOP_PRIORITY_LIMIT
  ): PriorityOrderItem[] {
    const openOrders = orders.filter((order) => order.stage !== "DELIVERED");
    const scored = openOrders.map((order) => ({
      order,
      ...this.score(order),
    }));

    scored.sort((a, b) => {
      if (b.breakdown.totalScore !== a.breakdown.totalScore) {
        return b.breakdown.totalScore - a.breakdown.totalScore;
      }
      if (a.order.dueDate !== b.order.dueDate) {
        return a.order.dueDate.localeCompare(b.order.dueDate);
      }
      const aNeeded = a.order.neededBy ?? "9999-12-31";
      const bNeeded = b.order.neededBy ?? "9999-12-31";
      if (aNeeded !== bNeeded) {
        return aNeeded.localeCompare(bNeeded);
      }
      return a.order.reference.localeCompare(b.order.reference);
    });

    return scored.slice(0, limit).map((item, idx) => ({
      rank: idx + 1,
      order: item.order,
      score: item.breakdown.totalScore,
      breakdown: item.breakdown,
      reason: item.reason,
    }));
  }
}

export const defaultPriorityScorer = new PriorityScorer();

export function scoreOrderPriority(order: OrderView): {
  breakdown: PriorityBreakdown;
  reason: string;
} {
  return defaultPriorityScorer.score(order);
}

export function selectTopPriorityOrders(
  orders: OrderView[],
  limit: number = TOP_PRIORITY_LIMIT
): PriorityOrderItem[] {
  return defaultPriorityScorer.rankTop(orders, limit);
}
