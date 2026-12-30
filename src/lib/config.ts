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


export const HOLD_PAUSES_SLA = false;


export const AT_RISK_WINDOW_WORKING_DAYS = 2;


export const TOP_PRIORITY_LIMIT = 10;
