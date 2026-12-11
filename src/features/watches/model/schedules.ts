import type { ScheduleWindow, WatchSchedule, WeekDay } from "../types";

export const weekDays: { value: WeekDay; label: string }[] = [
  { value: "mon", label: "Mon" }, { value: "tue", label: "Tue" }, { value: "wed", label: "Wed" },
  { value: "thu", label: "Thu" }, { value: "fri", label: "Fri" }, { value: "sat", label: "Sat" },
  { value: "sun", label: "Sun" },
];

export const workdays: WeekDay[] = ["mon", "tue", "wed", "thu", "fri"];
const weekend: WeekDay[] = ["sat", "sun"];

/** Mirror `MIN_INTERVAL_MINUTES` and `MAX_INTERVAL_MINUTES` in `src-tauri/src/watches/schedule.rs`. */
export const MIN_INTERVAL_MINUTES = 15;
export const MAX_INTERVAL_MINUTES = 720;

/** The intervals offered without typing a number. */
export const intervalPresets = [15, 30, 60, 120];

export const defaultWindow: ScheduleWindow = { start: "09:00", end: "18:00" };

/** "every day", "Mon–Fri", "Sat–Sun", or the days listed in week order. */
function daysLabel(days: WeekDay[]) {
  const chosen = weekDays.filter((day) => days.includes(day.value));
  const exactly = (set: WeekDay[]) => chosen.length === set.length && set.every((day) => days.includes(day));
  if (chosen.length === weekDays.length) return "every day";
  if (exactly(workdays)) return "Mon–Fri";
  if (exactly(weekend)) return "Sat–Sun";
  return chosen.map((day) => day.label).join(", ");
}

/** "15 min", "hour", "2 hours", "90 min". */
export function intervalLabel(minutes: number) {
  if (minutes === 60) return "hour";
  if (minutes % 60 === 0) return `${minutes / 60} hours`;
  return `${minutes} min`;
}

/** "09:00 on weekdays", "Every 30 min, 09:00–18:00, Mon–Fri", or that only "Check now" starts it. */
export function scheduleSummary(schedule: WatchSchedule) {
  switch (schedule.kind) {
    case "manual":
      return "Only when you press Check now";
    case "daily": {
      const days = daysLabel(schedule.days);
      if (days === "every day") return `${schedule.time} every day`;
      if (days === "Mon–Fri") return `${schedule.time} on weekdays`;
      if (days === "Sat–Sun") return `${schedule.time} on weekends`;
      return `${schedule.time} on ${days}`;
    }
    case "every": {
      const parts = [`Every ${intervalLabel(schedule.minutes)}`];
      if (schedule.window) parts.push(`${schedule.window.start}–${schedule.window.end}`);
      parts.push(daysLabel(schedule.days));
      return parts.join(", ");
    }
  }
}

function minutesOf(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * The most checks the schedule makes on a day it checks. An interval counts
 * from the window's start, or from midnight, with both ends of a window
 * included: every 30 minutes from 09:00 to 18:00 is 19 checks. Daylight
 * saving changes, which add or drop an hour twice a year, aren't counted.
 */
export function checksPerDay(schedule: WatchSchedule) {
  switch (schedule.kind) {
    case "manual":
      return 0;
    case "daily":
      return 1;
    case "every": {
      if (schedule.minutes < MIN_INTERVAL_MINUTES) return 0;
      const [start, end] = schedule.window ? [minutesOf(schedule.window.start), minutesOf(schedule.window.end)] : [0, 24 * 60 - 1];
      return end < start ? 0 : Math.floor((end - start) / schedule.minutes) + 1;
    }
  }
}

/**
 * The most a schedule can lead to on a day it checks, if every check starts a
 * full batch and every step spends its whole budget.
 */
export function dailyCeiling(schedule: WatchSchedule, batchSize: number, worstCaseRunCostUsd: number) {
  const checks = checksPerDay(schedule);
  const runs = checks * batchSize;
  return { checks, runs, costUsd: runs * worstCaseRunCostUsd };
}
