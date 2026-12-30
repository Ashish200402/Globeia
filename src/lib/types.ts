export const SERVICES = ["POLICE_CERT", "APOSTILLE", "FINGERPRINT"] as const;
export type ServiceType = (typeof SERVICES)[number];

export const LINEAR_STAGES = [
  "RECEIVED",
  "DOCS_CHECKED",
  "SUBMITTED",
  "ISSUED",
  "DELIVERED",
] as const;
export type LinearStage = (typeof LINEAR_STAGES)[number];

export const ALL_STAGES = [...LINEAR_STAGES, "ON_HOLD"] as const;
export type OrderStage = (typeof ALL_STAGES)[number];

export const SLA_STATUSES = [
  "LATE",
  "AT_RISK",
  "ON_TRACK",
  "DELIVERED",
] as const;
export type SlaStatus = (typeof SLA_STATUSES)[number];

export const TRANSITION_ACTIONS = ["ADVANCE", "HOLD", "RESUME"] as const;
export type TransitionAction = (typeof TRANSITION_ACTIONS)[number];

export const HISTORY_ACTIONS = ["SEEDED", ...TRANSITION_ACTIONS] as const;
export type HistoryAction = (typeof HISTORY_ACTIONS)[number];

export const RISK_FILTERS = [
  "ALL",
  "LATE",
  "AT_RISK",
  "LATE_OR_AT_RISK",
] as const;
export type RiskFilter = (typeof RISK_FILTERS)[number];

export const SLA_TARGET_WORKING_DAYS: Record<ServiceType, number> = {
  POLICE_CERT: 10,
  APOSTILLE: 7,
  FINGERPRINT: 3,
};

export const SERVICE_LABELS: Record<ServiceType, string> = {
  POLICE_CERT: "Police Certificate",
  APOSTILLE: "Apostille",
  FINGERPRINT: "Fingerprinting",
};

export const STAGE_LABELS: Record<OrderStage, string> = {
  RECEIVED: "Received",
  DOCS_CHECKED: "Docs Checked",
  SUBMITTED: "Submitted",
  ISSUED: "Issued",
  DELIVERED: "Delivered",
  ON_HOLD: "On Hold",
};

export interface OrderRecord {
  id: number;
  reference: string;
  customerName: string;
  email: string;
  service: string;
  receivedOn: string;
  stage: string;
  stageSince: string;
  neededBy: string | null;
  heldFrom: string | null;
  holdReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderHistoryView {
  id: number;
  action: HistoryAction;
  fromStage: OrderStage | null;
  toStage: OrderStage;
  reason: string | null;
  actorName: string;
  createdAt: string;
}

export interface OrderFlags {
  isPossibleDuplicate: boolean;
  duplicateOfReferences: string[];
  isMissingHoldReason: boolean;
  isTightNeededBy: boolean;
  isWeekendReceipt: boolean;
}

export interface OrderView {
  id: number;
  reference: string;
  customerName: string;
  email: string;
  service: ServiceType;
  serviceLabel: string;
  slaTargetDays: number;
  receivedOn: string;
  slaDayOne: string;
  dueDate: string;
  workingDaysUntilDue: number;
  workingDaysInStage: number;
  stage: OrderStage;
  stageLabel: string;
  stageSince: string;
  neededBy: string | null;
  workingDaysUntilNeededBy: number | null;
  heldFrom: OrderStage | null;
  holdReason: string | null;
  slaStatus: SlaStatus;
  nextStage: LinearStage | null;
  flags: OrderFlags;
  updatedAt: string;
}

export interface OrderDetailView extends OrderView {
  history: OrderHistoryView[];
}

export interface OrderSummaryCounts {
  total: number;
  open: number;
  late: number;
  atRisk: number;
  onTrack: number;
  delivered: number;
  onHold: number;
  possibleDuplicates: number;
  missingHoldReason: number;
}

export interface PriorityBreakdown {
  slaScore: number;
  neededByScore: number;
  staleScore: number;
  actionabilityAdjustment: number;
  totalScore: number;
}

export interface PriorityOrderItem {
  rank: number;
  order: OrderView;
  score: number;
  breakdown: PriorityBreakdown;
  reason: string;
}

export interface CustomerOrderView {
  reference: string;
  serviceLabel: string;
  statusHeadline: string;
  statusDescription: string;
  estimatedDueDate: string;
  whatHappensNext: string;
  stepIndex: number;
  totalSteps: number;
  isOnHold: boolean;
  isDelivered: boolean;
  steps: Array<{ label: string; state: "done" | "current" | "upcoming" | "paused" }>;
}

export function isServiceType(value: string): value is ServiceType {
  return (SERVICES as readonly string[]).includes(value);
}

export function isOrderStage(value: string): value is OrderStage {
  return (ALL_STAGES as readonly string[]).includes(value);
}

export function isLinearStage(value: string): value is LinearStage {
  return (LINEAR_STAGES as readonly string[]).includes(value);
}
