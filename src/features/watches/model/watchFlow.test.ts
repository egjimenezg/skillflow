import { describe, expect, it } from "vitest";

import type { AlreadyRan, PickAgain, Watch, WatchCheck } from "../types";
import { watchFlow, type WatchStageId } from "./watchFlow";

function alreadyRan(number: number, ranAtSha: string, headSha: string): AlreadyRan {
  return { number, title: "", url: "", finishedAt: "2026-12-01T00:00:00Z", startedBy: "watch", ranAtSha, headSha };
}

function watchWith(check: Partial<WatchCheck> | null, pickAgain: PickAgain[] = []): Watch {
  const checks: WatchCheck[] = check ? [{
    id: "c1", trigger: "scheduled", startedAt: "2026-12-07T15:00:00Z", finishedAt: "2026-12-07T15:20:00Z", error: null,
    waitingOnReview: 4, started: [], alreadyRan: [], notStarted: [], needsAttention: [], leftForNextCheck: 0, templateReviews: true,
    ...check,
  }] : [];
  return {
    id: "w", accountId: 1, accountLogin: "you", repository: "octo/app", enabled: true, schedule: { kind: "manual" },
    templateId: "t", batchSize: 3, pickAgain, lastHandledSlot: null, checks, nextCheck: null, checking: false,
    templateName: "Review", worstCaseCostUsd: 30,
  };
}

function pullsByStage(watch: Watch) {
  return Object.fromEntries(watchFlow(watch).stages.map((stage) => [stage.id, stage.pullRequests])) as Record<WatchStageId, number[]>;
}

describe("watchFlow", () => {
  it("places each pull request of the latest check on its step", () => {
    const watch = watchWith({
      started: [{ number: 1, title: "", url: "", runId: "r1", state: "running", startedAt: null, error: null, attempt: 1, reviewSince: null }],
      alreadyRan: [alreadyRan(2, "aaa", "aaa"), alreadyRan(3, "aaa", "bbb")],
    }, [{ number: 4, reviewSince: "aaa" }]);

    expect(pullsByStage(watch)).toEqual({
      waiting: [1, 2, 3], run: [1], alreadyRan: [2], needsAttention: [], newCommits: [3], secondReview: [3], pickedAgain: [4],
    });
  });

  it("offers no second review when the template has no review skill", () => {
    const watch = watchWith({ alreadyRan: [alreadyRan(3, "aaa", "bbb")], templateReviews: false });
    const secondReview = watchFlow(watch).stages.find((stage) => stage.id === "secondReview");

    expect(secondReview).toEqual({
      id: "secondReview", title: "No second review", detail: "“Review” has no review skill", pullRequests: [], tone: "idle",
    });
  });

  it("still explains the steps before the first check", () => {
    expect(Object.values(pullsByStage(watchWith(null))).every((pulls) => pulls.length === 0)).toBe(true);
  });
});
