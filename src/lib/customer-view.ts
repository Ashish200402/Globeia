import {
  LINEAR_STAGES,
  type CustomerOrderView,
  type LinearStage,
  type OrderView,
} from "@/lib/types";
import { formatDisplayDate } from "@/lib/working-days";

const CUSTOMER_STEP_LABELS: Record<LinearStage, string> = {
  RECEIVED: "Order received",
  DOCS_CHECKED: "Documents checked",
  SUBMITTED: "Submitted to authority",
  ISSUED: "Document issued",
  DELIVERED: "Delivered",
};

const CUSTOMER_COPY: Record<
  LinearStage,
  { headline: string; description: string; next: string }
> = {
  RECEIVED: {
    headline: "We've received your order",
    description:
      "We've received your documents and our team is checking them to make sure everything is complete.",
    next: "Once your documents pass our check, we'll submit your application to the relevant authority.",
  },
  DOCS_CHECKED: {
    headline: "Your documents have been verified",
    description:
      "Everything looks complete and your application is queued for submission.",
    next: "We'll submit your application next and update this page as soon as it's lodged.",
  },
  SUBMITTED: {
    headline: "Your application has been submitted",
    description:
      "Your application is currently being processed by the issuing authority.",
    next: "We'll notify you as soon as your document is issued and ready for dispatch.",
  },
  ISSUED: {
    headline: "Your document has been issued",
    description:
      "Great news — your document has been issued and is being prepared for final delivery.",
    next: "We'll deliver it to you shortly and mark your order complete.",
  },
  DELIVERED: {
    headline: "Your order has been delivered",
    description: "Your completed document has been delivered.",
    next: "No further action is needed. Thank you for choosing PaperTrail!",
  },
};

/**
 * Produces a strictly sanitized customer-facing view of an order.
 * Privacy guarantees:
 * - Never includes internal actor names, history entries, or raw internal enums
 * - Never exposes raw internal holdReason text (uses safe plain-English guidance)
 * - Never exposes duplicate flags, sibling references, or other customer info
 */
export function toCustomerOrderView(order: OrderView): CustomerOrderView {
  const isOnHold = order.stage === "ON_HOLD";
  const isDelivered = order.stage === "DELIVERED";

  const activeStage: LinearStage = isOnHold
    ? order.heldFrom && (LINEAR_STAGES as readonly string[]).includes(order.heldFrom)
      ? (order.heldFrom as LinearStage)
      : "RECEIVED"
    : (order.stage as LinearStage);

  const stepIndex = LINEAR_STAGES.indexOf(activeStage);

  const steps = LINEAR_STAGES.map((stage, idx) => {
    let state: "done" | "current" | "upcoming" | "paused";
    if (isDelivered) {
      state = "done";
    } else if (idx < stepIndex) {
      state = "done";
    } else if (idx === stepIndex) {
      state = isOnHold ? "paused" : "current";
    } else {
      state = "upcoming";
    }
    return { label: CUSTOMER_STEP_LABELS[stage], state };
  });

  if (isOnHold) {
    return {
      reference: order.reference,
      serviceLabel: order.serviceLabel,
      statusHeadline: "Action needed on your order",
      statusDescription:
        "We need a quick update before we can continue processing your order. Our team has emailed you with the details.",
      estimatedDueDate: formatDisplayDate(order.dueDate),
      whatHappensNext:
        "Please reply to our email with the requested update and we'll resume processing right away.",
      stepIndex,
      totalSteps: LINEAR_STAGES.length,
      isOnHold: true,
      isDelivered: false,
      steps,
    };
  }

  const copy = CUSTOMER_COPY[activeStage];

  return {
    reference: order.reference,
    serviceLabel: order.serviceLabel,
    statusHeadline: copy.headline,
    statusDescription: copy.description,
    estimatedDueDate: formatDisplayDate(order.dueDate),
    whatHappensNext: copy.next,
    stepIndex,
    totalSteps: LINEAR_STAGES.length,
    isOnHold: false,
    isDelivered,
    steps,
  };
}
