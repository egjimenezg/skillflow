import { describe, expect, it } from "vitest";

import { checksPerDay, dailyCeiling, scheduleSummary } from "./schedules";

describe("scheduleSummary", () => {
  it("names common sets of days and lists the others", () => {
    expect([
      scheduleSummary({ kind: "daily", time: "09:00", days: ["fri", "mon", "tue", "wed", "thu"] }),
      scheduleSummary({ kind: "daily", time: "09:00", days: ["sun", "sat"] }),
      scheduleSummary({ kind: "daily", time: "07:30", days: ["thu", "mon"] }),
      scheduleSummary({ kind: "daily", time: "09:00", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] }),
      scheduleSummary({ kind: "manual" }),
    ]).toEqual(["09:00 on weekdays", "09:00 on weekends", "07:30 on Mon, Thu", "09:00 every day", "Only when you press Check now"]);
  });

  it("describes an interval with its window and days", () => {
    expect([
      scheduleSummary({ kind: "every", minutes: 30, window: { start: "09:00", end: "18:00" }, days: ["mon", "tue", "wed", "thu", "fri"] }),
      scheduleSummary({ kind: "every", minutes: 60, window: null, days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] }),
      scheduleSummary({ kind: "every", minutes: 120, window: null, days: ["sat"] }),
      scheduleSummary({ kind: "every", minutes: 45, window: null, days: ["mon", "wed"] }),
    ]).toEqual([
      "Every 30 min, 09:00–18:00, Mon–Fri",
      "Every hour, every day",
      "Every 2 hours, Sat",
      "Every 45 min, Mon, Wed",
    ]);
  });
});

describe("checksPerDay", () => {
  it("counts both ends of a window and lines up an interval without one with midnight", () => {
    expect([
      checksPerDay({ kind: "manual" }),
      checksPerDay({ kind: "daily", time: "09:00", days: ["mon"] }),
      checksPerDay({ kind: "every", minutes: 30, window: { start: "09:00", end: "18:00" }, days: ["mon"] }),
      checksPerDay({ kind: "every", minutes: 15, window: null, days: ["mon"] }),
      checksPerDay({ kind: "every", minutes: 45, window: null, days: ["mon"] }),
    ]).toEqual([0, 1, 19, 96, 32]);
  });
});

describe("dailyCeiling", () => {
  it("multiplies the checks by a full batch and every run's worst case", () => {
    const schedule = { kind: "every", minutes: 30, window: { start: "09:00", end: "18:00" }, days: ["mon"] } as const;

    expect(dailyCeiling({ ...schedule, days: [...schedule.days] }, 5, 15)).toEqual({ checks: 19, runs: 95, costUsd: 1425 });
  });
});
