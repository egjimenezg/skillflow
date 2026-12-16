import { describe, expect, it } from "vitest";

import type { PullRequestKey } from "../workflows/types";
import {
  ACTIVITY_LIMIT, checkoutSha, plannedFindings, totalCostUsd, workflowRunsReducer, type WorkflowRunsState,
} from "./runsReducer";
import type { ApplicationEvent, DoubleCheck, Finding, FindingApplication, RunEvent, RunStep, WorkflowRun } from "./types";

const pullRequestKey: PullRequestKey = "octo/app#7";

const finding: Finding = {
  id: "run-1:review:0",
  nodeId: "review",
  skillName: "code-review",
  severity: "minor",
  label: null,
  category: "correctness",
  title: "Off by one",
  explanation: "The loop skips the last item.",
  file: "src/loop.ts",
  line: 3,
  suggestedChange: null,
  trace: [],
};

const receivedAt = "2026-12-02T10:01:00Z";

function step(nodeId: string, overrides: Partial<RunStep> = {}): RunStep {
  return {
    nodeId, skillName: nodeId, kind: "review", status: "waiting",
    summary: null, sessionId: null, activity: [], costUsd: null, asked: null, verdict: null, startedAt: null, finishedAt: null,
    ...overrides,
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
      application: null,
      lastPush: null,
      publishedIn: {},
      lastPublishedReview: null,
      checks: {},
      startedByWatch: null,
      ...overrides,
    },
  };
}

function progress(state: WorkflowRunsState, event: RunEvent, runId = "run-1") {
  return workflowRunsReducer(state, { type: "runProgressed", pullRequestKey, runId, event, receivedAt });
}

const secondFinding: Finding = { ...finding, id: "run-1:review:1", title: "Unused import", line: 9 };

function application(overrides: Partial<FindingApplication> = {}): FindingApplication {
  return {
    id: "apply-1", startedAt: receivedAt, finishedAt: null, status: "running", statusMessage: "Starting…",
    findingIds: [finding.id, secondFinding.id], sessionId: null, activity: [], summary: null, results: {},
    changes: null, costUsd: null, pushed: null, ...overrides,
  };
}

/** A finished run with two findings, both accepted and queued, being applied. */
function stateBeingApplied(): WorkflowRunsState {
  const toFix = { decision: "accepted", plan: "fix" } as const;
  return stateWithRun({
    finishedAt: receivedAt,
    findings: [finding, secondFinding],
    reviews: { [finding.id]: toFix, [secondFinding.id]: toFix },
    application: application(),
  });
}

function applicationProgress(state: WorkflowRunsState, event: ApplicationEvent, applicationId = "apply-1") {
  return workflowRunsReducer(state, { type: "applicationProgressed", pullRequestKey, applicationId, event, receivedAt });
}

function reviewOf(state: WorkflowRunsState) {
  return state[pullRequestKey]?.reviews[finding.id];
}

describe("workflowRunsReducer", () => {
  it("adds a finished step's findings as pending reviews, and keeps its verdict", () => {
    const verdict = { decision: "comment", reason: "1 minor finding or nit, none blocking.", fromSkill: false } as const;
    const state = progress(stateWithRun(), {
      type: "stepFinished", nodeId: "review", status: "succeeded", summary: "1 finding", findings: [finding], verdict, costUsd: 0.2,
    });

    expect({
      step: state[pullRequestKey]?.steps[0],
      findings: state[pullRequestKey]?.findings,
      review: reviewOf(state),
    }).toEqual({
      step: step("review", { skillName: "code-review", status: "succeeded", summary: "1 finding", verdict, costUsd: 0.2, finishedAt: receivedAt }),
      findings: [finding],
      review: { decision: "pending", plan: "later" },
    });
  });

  it("times each step from the events the screen receives", () => {
    const waiting = stateWithRun({ steps: [step("review", { skillName: "code-review" })] });

    const running = progress(waiting, { type: "stepStarted", nodeId: "review" });
    const finished = progress(running, {
      type: "stepFinished", nodeId: "review", status: "succeeded", summary: "", costUsd: 0.4, findings: [], verdict: null,
    });

    expect([running[pullRequestKey]?.steps[0].startedAt, finished[pullRequestKey]?.steps[0].finishedAt]).toEqual([receivedAt, receivedAt]);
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

    expect(reviewOf(state)).toEqual({ decision: "accepted", plan: "fix" });
  });

  it("keeps a finding planned for later accepted", () => {
    let state = workflowRunsReducer(stateWithRun({ findings: [finding] }), {
      type: "findingsDecided", pullRequestKey, findingIds: [finding.id], decision: "accepted",
    });
    state = workflowRunsReducer(state, {
      type: "findingPlanned", pullRequestKey, findingId: finding.id, plan: "later",
    });

    expect(reviewOf(state)).toEqual({ decision: "accepted", plan: "later" });
  });

  it("does not plan a finding that is not accepted", () => {
    const state = workflowRunsReducer(
      stateWithRun({ findings: [finding], reviews: { [finding.id]: { decision: "rejected", plan: "later" } } }),
      { type: "findingPlanned", pullRequestKey, findingId: finding.id, plan: "comment" },
    );

    expect(reviewOf(state)).toEqual({ decision: "rejected", plan: "later" });
  });

  it("drops a finding's plan when it is rejected", () => {
    const state = workflowRunsReducer(
      stateWithRun({ findings: [finding], reviews: { [finding.id]: { decision: "accepted", plan: "comment" } } }),
      { type: "findingsDecided", pullRequestKey, findingIds: [finding.id], decision: "rejected" },
    );

    expect(reviewOf(state)).toEqual({ decision: "rejected", plan: "later" });
  });

  it("marks published findings, takes them out of the comment plan and keeps what the review told GitHub", () => {
    const state = workflowRunsReducer(
      stateWithRun({
        findings: [finding, secondFinding],
        reviews: { [finding.id]: { decision: "accepted", plan: "comment" }, [secondFinding.id]: { decision: "accepted", plan: "comment" } },
      }),
      {
        type: "reviewPublished", pullRequestKey, runId: "run-1", publishedAt: "2026-12-02T11:00:00Z",
        review: { findingIds: [finding.id], url: "https://github.com/octo/app/pull/7#pullrequestreview-1", decision: "requestChanges" },
      },
    );
    const run = state[pullRequestKey]!;

    expect({
      publishedIn: run.publishedIn,
      toComment: plannedFindings(run, "comment").map((each) => each.id),
      lastPublishedReview: run.lastPublishedReview,
    }).toEqual({
      publishedIn: { [finding.id]: "https://github.com/octo/app/pull/7#pullrequestreview-1" },
      toComment: [secondFinding.id],
      lastPublishedReview: {
        decision: "requestChanges", url: "https://github.com/octo/app/pull/7#pullrequestreview-1", publishedAt: "2026-12-02T11:00:00Z",
      },
    });
  });

  it("accepts findings published straight from the list, whatever their triage was", () => {
    const state = workflowRunsReducer(
      stateWithRun({
        findings: [finding, secondFinding],
        reviews: { [finding.id]: { decision: "pending", plan: "later" }, [secondFinding.id]: { decision: "rejected", plan: "later" } },
      }),
      {
        type: "reviewPublished", pullRequestKey, runId: "run-1", publishedAt: "2026-12-02T11:00:00Z",
        review: { findingIds: [finding.id, secondFinding.id], url: "https://github.com/octo/app/pull/7#pullrequestreview-2", decision: "comment" },
      },
    );

    expect(state[pullRequestKey]!.reviews).toEqual({
      [finding.id]: { decision: "accepted", plan: "later" },
      [secondFinding.id]: { decision: "accepted", plan: "later" },
    });
  });

  it("keeps a drawn diagram with its finding, and drops one for a run that was replaced", () => {
    const diagram = { nodes: [], edges: [] };
    const state = stateWithRun({ findings: [finding, secondFinding] });
    const drawn = workflowRunsReducer(state, { type: "findingExplained", pullRequestKey, runId: "run-1", findingId: finding.id, diagram });
    const late = workflowRunsReducer(state, { type: "findingExplained", pullRequestKey, runId: "an-older-run", findingId: finding.id, diagram });

    expect({
      drawn: drawn[pullRequestKey]!.findings.map((each) => each.diagram ?? null),
      late: late[pullRequestKey]!.findings.map((each) => each.diagram ?? null),
    }).toEqual({ drawn: [diagram, null], late: [null, null] });
  });

  it("moves the checkout to a pushed commit", () => {
    const commit = { commitSha: "b".repeat(40), url: "https://github.com/octo/app/commit/bbb" };
    const state = workflowRunsReducer(
      { [pullRequestKey]: { ...stateBeingApplied()[pullRequestKey]!, headSha: "a".repeat(40) } },
      { type: "checkoutPushed", pullRequestKey, runId: "run-1", commit },
    );
    const run = state[pullRequestKey]!;

    expect({ checkout: checkoutSha(run), pushed: run.application?.pushed, reviewedOn: run.headSha }).toEqual({
      checkout: "b".repeat(40),
      pushed: commit,
      reviewedOn: "a".repeat(40),
    });
  });

  it("takes addressed findings out of the fix plan and keeps the rest planned", () => {
    const state = applicationProgress(stateBeingApplied(), {
      type: "finished",
      status: "succeeded",
      summary: "Addressed 1 of 2 findings.",
      results: [
        { findingId: finding.id, addressed: true, note: "Fixed the bound." },
        { findingId: secondFinding.id, addressed: false, note: "Still used in tests." },
      ],
      changes: "diff --git a/src/loop.ts b/src/loop.ts",
      costUsd: 0.4,
    });
    const run = state[pullRequestKey]!;

    expect({
      status: run.application?.status,
      finishedAt: run.application?.finishedAt,
      changes: run.application?.changes,
      reviews: run.reviews,
      toFix: plannedFindings(run, "fix").map((each) => each.id),
      cost: totalCostUsd(run),
    }).toEqual({
      status: "succeeded",
      finishedAt: receivedAt,
      changes: "diff --git a/src/loop.ts b/src/loop.ts",
      reviews: {
        [finding.id]: { decision: "accepted", plan: "later" },
        [secondFinding.id]: { decision: "accepted", plan: "fix" },
      },
      toFix: [secondFinding.id],
      cost: 0.4,
    });
  });

  it("ignores events from an application that has been replaced", () => {
    const state = stateBeingApplied();

    const next = applicationProgress(state, { type: "activity", text: "Edit src/loop.ts" }, "an-older-application");

    expect(next).toBe(state);
  });

  it("keeps an application's session and latest activity", () => {
    let state = applicationProgress(stateBeingApplied(), { type: "session", sessionId: "s-9" });
    state = applicationProgress(state, { type: "activity", text: "Edit src/loop.ts" });

    expect({
      sessionId: state[pullRequestKey]?.application?.sessionId,
      activity: state[pullRequestKey]?.application?.activity,
    }).toEqual({ sessionId: "s-9", activity: ["Edit src/loop.ts"] });
  });
});

describe("double-checks", () => {
  const ids = { pullRequestKey, findingId: finding.id, checkId: "check-1" };
  const result: DoubleCheck = { verdict: "refuted", reasoning: "The caller checks first.", evidence: [], costUsd: 0.5, tokens: null };
  const checker = { agent: "codex", model: "gpt-sol", effort: "high" } as const;

  function started() {
    return workflowRunsReducer(stateWithRun({ findings: [finding] }), { type: "checkStarted", runId: "run-1", checker, ...ids });
  }

  it("follows a check from its start to its result, and counts what it cost", () => {
    const busy = workflowRunsReducer(started(), { type: "checkActivity", text: "Read src/loop.ts", ...ids });
    const done = workflowRunsReducer(busy, { type: "checkFinished", outcome: { result }, ...ids });

    expect({
      busy: busy[pullRequestKey]?.checks[finding.id],
      done: done[pullRequestKey]?.checks[finding.id],
      cost: totalCostUsd(done[pullRequestKey]!),
    }).toEqual({
      busy: { id: "check-1", checker, status: "running", activity: ["Read src/loop.ts"], result: null, error: null },
      done: { id: "check-1", checker, status: "done", activity: ["Read src/loop.ts"], result, error: null },
      cost: 0.5,
    });
  });

  it("keeps why a check gave no answer", () => {
    const failed = workflowRunsReducer(started(), { type: "checkFinished", outcome: { error: "The double-check was cancelled." }, ...ids });

    expect(failed[pullRequestKey]?.checks[finding.id]).toEqual({
      id: "check-1", checker, status: "failed", activity: [], result: null, error: "The double-check was cancelled.",
    });
  });

  it("ignores a check that was replaced by a newer one, or that belongs to an older run", () => {
    const state = started();

    expect({
      replaced: workflowRunsReducer(state, { type: "checkFinished", outcome: { result }, ...ids, checkId: "check-0" }),
      olderRun: workflowRunsReducer(state, { type: "checkStarted", runId: "run-0", checker, ...ids, checkId: "check-2" }),
    }).toEqual({ replaced: state, olderRun: state });
  });
});
