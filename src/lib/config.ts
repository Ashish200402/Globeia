const DEFAULT_TODAY = "2027-01-11";
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Single source of truth for the application's reference date ("today").
 * Override via the APP_TODAY environment variable (YYYY-MM-DD).
 * Defaults to "2027-01-11" (Monday, 11 January 2027).
 */
export function getToday(envToday: string | undefined = process.env.APP_TODAY): string {
  const candidate = envToday?.trim() || DEFAULT_TODAY;
  if (!ISO_DATE_PATTERN.test(candidate)) {
    throw new Error(
      `Invalid APP_TODAY value "${candidate}". Expected YYYY-MM-DD format.`
    );
  }
  const [y, m, d] = candidate.split("-").map(Number);
  const parsed = new Date(Date.UTC(y!, m! - 1, d!));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m! - 1 ||
    parsed.getUTCDate() !== d
  ) {
    throw new Error(`Invalid APP_TODAY calendar date "${candidate}".`);
  }
  return candidate;
}

export const TODAY = getToday();

/**
 * SLA Clock Policy:
 * Putting an order ON_HOLD does NOT pause the SLA clock.
 * Rationale: Keeping the clock ticking ensures held orders (especially stale or
 * undocumented holds like PT-1009) never silently disappear from Late / At-Risk views.
 */
export const HOLD_PAUSES_SLA = false;

/**
 * Number of upcoming working days (inclusive of TODAY) considered "AT_RISK".
 * TODAY <= dueDate <= addWorkingDays(TODAY, AT_RISK_WINDOW_WORKING_DAYS).
 */
export const AT_RISK_WINDOW_WORKING_DAYS = 2;

/** Maximum number of orders returned in the "Today's Top 10" priority queue. */
export const TOP_PRIORITY_LIMIT = 10;
