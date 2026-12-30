"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { STAGE_LABELS, type OrderDetailView } from "@/lib/types";

interface OrderActionsProps {
  order: OrderDetailView;
}

export function OrderActions({ order }: OrderActionsProps) {
  const router = useRouter();
  const [actorName, setActorName] = useState("");
  const [holdReason, setHoldReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function submitTransition(payload: {
    action: "ADVANCE" | "HOLD" | "RESUME";
    holdReason?: string;
  }) {
    setError(null);
    setSuccess(null);

    const trimmedActor = actorName.trim();
    if (!trimmedActor) {
      setError("Please enter your name (actor name) before submitting an action.");
      return;
    }

    if (payload.action === "HOLD" && !holdReason.trim()) {
      setError("Please enter a hold reason before putting this order on hold.");
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(
        `/api/orders/${encodeURIComponent(order.reference)}/transition`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: payload.action,
            actorName: trimmedActor,
            holdReason: payload.holdReason,
            expectedFromStage: order.stage,
          }),
        }
      );

      const data = (await response.json()) as {
        order?: OrderDetailView;
        error?: string;
      };

      if (!response.ok) {
        setError(data.error ?? `Action failed (${response.status}).`);
        return;
      }

      if (payload.action === "HOLD") {
        setHoldReason("");
        setSuccess(`Order placed ON_HOLD by ${trimmedActor}.`);
      } else if (payload.action === "RESUME") {
        setSuccess(
          `Order resumed to ${data.order ? STAGE_LABELS[data.order.stage] : "previous stage"} by ${trimmedActor}.`
        );
      } else {
        setSuccess(
          `Order advanced to ${data.order ? STAGE_LABELS[data.order.stage] : "next stage"} by ${trimmedActor}.`
        );
      }

      router.refresh();
    } catch {
      setError("Network error while updating the order. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="card-body">
        <h2 style={{ margin: "0 0 0.75rem", fontSize: "1.05rem" }}>Order Actions</h2>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="alert alert-ok" role="status">
            {success}
          </div>
        )}

        {order.stage === "DELIVERED" ? (
          <div className="alert alert-info" style={{ marginBottom: 0 }}>
            <strong>Order completed.</strong> <span className="mono">DELIVERED</span> is a
            terminal stage — it cannot advance further or be placed on hold.
          </div>
        ) : (
          <>
            <div className="field" style={{ marginBottom: "1rem" }}>
              <label htmlFor="actor-name" className="field-label">
                Your Name (Actor) *
              </label>
              <input
                id="actor-name"
                type="text"
                placeholder="e.g., Samira Patel"
                value={actorName}
                onChange={(e) => setActorName(e.target.value)}
                disabled={busy}
                maxLength={100}
              />
              <span className="muted">Recorded on the immutable order history log.</span>
            </div>

            {order.stage === "ON_HOLD" ? (
              <div>
                <div className="alert alert-warn">
                  Currently <strong>On Hold</strong>
                  {order.heldFrom ? (
                    <>
                      {" "}
                      (left <strong>{STAGE_LABELS[order.heldFrom]}</strong>)
                    </>
                  ) : null}
                  . Resuming returns strictly to{" "}
                  <strong>{order.heldFrom ? STAGE_LABELS[order.heldFrom] : "its previous stage"}</strong>{" "}
                  and clears the hold reason.
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                  disabled={busy || !order.heldFrom}
                  onClick={() => submitTransition({ action: "RESUME" })}
                >
                  {busy
                    ? "Updating..."
                    : order.heldFrom
                      ? `Take Off Hold → ${STAGE_LABELS[order.heldFrom]}`
                      : "Cannot Resume (Missing heldFrom)"}
                </button>
              </div>
            ) : (
              <>
                {order.nextStage && (
                  <div style={{ marginBottom: "0.75rem" }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: "100%" }}
                      disabled={busy}
                      onClick={() => submitTransition({ action: "ADVANCE" })}
                    >
                      {busy
                        ? "Updating..."
                        : `Advance to ${STAGE_LABELS[order.nextStage]}`}
                    </button>
                    <div className="muted" style={{ marginTop: "0.35rem" }}>
                      Moves strictly one step forward: {STAGE_LABELS[order.stage]} →{" "}
                      {STAGE_LABELS[order.nextStage]}.
                    </div>
                  </div>
                )}

                <hr className="divider" />

                <div className="field" style={{ marginBottom: "0.65rem" }}>
                  <label htmlFor="hold-reason" className="field-label">
                    Put On Hold (Reason Required)
                  </label>
                  <textarea
                    id="hold-reason"
                    placeholder="Explain why the order is being paused (e.g., blurred ID scan)..."
                    value={holdReason}
                    onChange={(e) => setHoldReason(e.target.value)}
                    disabled={busy}
                    maxLength={500}
                  />
                </div>

                <button
                  type="button"
                  className="btn btn-warning"
                  style={{ width: "100%" }}
                  disabled={busy}
                  onClick={() =>
                    submitTransition({
                      action: "HOLD",
                      holdReason: holdReason.trim(),
                    })
                  }
                >
                  {busy ? "Updating..." : "Put Order On Hold"}
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
