import { describe, expect, it } from "vitest";

import type { Watch, WatchCheck } from "../types";
import { checkOutcome, failuresToSee, slotUsage, watchedPullRequests } from "./watchSummaries";

function check(overrides: Partial<WatchCheck> = {}): WatchCheck {
  return {
    id: "c1", trigger: "scheduled", startedAt: "2026-12-07T15:00:00Z", finishedAt: "2026-12-07T15:20:00Z",
    error: null, waitingOnReview: 7, started: [], alreadyRan: [], notStarted: [], needsAttention: [], leftForNextCheck: 0, ...overrides,
  };
}

function started(number: number, startedAt: string | null, state: WatchCheck["started"][number]["state"] = "succeeded") {
  return { number, title: `PR ${number}`, url: "", runId: `r${number}`, state, startedAt, error: null, attempt: 1 };
}

function watch(id: string, checks: WatchCheck[]): Watch {
  return {
    id, accountId: 1, accountLogin: "you", repository: "octo/app", enabled: true,
    schedule: { kind: "manual" }, templateId: "t", batchSize: 3, pickAgain: [], lastHandledSlot: null,
    checks, nextCheck: null, checking: false, templateName: "Review", worstCaseCostUsd: 30,
  };
}

describe("checkOutcome", () => {
  it("counts what the check started, skipped and left", () => {
    expect([
      checkOutcome(check({
        started: [started(1, null), started(2, null)],
        alreadyRan: [{ number: 3, title: "", url: "", finishedAt: "2026-12-01T00:00:00Z", startedBy: "you" }],
        leftForNextCheck: 4,
      })),
      checkOutcome(check({ waitingOnReview: 0 })),
      checkOutcome(check({ waitingOnReview: null, error: "GitHub denied this request." })),
      checkOutcome(check({ waitingOnReview: null, finishedAt: null })),
    ]).toEqual([
      "Found 7 waiting on your review · started 2 · skipped 1 already ran · 4 left for the next check",
      "Nothing waiting on your review",
      "Didn't reach GitHub",
      "Searching GitHub…",
    ]);
  });
});

describe("watchedPullRequests", () => {
  it("keeps each pull request's latest watch run, falling back to its check's start", () => {
    const older = check({ id: "old", startedAt: "2026-12-04T15:00:00Z", started: [started(1, "2026-12-04T15:01:00Z"), started(2, null)] });
    const newer = check({ id: "new", startedAt: "2026-12-07T15:00:00Z", started: [started(1, "2026-12-07T15:02:00Z", "running")] });

    const latest = watchedPullRequests([watch("w", [newer, older])]);

    expect(Object.fromEntries([...latest].map(([key, run]) => [key, { startedAt: run.startedAt, state: run.state }]))).toEqual({
      "octo/app#1": { startedAt: "2026-12-07T15:02:00Z", state: "running" },
      "octo/app#2": { startedAt: "2026-12-04T15:00:00Z", state: "succeeded" },
    });
  });
});

describe("slotUsage", () => {
  it("counts running and queued watch runs across every watch and check", () => {
    const first = watch("a", [check({ started: [started(1, "x", "running"), started(2, null, "queued"), started(3, "x")] })]);
    const second = watch("b", [check({ started: [started(4, null, "queued")] }), check({ started: [started(5, "x", "running")] })]);

    expect(slotUsage([first, second])).toEqual({ running: 2, waiting: 2 });
  });
});

describe("failuresToSee", () => {
  it("counts failed runs and pull requests needing attention in each watch's latest check only", () => {
    const attention = { number: 9, title: "", url: "", headSha: "abc", failures: 2, lastFailedAt: "2026-12-07T15:00:00Z", lastError: "boom" };
    const latest = check({ started: [started(1, "x", "failed"), started(2, "x")], needsAttention: [attention] });
    const older = check({ started: [started(3, "x", "failed")] });

    expect(failuresToSee([watch("a", [latest, older]), watch("b", [])])).toBe(2);
  });
});
