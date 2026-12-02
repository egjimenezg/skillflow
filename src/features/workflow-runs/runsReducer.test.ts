import { describe, expect, it } from "vitest";

import type { PullRequestKey } from "../workflows/types";
import { workflowRunsReducer, type WorkflowRunsState } from "./runsReducer";
import type { Finding, WorkflowRun } from "./types";

const pullRequestKey: PullRequestKey = "octo/app#7";

const finding: Finding = {
  id: "run-1:review:0",
  nodeId: "review",
  skillName: "code-review",
  severity: "minor",
  category: "correctness",
  title: "Off by one",
  explanation: "The loop skips the last item.",
  file: "src/loop.ts",
  line: 3,
  suggestedChange: null,
};

function stateWithRun(overrides: Partial<WorkflowRun> = {}): WorkflowRunsState {
  return {
    [pullRequestKey]: {
      id: "run-1",
      pullRequestKey,
      startedAt: "2026-12-02T10:00:00Z",
      finishedAt: null,
      steps: [{ nodeId: "review", skillName: "code-review", kind: "review", status: "running", summary: null }],
      findings: [],
      reviews: {},
      ...overrides,
    },
  };
}

function reviewOf(state: WorkflowRunsState) {
  return state[pullRequestKey]?.reviews[finding.id];
}

describe("workflowRunsReducer", () => {
  it("adds a finished step's findings as pending reviews", () => {
    const state = workflowRunsReducer(stateWithRun(), {
      type: "runProgressed",
      pullRequestKey,
      runId: "run-1",
      event: { type: "stepFinished", nodeId: "review", status: "succeeded", summary: "1 finding", findings: [finding] },
    });

    expect({
      step: state[pullRequestKey]?.steps[0],
      findings: state[pullRequestKey]?.findings,
      review: reviewOf(state),
    }).toEqual({
      step: { nodeId: "review", skillName: "code-review", kind: "review", status: "succeeded", summary: "1 finding" },
      findings: [finding],
      review: { decision: "pending", addressInNextUpdate: false },
    });
  });

  it("ignores events from a run that has been replaced", () => {
    const state = stateWithRun();

    const next = workflowRunsReducer(state, {
      type: "runProgressed",
      pullRequestKey,
      runId: "an-older-run",
      event: { type: "runFinished", finishedAt: "2026-12-02T10:01:00Z" },
    });

    expect(next).toBe(state);
  });

  it("queues an accepted finding for the next update", () => {
    const state = workflowRunsReducer(stateWithRun({ findings: [finding] }), {
      type: "findingsDecided", pullRequestKey, findingIds: [finding.id], decision: "accepted",
    });

    expect(reviewOf(state)).toEqual({ decision: "accepted", addressInNextUpdate: true });
  });

  it("keeps a deferred finding accepted", () => {
    let state = workflowRunsReducer(stateWithRun({ findings: [finding] }), {
      type: "findingsDecided", pullRequestKey, findingIds: [finding.id], decision: "accepted",
    });
    state = workflowRunsReducer(state, {
      type: "findingScheduled", pullRequestKey, findingId: finding.id, addressInNextUpdate: false,
    });

    expect(reviewOf(state)).toEqual({ decision: "accepted", addressInNextUpdate: false });
  });

  it("does not schedule a finding that is not accepted", () => {
    const state = workflowRunsReducer(
      stateWithRun({ findings: [finding], reviews: { [finding.id]: { decision: "rejected", addressInNextUpdate: false } } }),
      { type: "findingScheduled", pullRequestKey, findingId: finding.id, addressInNextUpdate: true },
    );

    expect(reviewOf(state)).toEqual({ decision: "rejected", addressInNextUpdate: false });
  });

  it("unschedules a finding when it is rejected", () => {
    const state = workflowRunsReducer(
      stateWithRun({ findings: [finding], reviews: { [finding.id]: { decision: "accepted", addressInNextUpdate: true } } }),
      { type: "findingsDecided", pullRequestKey, findingIds: [finding.id], decision: "rejected" },
    );

    expect(reviewOf(state)).toEqual({ decision: "rejected", addressInNextUpdate: false });
  });
});
