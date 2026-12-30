import React from "react";
import type { OrderStage, OrderView, SlaStatus } from "@/lib/types";
import { STAGE_LABELS } from "@/lib/types";

export function SlaBadge({ status }: { status: SlaStatus }) {
  switch (status) {
    case "LATE":
      return <span className="badge badge-late">LATE</span>;
    case "AT_RISK":
      return <span className="badge badge-at-risk">AT RISK</span>;
    case "ON_TRACK":
      return <span className="badge badge-on-track">ON TRACK</span>;
    case "DELIVERED":
      return <span className="badge badge-delivered">DELIVERED</span>;
  }
}

export function StageBadge({
  stage,
  heldFrom,
}: {
  stage: OrderStage;
  heldFrom?: OrderStage | null;
}) {
  if (stage === "ON_HOLD") {
    return (
      <span className="badge badge-hold">
        On Hold{heldFrom ? ` (from ${STAGE_LABELS[heldFrom]})` : ""}
      </span>
    );
  }
  return <span className="badge badge-stage">{STAGE_LABELS[stage]}</span>;
}

export function OrderFlagPills({ order }: { order: OrderView }) {
  const { flags } = order;
  const hasAny =
    flags.isPossibleDuplicate ||
    flags.isMissingHoldReason ||
    flags.isTightNeededBy ||
    flags.isWeekendReceipt;

  if (!hasAny) {
    return <span className="muted">—</span>;
  }

  return (
    <div className="flag-list">
      {flags.isMissingHoldReason && (
        <span className="flag-pill flag-missing" title="Seeded ON_HOLD without a reason">
          Missing hold reason
        </span>
      )}
      {flags.isPossibleDuplicate && (
        <span
          className="flag-pill flag-dup"
          title={`Matches ${flags.duplicateOfReferences.join(", ")}`}
        >
          Possible duplicate ({flags.duplicateOfReferences.join(", ")})
        </span>
      )}
      {flags.isTightNeededBy && (
        <span
          className="flag-pill flag-tight"
          title={`Customer needs this by ${order.neededBy}, before SLA due ${order.dueDate}`}
        >
          Tight needed-by
        </span>
      )}
      {flags.isWeekendReceipt && (
        <span
          className="flag-pill flag-weekend"
          title={`Received on a weekend (${order.receivedOn}); SLA Day 1 starts ${order.slaDayOne}`}
        >
          Weekend receipt
        </span>
      )}
    </div>
  );
}
