import { describe, expect, it } from "vitest";

import type { AlreadyRan, Watch, WatchCheck } from "../types";
import { checkOutcome, failuresToSee, sinceLastRun, slotUsage, watchedPullRequests } from "./watchSummaries";

function check(overrides: Partial<WatchCheck> = {}): WatchCheck {
  return {
    id: "c1", trigger: "scheduled", startedAt: "2026-12-07T15:00:00Z", finishedAt: "2026-12-07T15:20:00Z",
    error: null, waitingOnReview: 7, started: [], alreadyRan: [], notStarted: [], needsAttention: [], leftForNextCheck: 0, templateReviews: true, ...overrides,
  };
}

function started(number: number, startedAt: string | null, state: WatchCheck["started"][number]["state"] = "succeeded") {
  return { number, title: `PR ${number}`, url: "", runId: `r${number}`, state, startedAt, error: null, attempt: 1, reviewSince: null };
}

function alreadyRan(number: number, ranAtSha: string | null, headSha: string | null): AlreadyRan {
  return {
    number, title: `PR ${number}`, url: `https://github.com/octo/app/pull/${number}`, finishedAt: "2026-12-01T00:00:00Z", startedBy: "watch",
    ranAtSha, headSha,
  };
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
        alreadyRan: [alreadyRan(3, "aaa", "aaa"), alreadyRan(5, "aaa", "bbb")],
        leftForNextCheck: 4,
      })),
      checkOutcome(check({ waitingOnReview: 0 })),
      checkOutcome(check({ waitingOnReview: null, error: "GitHub denied this request." })),
      checkOutcome(check({ waitingOnReview: null, finishedAt: null })),
    ]).toEqual([
      "Found 7 waiting on your review · started 2 · skipped 2 already ran (1 with new commits) · 4 left for the next check",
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
  it("counts running, queued and asking watch runs across every watch and check", () => {
    const first = watch("a", [check({
      started: [started(1, "x", "running"), started(2, null, "queued"), started(3, "x"), started(6, "x", "needsInput")],
    })]);
    const second = watch("b", [check({ started: [started(4, null, "queued")] }), check({ started: [started(5, "x", "running")] })]);

    expect(slotUsage([first, second])).toEqual({ running: 2, waiting: 2, asking: 1 });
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

describe("sinceLastRun", () => {
  it("tells whether a pull request got new commits since it ran, and whether the template can review it again", () => {
    expect({
      unchanged: sinceLastRun(alreadyRan(3, "aaa", "aaa"), check()),
      reviewable: sinceLastRun(alreadyRan(5, "aaa", "bbb"), check()),
      withoutReviewStep: sinceLastRun(alreadyRan(5, "aaa", "bbb"), check({ templateReviews: false })),
      savedBeforeCommitsWereKept: sinceLastRun(alreadyRan(7, null, null), check()),
    }).toEqual({
      unchanged: { kind: "unchanged" },
      reviewable: {
        kind: "newCommits", ranAtSha: "aaa", headSha: "bbb", canReviewAgain: true,
        changesUrl: "https://github.com/octo/app/pull/5/files/aaa..bbb",
      },
      withoutReviewStep: {
        kind: "newCommits", ranAtSha: "aaa", headSha: "bbb", canReviewAgain: false,
        changesUrl: "https://github.com/octo/app/pull/5/files/aaa..bbb",
      },
      savedBeforeCommitsWereKept: { kind: "unknown" },
    });
  });
});
