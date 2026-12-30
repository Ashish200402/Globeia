import { AT_RISK_WINDOW_WORKING_DAYS, getToday } from "@/lib/config";
import {
  SLA_TARGET_WORKING_DAYS,
  type OrderStage,
  type ServiceType,
  type SlaStatus,
} from "@/lib/types";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Parses a YYYY-MM-DD string into a UTC Date at midnight, rejecting invalid calendar dates. */
export function parseIsoDate(dateStr: string): Date {
  if (!ISO_DATE_RE.test(dateStr)) {
    throw new Error(`Invalid ISO date "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const [year, month, day] = dateStr.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month! - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date "${dateStr}".`);
  }
  return date;
}

/** Formats a UTC Date into YYYY-MM-DD. */
export function formatIsoDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Monday (1) through Friday (5) are working days; Saturday (6) and Sunday (0) are weekends. */
export function isWorkingDay(dateOrStr: Date | string): boolean {
  const date = typeof dateOrStr === "string" ? parseIsoDate(dateOrStr) : dateOrStr;
  const dayOfWeek = date.getUTCDay();
  return dayOfWeek !== 0 && dayOfWeek !== 6;
}

/**
 * Adds (or subtracts) N working days (Mon–Fri) starting strictly after the given date.
 * - For N > 0: steps forward, counting each weekday until N weekdays are counted.
 *   Example: Saturday 2027-01-02 + 1 working day => Monday 2027-01-04 (Day 1).
 * - For N === 0: returns the normalized input date unchanged.
 * - For N < 0: steps backward, counting each weekday until |N| weekdays are counted.
 */
export function addWorkingDays(dateStr: string, workingDays: number): string {
  if (!Number.isInteger(workingDays)) {
    throw new Error(`workingDays must be an integer, got ${workingDays}.`);
  }
  const cursor = parseIsoDate(dateStr);
  if (workingDays === 0) {
    return formatIsoDate(cursor);
  }

  const direction = workingDays > 0 ? 1 : -1;
  let remaining = Math.abs(workingDays);

  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + direction);
    if (isWorkingDay(cursor)) {
      remaining -= 1;
    }
  }

  return formatIsoDate(cursor);
}

/**
 * Signed working-day distance moving from `fromDateStr` to `toDateStr`.
 * Counts working days strictly after the earlier date and up to/including the later date.
 * - Same date => 0
 * - Fri 2027-01-08 -> Mon 2027-01-11 => +1
 * - Sat 2027-01-02 -> Mon 2027-01-04 => +1
 * - Mon 2027-01-11 -> Thu 2027-01-07 => -2 (late by 2 working days)
 */
export function workingDaysBetween(fromDateStr: string, toDateStr: string): number {
  const from = parseIsoDate(fromDateStr);
  const to = parseIsoDate(toDateStr);

  if (from.getTime() === to.getTime()) {
    return 0;
  }

  const forward = to.getTime() > from.getTime();
  const cursor = new Date(forward ? from.getTime() : to.getTime());
  const target = forward ? to.getTime() : from.getTime();

  let count = 0;
  while (cursor.getTime() < target) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (isWorkingDay(cursor)) {
      count += 1;
    }
  }

  return forward ? count : -count;
}

/** Returns Day 1 of the SLA clock: the first working day strictly after `receivedOn`. */
export function getSlaDayOne(receivedOn: string): string {
  return addWorkingDays(receivedOn, 1);
}

/** Computes the SLA due date (Day N after `receivedOn`, counting Mon–Fri only). */
export function calculateDueDate(receivedOn: string, service: ServiceType): string {
  const targetDays = SLA_TARGET_WORKING_DAYS[service];
  return addWorkingDays(receivedOn, targetDays);
}

/**
 * Determines SLA status relative to `today`.
 * - DELIVERED: stage === "DELIVERED"
 * - LATE: not delivered and dueDate < today
 * - AT_RISK: not delivered, not late, and today <= dueDate <= addWorkingDays(today, 2)
 * - ON_TRACK: otherwise
 * Note: ON_HOLD orders keep the SLA clock ticking (see HOLD_PAUSES_SLA in config.ts).
 */
export function calculateSlaStatus(
  dueDate: string,
  stage: OrderStage,
  today: string = getToday()
): SlaStatus {
  if (stage === "DELIVERED") {
    return "DELIVERED";
  }
  if (dueDate < today) {
    return "LATE";
  }
  const atRiskCutoff = addWorkingDays(today, AT_RISK_WINDOW_WORKING_DAYS);
  if (dueDate >= today && dueDate <= atRiskCutoff) {
    return "AT_RISK";
  }
  return "ON_TRACK";
}

/** Human-friendly short date string, e.g., "Jan 11, 2027". */
export function formatDisplayDate(dateStr: string): string {
  const date = parseIsoDate(dateStr);
  const month = MONTH_NAMES[date.getUTCMonth()]!;
  const day = date.getUTCDate();
  const year = date.getUTCFullYear();
  return `${month} ${day}, ${year}`;
}

/** Compact date string with weekday, e.g., "Mon, Jan 11". */
export function formatShortDateWithDay(dateStr: string): string {
  const date = parseIsoDate(dateStr);
  const dow = DAY_NAMES[date.getUTCDay()]!;
  const month = MONTH_NAMES[date.getUTCMonth()]!;
  const day = date.getUTCDate();
  return `${dow}, ${month} ${day}`;
}

/** Compact month-day label, e.g., "Jan 13". */
export function formatMonthDay(dateStr: string): string {
  const date = parseIsoDate(dateStr);
  const month = MONTH_NAMES[date.getUTCMonth()]!;
  const day = date.getUTCDate();
  return `${month} ${day}`;
}
