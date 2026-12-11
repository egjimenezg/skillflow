import type { CheckTrigger, Watch, WatchCheck, WatchedRun } from "../types";

export const triggerLabels: Record<CheckTrigger, string> = {
  scheduled: "Scheduled",
  catchUp: "Missed while closed",
  manual: "Checked by hand",
};

/**
 * One line on what a check found and did: searching GitHub while it does,
 * then what it found, started and skipped. Its error, if any, is shown on its own.
 */
export function checkOutcome(check: WatchCheck) {
  if (check.waitingOnReview === null) return check.finishedAt ? "Didn't reach GitHub" : "Searching GitHub…";
  if (check.waitingOnReview === 0) return "Nothing waiting on your review";
  const parts = [`Found ${check.waitingOnReview} waiting on your review`, `started ${check.started.length}`];
  const skipped = [
    check.alreadyRan.length && `${check.alreadyRan.length} already ran`,
    check.notStarted.length && `${check.notStarted.length} busy`,
    check.needsAttention.length && `${check.needsAttention.length} failed twice`,
  ].filter(Boolean);
  if (skipped.length) parts.push(`skipped ${skipped.join(", ")}`);
  if (check.leftForNextCheck) parts.push(`${check.leftForNextCheck} left for the next check`);
  return parts.join(" · ");
}

/** How many watch runs are running and how many wait for a slot, across every watch. */
export function slotUsage(watches: Watch[]) {
  let running = 0;
  let waiting = 0;
  for (const watch of watches) {
    for (const check of watch.checks) {
      for (const run of check.started) {
        if (run.state === "running") running += 1;
        if (run.state === "queued") waiting += 1;
      }
    }
  }
  return { running, waiting };
}

/**
 * How many pull requests failed in each watch's latest check: runs that
 * failed, and those that failed twice at their commit and wait for the user.
 */
export function failuresToSee(watches: Watch[]) {
  return watches.reduce((total, watch) => {
    const latest = watch.checks[0];
    if (!latest) return total;
    return total + latest.started.filter((run) => run.state === "failed").length + latest.needsAttention.length;
  }, 0);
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
