import type { CheckTrigger, Watch, WatchCheck, WatchedRun, WatchSchedule, WeekDay } from "./types";

export const weekDays: { value: WeekDay; label: string }[] = [
  { value: "mon", label: "Mon" }, { value: "tue", label: "Tue" }, { value: "wed", label: "Wed" },
  { value: "thu", label: "Thu" }, { value: "fri", label: "Fri" }, { value: "sat", label: "Sat" },
  { value: "sun", label: "Sun" },
];

const workdays: WeekDay[] = ["mon", "tue", "wed", "thu", "fri"];
const weekend: WeekDay[] = ["sat", "sun"];

/** "09:00 on weekdays", "09:00 on Mon, Thu", or that only "Check now" starts it. */
export function scheduleSummary({ time, days }: WatchSchedule) {
  if (!days.length) return "Only when you check it";
  const chosen = weekDays.filter((day) => days.includes(day.value));
  const exactly = (set: WeekDay[]) => chosen.length === set.length && set.every((day) => days.includes(day));
  if (chosen.length === weekDays.length) return `${time} every day`;
  if (exactly(workdays)) return `${time} on weekdays`;
  if (exactly(weekend)) return `${time} on weekends`;
  return `${time} on ${chosen.map((day) => day.label).join(", ")}`;
}

export const triggerLabels: Record<CheckTrigger, string> = {
  scheduled: "Scheduled",
  catchUp: "Missed while closed",
  manual: "Checked by hand",
};

/** One line on what a check found and did. Its error, if any, is shown on its own. */
export function checkOutcome(check: WatchCheck) {
  if (check.waitingOnReview === null) return check.finishedAt ? "Didn't reach GitHub" : "Asking GitHub…";
  if (check.waitingOnReview === 0) return "Nothing waiting on your review";
  const parts = [`${check.started.length} started of ${check.waitingOnReview} waiting on your review`];
  if (check.alreadyRan.length) parts.push(`${check.alreadyRan.length} already ran`);
  if (check.notStarted.length) parts.push(`${check.notStarted.length} busy`);
  if (check.leftForNextCheck) parts.push(`${check.leftForNextCheck} left for the next check`);
  return parts.join(" · ");
}

/**
 * The latest run any watch started for each pull request (`owner/name#number`),
 * from the saved check history, so it outlives the run itself after a restart.
 */
export function watchedPullRequests(watches: Watch[]) {
  const latest = new Map<string, WatchedRun>();
  for (const watch of watches) {
    for (const check of watch.checks) {
      for (const run of check.started) {
        const key = `${watch.repository}#${run.number}`;
        const startedAt = run.startedAt ?? check.startedAt;
        const known = latest.get(key);
        if (known && known.startedAt >= startedAt) continue;
        latest.set(key, { watchId: watch.id, repository: watch.repository, templateName: watch.templateName, startedAt, state: run.state });
      }
    }
  }
  return latest;
}
