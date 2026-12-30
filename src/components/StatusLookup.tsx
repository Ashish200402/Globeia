"use client";

import React, { useState } from "react";
import type { CustomerOrderView } from "@/lib/types";

export function StatusLookup() {
  const [reference, setReference] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CustomerOrderView | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setResult(null);

    if (!reference.trim() || !email.trim()) {
      setError("Please enter both your order reference and email address.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference, email }),
      });

      const data = (await response.json()) as {
        order?: CustomerOrderView;
        error?: string;
      };

      if (!response.ok || !data.order) {
        setError(
          data.error ??
            "Order not found. Please check your reference number and email address."
        );
        return;
      }

      setResult(data.order);
    } catch {
      setError("Unable to check status right now. Please try again in a moment.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <div className="card" style={{ marginBottom: "1.25rem" }}>
        <div className="card-body">
          <form onSubmit={handleSubmit}>
            <div style={{ display: "grid", gap: "0.9rem" }}>
              <div className="field">
                <label htmlFor="status-ref" className="field-label">
                  Order Reference
                </label>
                <input
                  id="status-ref"
                  type="text"
                  placeholder="e.g., PT-1003"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  autoComplete="off"
                  disabled={loading}
                />
              </div>

              <div className="field">
                <label htmlFor="status-email" className="field-label">
                  Email Address
                </label>
                <input
                  id="status-email"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  disabled={loading}
                />
              </div>

              <div>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={loading}
                  style={{ width: "100%" }}
                >
                  {loading ? "Checking status..." : "Check Status"}
                </button>
              </div>
            </div>
          </form>

          {error && (
            <div className="alert alert-error" role="alert" style={{ marginTop: "1rem", marginBottom: 0 }}>
              {error}
            </div>
          )}
        </div>
      </div>

      {result && (
        <div className="card" aria-live="polite">
          <div className="card-body">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", flexWrap: "wrap" }}>
              <div>
                <div className="muted" style={{ fontWeight: 600 }}>
                  {result.reference} · {result.serviceLabel}
                </div>
                <h2 style={{ margin: "0.2rem 0 0.45rem", fontSize: "1.3rem" }}>
                  {result.statusHeadline}
                </h2>
              </div>
              {result.isOnHold ? (
                <span className="badge badge-hold">Action Needed</span>
              ) : result.isDelivered ? (
                <span className="badge badge-on-track">Completed</span>
              ) : (
                <span className="badge badge-stage">In Progress</span>
              )}
            </div>

            <p style={{ margin: "0 0 1.1rem", color: "var(--text-muted)" }}>
              {result.statusDescription}
            </p>

            <div className="stepper" aria-label="Order progress">
              {result.steps.map((step) => (
                <div key={step.label} className={`step-item ${step.state}`}>
                  {step.label}
                </div>
              ))}
            </div>

            <dl className="meta-grid" style={{ marginTop: "1rem", marginBottom: 0 }}>
              <div className="meta-item">
                <dt>Estimated Due Date</dt>
                <dd>{result.estimatedDueDate}</dd>
              </div>
              <div className="meta-item">
                <dt>What Happens Next</dt>
                <dd style={{ fontWeight: 400, color: "var(--text-muted)" }}>
                  {result.whatHappensNext}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
