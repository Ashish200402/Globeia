import { describe, expect, it } from "vitest";
import { getToday } from "@/lib/config";
import {
  addWorkingDays,
  calculateDueDate,
  calculateSlaStatus,
  getSlaDayOne,
  isWorkingDay,
  workingDaysBetween,
} from "@/lib/working-days";

describe("config.getToday", () => {
  it("defaults to 2027-01-11 when APP_TODAY is unset", () => {
    expect(getToday(undefined)).toBe("2027-01-11");
    expect(getToday("")).toBe("2027-01-11");
  });

  it("accepts a valid APP_TODAY override", () => {
    expect(getToday("2027-01-15")).toBe("2027-01-15");
  });

  it("rejects invalid dates", () => {
    expect(() => getToday("2027-13-01")).toThrow();
    expect(() => getToday("11-01-2027")).toThrow();
    expect(() => getToday("2027-02-30")).toThrow();
  });
});

describe("working-days math", () => {
  it("treats Monday-Friday as working days and Saturday-Sunday as non-working", () => {
    expect(isWorkingDay("2027-01-01")).toBe(true); // Friday
    expect(isWorkingDay("2027-01-02")).toBe(false); // Saturday
    expect(isWorkingDay("2027-01-03")).toBe(false); // Sunday
    expect(isWorkingDay("2027-01-04")).toBe(true); // Monday
    expect(isWorkingDay("2027-01-11")).toBe(true); // Monday
  });

  it("jumps from Friday to Monday when adding 1 working day", () => {
    expect(addWorkingDays("2027-01-08", 1)).toBe("2027-01-11");
    expect(workingDaysBetween("2027-01-08", "2027-01-11")).toBe(1);
    expect(workingDaysBetween("2027-01-11", "2027-01-08")).toBe(-1);
  });

  it("handles Saturday receivedOn (PT-1006: 2027-01-02) with Day 1 on Monday 2027-01-04", () => {
    expect(getSlaDayOne("2027-01-02")).toBe("2027-01-04");
    expect(calculateDueDate("2027-01-02", "POLICE_CERT")).toBe("2027-01-15");
  });

  it("handles Sunday receivedOn with Day 1 on Monday", () => {
    expect(getSlaDayOne("2027-01-03")).toBe("2027-01-04");
    expect(calculateDueDate("2027-01-03", "FINGERPRINT")).toBe("2027-01-06");
  });

  it("computes exact due dates for all 3 services", () => {
    // Starting Monday 2027-01-04
    expect(calculateDueDate("2027-01-04", "FINGERPRINT")).toBe("2027-01-07"); // +3 working days
    expect(calculateDueDate("2027-01-04", "APOSTILLE")).toBe("2027-01-13"); // +7 working days
    expect(calculateDueDate("2027-01-04", "POLICE_CERT")).toBe("2027-01-18"); // +10 working days
  });

  it("checks TODAY = 2027-01-11 SLA boundary conditions (+0, +1, +2, +3 working days)", () => {
    const today = "2027-01-11"; // Monday
    expect(calculateSlaStatus("2027-01-08", "SUBMITTED", today)).toBe("LATE"); // -1 wd
    expect(calculateSlaStatus("2027-01-11", "DOCS_CHECKED", today)).toBe("AT_RISK"); // +0 wd
    expect(calculateSlaStatus("2027-01-12", "RECEIVED", today)).toBe("AT_RISK"); // +1 wd
    expect(calculateSlaStatus("2027-01-13", "RECEIVED", today)).toBe("AT_RISK"); // +2 wd
    expect(calculateSlaStatus("2027-01-14", "RECEIVED", today)).toBe("ON_TRACK"); // +3 wd
  });

  it("marks DELIVERED orders as DELIVERED even when past dueDate", () => {
    expect(calculateSlaStatus("2026-12-30", "DELIVERED", "2027-01-11")).toBe("DELIVERED");
  });

  it("keeps SLA clock ticking while ON_HOLD", () => {
    expect(calculateSlaStatus("2027-01-06", "ON_HOLD", "2027-01-11")).toBe("LATE");
    expect(calculateSlaStatus("2027-01-18", "ON_HOLD", "2027-01-11")).toBe("ON_TRACK");
  });
});
