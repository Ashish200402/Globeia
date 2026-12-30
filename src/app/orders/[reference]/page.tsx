import Link from "next/link";
import { notFound } from "next/navigation";
import { OrderFlagPills, SlaBadge, StageBadge } from "@/components/Badges";
import { OrderActions } from "@/components/OrderActions";
import { getOrderDetail } from "@/lib/orders-service";
import { LINEAR_STAGES, STAGE_LABELS } from "@/lib/types";
import { formatDisplayDate } from "@/lib/working-days";

export const dynamic = "force-dynamic";

export default async function OrderDetailPage(props: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await props.params;
  const order = await getOrderDetail(reference);

  if (!order) {
    notFound();
  }

  const activeLinearStage =
    order.stage === "ON_HOLD" ? order.heldFrom ?? "RECEIVED" : order.stage;
  const activeStepIndex = LINEAR_STAGES.indexOf(
    activeLinearStage as (typeof LINEAR_STAGES)[number]
  );

  return (
    <div className="container">
      <Link href="/" className="back-link">
        ← Back to Operations Queue
      </Link>

      <div
        className="page-header"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: "1rem",
          flexWrap: "wrap",
        }}
      >
        <div>
          <h1 className="page-title">
            {order.reference} · {order.customerName}
          </h1>
          <p className="page-subtitle">
            {order.serviceLabel} ({order.slaTargetDays} working days) ·{" "}
            <span className="mono">{order.email}</span>
          </p>
        </div>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
          <StageBadge stage={order.stage} heldFrom={order.heldFrom} />
          <SlaBadge status={order.slaStatus} />
        </div>
      </div>

      {order.flags.isMissingHoldReason && (
        <div className="alert alert-error">
          <strong>Missing hold reason:</strong> This order was seeded as{" "}
          <span className="mono">ON_HOLD</span> with <span className="mono">holdReason: null</span>.
          Verify the reason with the team before resuming. All new holds strictly require a reason.
        </div>
      )}

      {order.flags.isPossibleDuplicate && (
        <div className="alert alert-warn">
          <strong>Possible duplicate order:</strong> Matches{" "}
          {order.flags.duplicateOfReferences.map((dupRef, idx) => (
            <span key={dupRef}>
              {idx > 0 ? ", " : ""}
              <Link href={`/orders/${dupRef}`} className="ref-link">
                {dupRef}
              </Link>
            </span>
          ))}{" "}
          on customer, email, service, received date, and needed-by date. Both records are kept for ops verification.
        </div>
      )}

      <div className="detail-grid">
        <div style={{ display: "grid", gap: "1.25rem" }}>
          <div className="card">
            <div className="card-body">
              <h2 style={{ margin: "0 0 0.75rem", fontSize: "1.05rem" }}>
                Order Details &amp; SLA
              </h2>

              <div className="stepper" aria-label="Order stage progress">
                {LINEAR_STAGES.map((stage, idx) => {
                  let state = "upcoming";
                  if (order.stage === "DELIVERED") {
                    state = "done";
                  } else if (idx < activeStepIndex) {
                    state = "done";
                  } else if (idx === activeStepIndex) {
                    state = order.stage === "ON_HOLD" ? "paused" : "current";
                  }
                  return (
                    <div key={stage} className={`step-item ${state}`}>
                      {STAGE_LABELS[stage]}
                    </div>
                  );
                })}
              </div>

              <dl className="meta-grid">
                <div className="meta-item">
                  <dt>Received On</dt>
                  <dd>
                    {formatDisplayDate(order.receivedOn)}
                    {order.flags.isWeekendReceipt && (
                      <span className="muted" style={{ display: "block" }}>
                        Weekend receipt — Day 1 starts {order.slaDayOne}
                      </span>
                    )}
                  </dd>
                </div>

                <div className="meta-item">
                  <dt>SLA Due Date</dt>
                  <dd>
                    {formatDisplayDate(order.dueDate)}
                    <span className="muted" style={{ display: "block" }}>
                      {order.stage === "DELIVERED"
                        ? "Completed"
                        : order.workingDaysUntilDue < 0
                          ? `Late by ${Math.abs(order.workingDaysUntilDue)} working ${Math.abs(order.workingDaysUntilDue) === 1 ? "day" : "days"}`
                          : order.workingDaysUntilDue === 0
                            ? "Due today"
                            : `${order.workingDaysUntilDue} working ${order.workingDaysUntilDue === 1 ? "day" : "days"} left`}
                    </span>
                  </dd>
                </div>

                <div className="meta-item">
                  <dt>Customer Needed By</dt>
                  <dd>
                    {order.neededBy ? (
                      <>
                        {formatDisplayDate(order.neededBy)}
                        {order.flags.isTightNeededBy && (
                          <span
                            className="muted"
                            style={{ display: "block", color: "#9a3412" }}
                          >
                            Earlier than SLA due date
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="muted">Not specified</span>
                    )}
                  </dd>
                </div>

                <div className="meta-item">
                  <dt>Current Stage Since</dt>
                  <dd>
                    {formatDisplayDate(order.stageSince)}
                    <span className="muted" style={{ display: "block" }}>
                      {order.workingDaysInStage} working{" "}
                      {order.workingDaysInStage === 1 ? "day" : "days"} in stage
                    </span>
                  </dd>
                </div>

                {order.stage === "ON_HOLD" && (
                  <>
                    <div className="meta-item">
                      <dt>Held From Stage</dt>
                      <dd>{order.heldFrom ? STAGE_LABELS[order.heldFrom] : "Unknown"}</dd>
                    </div>
                    <div className="meta-item">
                      <dt>Hold Reason</dt>
                      <dd>
                        {order.holdReason ? (
                          order.holdReason
                        ) : (
                          <span style={{ color: "var(--danger-text)" }}>
                            Missing in source data
                          </span>
                        )}
                      </dd>
                    </div>
                  </>
                )}

                <div className="meta-item">
                  <dt>Flags</dt>
                  <dd style={{ marginTop: "0.25rem" }}>
                    <OrderFlagPills order={order} />
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="card">
            <div className="card-body">
              <h2 style={{ margin: "0 0 0.75rem", fontSize: "1.05rem" }}>
                Order History ({order.history.length})
              </h2>

              {order.history.length === 0 ? (
                <div className="muted">No history entries recorded yet.</div>
              ) : (
                <ul className="timeline">
                  {order.history.map((entry) => (
                    <li key={entry.id} className="timeline-item">
                      <div className="timeline-head">
                        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                          <span className="badge badge-stage">{entry.action}</span>
                          <strong style={{ fontSize: "0.9rem" }}>
                            {entry.fromStage
                              ? `${STAGE_LABELS[entry.fromStage]} → ${STAGE_LABELS[entry.toStage]}`
                              : `Started at ${STAGE_LABELS[entry.toStage]}`}
                          </strong>
                        </div>
                        <span className="muted">
                          {new Date(entry.createdAt).toLocaleString("en-US", {
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                            timeZone: "UTC",
                          })}{" "}
                          UTC
                        </span>
                      </div>
                      <div className="muted" style={{ marginTop: "0.25rem" }}>
                        By <strong>{entry.actorName}</strong>
                        {entry.reason ? ` · ${entry.reason}` : ""}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        <OrderActions order={order} />
      </div>
    </div>
  );
}
