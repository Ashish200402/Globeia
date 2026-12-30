import {
  LINEAR_STAGES,
  type LinearStage,
  type OrderStage,
  type TransitionAction,
  isLinearStage,
  isOrderStage,
} from "@/lib/types";

export interface TransitionSubject {
  stage: OrderStage;
  heldFrom: OrderStage | null;
}

export interface TransitionInput {
  action: TransitionAction;
  actorName: string;
  holdReason?: string | null;
  /** Optional explicit target stage; if provided, must match the allowed next stage. */
  toStage?: OrderStage | null;
  /** Optional optimistic concurrency guard matching the caller's expected current stage. */
  expectedFromStage?: OrderStage | null;
}

export interface TransitionPlan {
  action: TransitionAction;
  fromStage: OrderStage;
  toStage: OrderStage;
  heldFrom: OrderStage | null;
  holdReason: string | null;
  historyReason: string | null;
  actorName: string;
}

export type TransitionValidationResult =
  | { ok: true; plan: TransitionPlan }
  | { ok: false; status: 400 | 409; error: string };

const MAX_ACTOR_NAME_LENGTH = 100;
const MAX_HOLD_REASON_LENGTH = 500;

/**
 * Encapsulates PaperTrail's order lifecycle rules in a single, side-effect-free state machine:
 * - Sequential stages: RECEIVED -> DOCS_CHECKED -> SUBMITTED -> ISSUED -> DELIVERED
 * - One step forward only (rejects skips and backward moves)
 * - DELIVERED is terminal (cannot advance or be placed ON_HOLD)
 * - HOLD allowed from any active linear stage; requires non-empty trimmed holdReason
 * - RESUME allowed only from ON_HOLD; returns strictly to heldFrom and clears hold fields
 * - Every mutation requires a non-empty trimmed actorName
 */
export class OrderStateMachine {
  private readonly stages: readonly LinearStage[];

  constructor(stages: readonly LinearStage[] = LINEAR_STAGES) {
    this.stages = stages;
  }

  public getNextStage(stage: OrderStage): LinearStage | null {
    if (!isLinearStage(stage)) {
      return null;
    }
    const index = this.stages.indexOf(stage);
    if (index === -1 || index >= this.stages.length - 1) {
      return null;
    }
    return this.stages[index + 1] ?? null;
  }

  public validate(
    current: TransitionSubject,
    input: TransitionInput
  ): TransitionValidationResult {
    const actorName = this.normalizeActorName(input.actorName);
    if (!actorName.ok) {
      return actorName;
    }

    if (!isOrderStage(current.stage)) {
      return {
        ok: false,
        status: 409,
        error: `Order has unrecognized current stage "${String(current.stage)}".`,
      };
    }

    if (input.expectedFromStage && input.expectedFromStage !== current.stage) {
      return {
        ok: false,
        status: 409,
        error: `Stale stage: expected ${input.expectedFromStage}, but order is currently ${current.stage}.`,
      };
    }

    switch (input.action) {
      case "ADVANCE":
        return this.validateAdvance(current, input, actorName.value);
      case "HOLD":
        return this.validateHold(current, input, actorName.value);
      case "RESUME":
        return this.validateResume(current, input, actorName.value);
      default:
        return {
          ok: false,
          status: 400,
          error: `Unknown transition action "${String(input.action)}". Expected ADVANCE, HOLD, or RESUME.`,
        };
    }
  }

  private normalizeActorName(
    raw: string
  ): { ok: true; value: string } | { ok: false; status: 400; error: string } {
    const actorName = typeof raw === "string" ? raw.trim() : "";
    if (!actorName) {
      return {
        ok: false,
        status: 400,
        error: "actorName is required and cannot be blank.",
      };
    }
    if (actorName.length > MAX_ACTOR_NAME_LENGTH) {
      return {
        ok: false,
        status: 400,
        error: `actorName must be ${MAX_ACTOR_NAME_LENGTH} characters or fewer.`,
      };
    }
    return { ok: true, value: actorName };
  }

  private validateAdvance(
    current: TransitionSubject,
    input: TransitionInput,
    actorName: string
  ): TransitionValidationResult {
    if (current.stage === "DELIVERED") {
      return {
        ok: false,
        status: 409,
        error: "DELIVERED is a terminal stage and cannot be advanced.",
      };
    }
    if (current.stage === "ON_HOLD") {
      return {
        ok: false,
        status: 409,
        error:
          "Order is currently ON_HOLD. Resume it back to its previous stage before advancing.",
      };
    }

    const nextStage = this.getNextStage(current.stage);
    if (!nextStage) {
      return {
        ok: false,
        status: 409,
        error: `Cannot advance order from stage ${current.stage}.`,
      };
    }

    if (input.toStage != null && input.toStage !== nextStage) {
      return this.rejectInvalidTarget(current.stage, input.toStage, nextStage);
    }

    return {
      ok: true,
      plan: {
        action: "ADVANCE",
        fromStage: current.stage,
        toStage: nextStage,
        heldFrom: null,
        holdReason: null,
        historyReason: null,
        actorName,
      },
    };
  }

  private rejectInvalidTarget(
    fromStage: LinearStage,
    requested: OrderStage,
    allowedNext: LinearStage
  ): TransitionValidationResult {
    if (requested === "ON_HOLD") {
      return {
        ok: false,
        status: 409,
        error: "Use the HOLD action (with a holdReason) to place an order ON_HOLD.",
      };
    }

    const currentIndex = this.stages.indexOf(fromStage);
    const requestedIndex = isLinearStage(requested)
      ? this.stages.indexOf(requested)
      : -1;

    if (requestedIndex !== -1 && requestedIndex < currentIndex) {
      return {
        ok: false,
        status: 409,
        error: `Backward stage moves are not allowed (${fromStage} -> ${requested}).`,
      };
    }
    if (requestedIndex === currentIndex) {
      return {
        ok: false,
        status: 409,
        error: `Order is already in stage ${fromStage}.`,
      };
    }
    return {
      ok: false,
      status: 409,
      error: `Invalid transition ${fromStage} -> ${requested}. Orders can only advance one step at a time to ${allowedNext}.`,
    };
  }

  private validateHold(
    current: TransitionSubject,
    input: TransitionInput,
    actorName: string
  ): TransitionValidationResult {
    if (current.stage === "DELIVERED") {
      return {
        ok: false,
        status: 409,
        error: "DELIVERED is a terminal stage and cannot be placed ON_HOLD.",
      };
    }
    if (current.stage === "ON_HOLD") {
      return {
        ok: false,
        status: 409,
        error: "Order is already ON_HOLD.",
      };
    }
    if (input.toStage != null && input.toStage !== "ON_HOLD") {
      return {
        ok: false,
        status: 409,
        error: `HOLD action must transition to ON_HOLD, not ${input.toStage}.`,
      };
    }

    const trimmedReason =
      typeof input.holdReason === "string" ? input.holdReason.trim() : "";
    if (!trimmedReason) {
      return {
        ok: false,
        status: 400,
        error: "holdReason is required and cannot be blank when placing an order ON_HOLD.",
      };
    }
    if (trimmedReason.length > MAX_HOLD_REASON_LENGTH) {
      return {
        ok: false,
        status: 400,
        error: `holdReason must be ${MAX_HOLD_REASON_LENGTH} characters or fewer.`,
      };
    }

    return {
      ok: true,
      plan: {
        action: "HOLD",
        fromStage: current.stage,
        toStage: "ON_HOLD",
        heldFrom: current.stage,
        holdReason: trimmedReason,
        historyReason: trimmedReason,
        actorName,
      },
    };
  }

  private validateResume(
    current: TransitionSubject,
    input: TransitionInput,
    actorName: string
  ): TransitionValidationResult {
    if (current.stage !== "ON_HOLD") {
      return {
        ok: false,
        status: 409,
        error: `RESUME is only allowed when an order is ON_HOLD (current stage: ${current.stage}).`,
      };
    }
    if (
      !current.heldFrom ||
      !isLinearStage(current.heldFrom) ||
      current.heldFrom === "DELIVERED"
    ) {
      return {
        ok: false,
        status: 409,
        error:
          "Order is ON_HOLD without a valid heldFrom stage and cannot be resumed automatically.",
      };
    }
    if (input.toStage != null && input.toStage !== current.heldFrom) {
      return {
        ok: false,
        status: 409,
        error: `Resuming must return strictly to heldFrom stage ${current.heldFrom}, not ${input.toStage}.`,
      };
    }

    return {
      ok: true,
      plan: {
        action: "RESUME",
        fromStage: "ON_HOLD",
        toStage: current.heldFrom,
        heldFrom: null,
        holdReason: null,
        historyReason: `Resumed to ${current.heldFrom}`,
        actorName,
      },
    };
  }
}

export const defaultOrderStateMachine = new OrderStateMachine();

export function getNextStage(stage: OrderStage): LinearStage | null {
  return defaultOrderStateMachine.getNextStage(stage);
}

export function validateTransition(
  current: TransitionSubject,
  input: TransitionInput
): TransitionValidationResult {
  return defaultOrderStateMachine.validate(current, input);
}
