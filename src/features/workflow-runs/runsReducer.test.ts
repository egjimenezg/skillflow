import { describe, expect, it } from "vitest";

import type { PullRequestKey } from "../workflows/types";
import { ACTIVITY_LIMIT, workflowRunsReducer, type WorkflowRunsState } from "./runsReducer";
import type { Finding, RunEvent, RunStep, WorkflowRun } from "./types";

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

const receivedAt = "2026-12-02T10:01:00Z";

function step(nodeId: string, overrides: Partial<RunStep> = {}): RunStep {
  return {
    nodeId, skillName: nodeId, kind: "review", status: "waiting",
    summary: null, sessionId: null, activity: [], costUsd: null, ...overrides,
  };
}

function stateWithRun(overrides: Partial<WorkflowRun> = {}): WorkflowRunsState {
  return {
    [pullRequestKey]: {
      id: "run-1",
      pullRequestKey,
      startedAt: "2026-12-02T10:00:00Z",
      finishedAt: null,
      statusMessage: null,
      worktreePath: null,
      headSha: null,
      error: null,
      steps: [step("review", { skillName: "code-review", status: "running" })],
      findings: [],
      reviews: {},
      ...overrides,
    },
  };
}

function progress(state: WorkflowRunsState, event: RunEvent, runId = "run-1") {
  return workflowRunsReducer(state, { type: "runProgressed", pullRequestKey, runId, event, receivedAt });
}

function reviewOf(state: WorkflowRunsState) {
  return state[pullRequestKey]?.reviews[finding.id];
}

describe("workflowRunsReducer", () => {
  it("adds a finished step's findings as pending reviews", () => {
    const state = progress(stateWithRun(), {
      type: "stepFinished", nodeId: "review", status: "succeeded", summary: "1 finding", findings: [finding], costUsd: 0.2,
    });

    expect({
      step: state[pullRequestKey]?.steps[0],
      findings: state[pullRequestKey]?.findings,
      review: reviewOf(state),
    }).toEqual({
      step: step("review", { skillName: "code-review", status: "succeeded", summary: "1 finding", costUsd: 0.2 }),
      findings: [finding],
      review: { decision: "pending", addressInNextUpdate: false },
    });
  });

  it("ignores events from a run that has been replaced", () => {
    const state = stateWithRun();

    const next = progress(state, { type: "runFinished", error: null }, "an-older-run");

    expect(next).toBe(state);
  });

  it("records a step's session and keeps only its latest activity", () => {
    let state = progress(stateWithRun(), { type: "stepSession", nodeId: "review", sessionId: "s-1" });
    for (let index = 0; index < ACTIVITY_LIMIT + 2; index++) {
      state = progress(state, { type: "stepActivity", nodeId: "review", text: `line ${index}` });
    }
    const updated = state[pullRequestKey]?.steps[0];

    expect({ sessionId: updated?.sessionId, count: updated?.activity.length, first: updated?.activity[0] })
      .toEqual({ sessionId: "s-1", count: ACTIVITY_LIMIT, first: "line 2" });
  });

  it("marks the steps a stopped run never finished as skipped", () => {
    const state = progress(
      stateWithRun({
        statusMessage: "Running b…",
        steps: [step("a", { status: "failed" }), step("b", { status: "running" }), step("c")],
      }),
      { type: "runFinished", error: "Stopped because a failed." },
    );
    const run = state[pullRequestKey];

    expect({
      finishedAt: run?.finishedAt,
      statusMessage: run?.statusMessage,
      error: run?.error,
      statuses: run?.steps.map((each) => each.status),
    }).toEqual({
      finishedAt: receivedAt,
      statusMessage: null,
      error: "Stopped because a failed.",
      statuses: ["failed", "skipped", "skipped"],
    });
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
