"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { OrderFlagPills, SlaBadge, StageBadge } from "@/components/Badges";
import { filterOrders } from "@/lib/orders-domain";
import {
  ALL_STAGES,
  RISK_FILTERS,
  STAGE_LABELS,
  type OrderSummaryCounts,
  type OrderView,
  type PriorityOrderItem,
  type RiskFilter,
} from "@/lib/types";
import { formatMonthDay } from "@/lib/working-days";

interface OpsDashboardProps {
  today: string;
  initialOrders: OrderView[];
  summary: OrderSummaryCounts;
  topPriority: PriorityOrderItem[];
}

const RISK_FILTER_LABELS: Record<RiskFilter, string> = {
  ALL: "All risk statuses",
  LATE: "Late only",
  AT_RISK: "At risk only",
  LATE_OR_AT_RISK: "Late or at risk",
};

function formatDueDelta(days: number, isDelivered: boolean): string {
  if (isDelivered) return "Completed";
  if (days < 0) {
    const abs = Math.abs(days);
    return `${abs} working ${abs === 1 ? "day" : "days"} late`;
  }
  if (days === 0) return "Due today";
  return `Due in ${days} working ${days === 1 ? "day" : "days"}`;
}

export function OpsDashboard({
  today,
  initialOrders,
  summary,
  topPriority,
}: OpsDashboardProps) {
  const [activeTab, setActiveTab] = useState<"all" | "top10">("all");
  const [stageFilter, setStageFilter] = useState<string>("ALL");
  const [riskFilter, setRiskFilter] = useState<RiskFilter>("ALL");

  const filteredOrders = useMemo(
    () => filterOrders(initialOrders, stageFilter, riskFilter),
    [initialOrders, stageFilter, riskFilter]
  );

  function resetFilters() {
    setStageFilter("ALL");
    setRiskFilter("ALL");
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Operations Order Queue</h1>
        <p className="page-subtitle">
          Track SLA status, resolve edge cases, and prioritize today&apos;s work as of{" "}
          <strong>{today}</strong>. SLA clock keeps ticking on held orders so overdue holds stay visible.
        </p>
      </div>

      <div className="summary-grid" role="region" aria-label="Order summary counts">
        <button
          type="button"
          className={`stat-card ${stageFilter === "ALL" && riskFilter === "ALL" && activeTab === "all" ? "active" : ""}`}
          onClick={() => {
            setActiveTab("all");
            resetFilters();
          }}
        >
          <div className="stat-label">Total Orders</div>
          <div className="stat-value">{summary.total}</div>
          <div className="stat-hint">
            {summary.open} open · {summary.delivered} delivered
          </div>
        </button>

        <button
          type="button"
          className={`stat-card ${riskFilter === "LATE" && activeTab === "all" ? "active" : ""}`}
          onClick={() => {
            setActiveTab("all");
            setStageFilter("ALL");
            setRiskFilter(riskFilter === "LATE" ? "ALL" : "LATE");
          }}
        >
          <div className="stat-label">Late</div>
          <div className="stat-value late">{summary.late}</div>
          <div className="stat-hint">Past SLA due date</div>
        </button>

        <button
          type="button"
          className={`stat-card ${riskFilter === "AT_RISK" && activeTab === "all" ? "active" : ""}`}
          onClick={() => {
            setActiveTab("all");
            setStageFilter("ALL");
            setRiskFilter(riskFilter === "AT_RISK" ? "ALL" : "AT_RISK");
          }}
        >
          <div className="stat-label">At Risk</div>
          <div className="stat-value at-risk">{summary.atRisk}</div>
          <div className="stat-hint">Due within 2 working days</div>
        </button>

        <button
          type="button"
          className={`stat-card ${stageFilter === "ON_HOLD" && activeTab === "all" ? "active" : ""}`}
          onClick={() => {
            setActiveTab("all");
            setRiskFilter("ALL");
            setStageFilter(stageFilter === "ON_HOLD" ? "ALL" : "ON_HOLD");
          }}
        >
          <div className="stat-label">On Hold</div>
          <div className="stat-value hold">{summary.onHold}</div>
          <div className="stat-hint">
            {summary.missingHoldReason > 0
              ? `${summary.missingHoldReason} missing reason`
              : "All holds documented"}
          </div>
        </button>
      </div>

      <div className="tabs" role="tablist" aria-label="Operations views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "all"}
          className={`tab-btn ${activeTab === "all" ? "active" : ""}`}
          onClick={() => setActiveTab("all")}
        >
          All Orders ({summary.total})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "top10"}
          className={`tab-btn ${activeTab === "top10" ? "active" : ""}`}
          onClick={() => setActiveTab("top10")}
        >
          Today&apos;s Top 10 ({topPriority.length})
        </button>
      </div>

      {activeTab === "all" ? (
        <div className="card">
          <div className="toolbar">
            <div className="filters-row">
              <div className="field">
                <label htmlFor="stage-filter" className="field-label">
                  Stage
                </label>
                <select
                  id="stage-filter"
                  value={stageFilter}
                  onChange={(e) => setStageFilter(e.target.value)}
                >
                  <option value="ALL">All stages</option>
                  {ALL_STAGES.map((stage) => (
                    <option key={stage} value={stage}>
                      {STAGE_LABELS[stage]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="risk-filter" className="field-label">
                  Risk Status
                </label>
                <select
                  id="risk-filter"
                  value={riskFilter}
                  onChange={(e) => setRiskFilter(e.target.value as RiskFilter)}
                >
                  {RISK_FILTERS.map((risk) => (
                    <option key={risk} value={risk}>
                      {RISK_FILTER_LABELS[risk]}
                    </option>
                  ))}
                </select>
              </div>

              {(stageFilter !== "ALL" || riskFilter !== "ALL") && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={resetFilters}
                >
                  Reset filters
                </button>
              )}
            </div>

            <div className="muted">
              Showing <strong>{filteredOrders.length}</strong> of {initialOrders.length} orders
            </div>
          </div>

          <div className="table-wrap">
            {filteredOrders.length === 0 ? (
              <div className="empty-state">
                No orders match the selected filters.
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>Customer</th>
                    <th>Service</th>
                    <th>Stage</th>
                    <th>Due Date</th>
                    <th>Needed By</th>
                    <th>SLA Status</th>
                    <th>Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrders.map((order) => (
                    <tr key={order.reference}>
                      <td>
                        <Link href={`/orders/${order.reference}`} className="ref-link">
                          {order.reference}
                        </Link>
                        <div className="muted">In {order.receivedOn}</div>
                      </td>
                      <td>
                        <div>{order.customerName}</div>
                        <div className="muted">{order.email}</div>
                      </td>
                      <td>
                        <div>{order.serviceLabel}</div>
                        <div className="muted">{order.slaTargetDays} working days</div>
                      </td>
                      <td>
                        <StageBadge stage={order.stage} heldFrom={order.heldFrom} />
                        {order.stage === "ON_HOLD" && (
                          <div className="muted" style={{ marginTop: "0.25rem", maxWidth: "220px" }}>
                            {order.holdReason ? order.holdReason : "No reason recorded"}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ whiteSpace: "nowrap" }}>{formatMonthDay(order.dueDate)}</div>
                        <div className="muted">
                          {formatDueDelta(
                            order.workingDaysUntilDue,
                            order.stage === "DELIVERED"
                          )}
                        </div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {order.neededBy ? (
                          <>
                            <div>{formatMonthDay(order.neededBy)}</div>
                            {order.flags.isTightNeededBy && (
                              <div className="muted" style={{ color: "#9a3412" }}>
                                Before SLA due
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        <SlaBadge status={order.slaStatus} />
                      </td>
                      <td style={{ maxWidth: "260px" }}>
                        <OrderFlagPills order={order} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="priority-intro">
            <strong>9:00 AM Focus Queue:</strong> Ranks open orders (excluding{" "}
            <span className="mono">DELIVERED</span>) by SLA urgency, customer{" "}
            <span className="mono">neededBy</span> date, time stuck in stage, and actionability.
            Undocumented or stale holds stay visible; freshly held documented orders step aside so actionable work moves first.
          </div>

          <div className="table-wrap">
            {topPriority.length === 0 ? (
              <div className="empty-state">All orders are delivered — queue is clear!</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Reference</th>
                    <th>Customer &amp; Service</th>
                    <th>Stage</th>
                    <th>Due / Needed</th>
                    <th>SLA</th>
                    <th>Score</th>
                    <th>Why Picked</th>
                  </tr>
                </thead>
                <tbody>
                  {topPriority.map((item) => (
                    <tr key={item.order.reference}>
                      <td>
                        <span className={`rank-num ${item.rank <= 3 ? "rank-top" : ""}`}>
                          {item.rank}
                        </span>
                      </td>
                      <td>
                        <Link href={`/orders/${item.order.reference}`} className="ref-link">
                          {item.order.reference}
                        </Link>
                      </td>
                      <td>
                        <div>{item.order.customerName}</div>
                        <div className="muted">{item.order.serviceLabel}</div>
                      </td>
                      <td>
                        <StageBadge stage={item.order.stage} heldFrom={item.order.heldFrom} />
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <div>Due {formatMonthDay(item.order.dueDate)}</div>
                        <div className="muted">
                          {item.order.neededBy
                            ? `Need ${formatMonthDay(item.order.neededBy)}`
                            : "No needed-by"}
                        </div>
                      </td>
                      <td>
                        <SlaBadge status={item.order.slaStatus} />
                      </td>
                      <td>
                        <div
                          className="mono"
                          style={{ fontWeight: 700 }}
                          title={`SLA: ${item.breakdown.slaScore} | Needed-by: ${item.breakdown.neededByScore} | Stale: ${item.breakdown.staleScore} | Actionability: ${item.breakdown.actionabilityAdjustment >= 0 ? "+" : ""}${item.breakdown.actionabilityAdjustment}`}
                        >
                          {item.score}
                        </div>
                        <div className="muted">
                          {item.breakdown.slaScore}/{item.breakdown.neededByScore}/
                          {item.breakdown.staleScore}/
                          {item.breakdown.actionabilityAdjustment >= 0 ? "+" : ""}
                          {item.breakdown.actionabilityAdjustment}
                        </div>
                      </td>
                      <td style={{ minWidth: "240px", fontWeight: 500 }}>
                        {item.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="card-body" style={{ paddingTop: "0.65rem", paddingBottom: "0.75rem", borderTop: "1px solid var(--border)" }}>
            <span className="muted">
              Score breakdown format: <span className="mono">SLA / Needed-by / Stale / Actionability</span>
            </span>
          </div>
        </div>
      )}

      <p className="footer-note">
        Working days are Mon–Fri (public holidays ignored). Day 1 is the first working day after{" "}
        <span className="mono">receivedOn</span>. Reference date comes from{" "}
        <span className="mono">src/lib/config.ts</span> (<span className="mono">APP_TODAY</span>).
      </p>
    </div>
  );
}
