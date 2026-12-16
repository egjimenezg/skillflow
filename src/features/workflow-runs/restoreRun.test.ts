import { describe, expect, it } from "vitest";

import { restoreRun } from "./restoreRun";
import { applyRunEvent, newRun, reviewFor } from "./runsReducer";
import type { Finding, FindingApplication, FindingCheck, WorkflowRun } from "./types";

const savedAt = "2026-01-02T10:00:00.000Z";
const nothingActive = new Set<string>();
const finding: Finding = {
  id: "f1", nodeId: "n1", skillName: "review", severity: "important", category: "bug", label: null, title: "Divides by zero",
  explanation: "", file: "stats.py", line: 2, suggestedChange: null, trace: [],
} as Finding;

/** A run whose first step found something and whose second is going. */
function midway(startedByWatch: WorkflowRun["startedByWatch"] = null): WorkflowRun {
  const started = newRun({
    id: "run-1", pullRequestKey: "octo/app#1", startedByWatch,
    steps: ["n1", "n2", "n3"].map((nodeId) => ({ nodeId, skillName: nodeId, kind: "review" as const })),
  });
  const events = [
    { type: "stepStarted", nodeId: "n1" },
    { type: "stepFinished", nodeId: "n1", status: "succeeded", summary: "1 finding", findings: [finding], verdict: null, costUsd: 0.2 },
    { type: "stepStarted", nodeId: "n2" },
  ] as const;
  return events.reduce((run, event) => applyRunEvent(run, event as never, "2026-01-02T09:00:00.000Z"), started);
}

describe("restoreRun", () => {
  it("leaves a finished run and its triage as they were", () => {
    const finished = {
      ...applyRunEvent(midway(), { type: "runFinished", error: null }, "2026-01-02T09:30:00.000Z"),
      reviews: { f1: reviewFor("accepted") },
    };

    expect(restoreRun(finished, savedAt, nothingActive)).toEqual(finished);
  });

  it("gives a run saved before reviews could approve no published decision", () => {
    const finished = applyRunEvent(midway(), { type: "runFinished", error: null }, "2026-01-02T09:30:00.000Z");
    const { lastPublishedReview: _left, ...savedEarlier } = finished;

    expect(restoreRun(savedEarlier as WorkflowRun, savedAt, nothingActive)).toEqual(finished);
  });

  it("closes a run Skillflow closed on, keeping what finished", () => {
    const restored = restoreRun({ ...midway(), reviews: { f1: reviewFor("accepted") } }, savedAt, nothingActive);

    expect({
      finishedAt: restored.finishedAt,
      error: restored.error,
      steps: restored.steps.map(({ status, summary }) => ({ status, summary })),
      findings: restored.findings,
      reviews: restored.reviews,
    }).toEqual({
      finishedAt: savedAt,
      error: "Skillflow closed before this run finished.",
      steps: [
        { status: "succeeded", summary: "1 finding" },
        { status: "failed", summary: "Skillflow closed before this step finished." },
        { status: "skipped", summary: null },
      ],
      findings: [finding],
      reviews: { f1: reviewFor("accepted") },
    });
  });

  it("says when a step was waiting for an answer", () => {
    const asking = applyRunEvent(midway(), { type: "stepNeedsInput", nodeId: "n2", questions: [], message: "Which one?", costUsd: 0.1 } as never, savedAt);
    const restored = restoreRun(asking, savedAt, nothingActive);

    expect({ error: restored.error, status: restored.steps[1].status, asked: restored.steps[1].asked }).toEqual({
      error: "Skillflow closed while this run was waiting for your answer.", status: "failed", asked: null,
    });
  });

  it("after a window reload, keeps a watch's run going and closes the user's, whose progress is lost", () => {
    const active = new Set(["run-1"]);
    const watched = midway({ watchId: "w1", templateName: "Review" });

    expect({
      watched: restoreRun(watched, savedAt, active),
      own: restoreRun(midway(), savedAt, active).error,
    }).toEqual({
      watched,
      own: "Skillflow's window was reloaded before this run finished.",
    });
  });

  it("closes an application and a double-check that were going", () => {
    const run: WorkflowRun = {
      ...applyRunEvent(midway(), { type: "runFinished", error: null }, savedAt),
      reviews: { f1: reviewFor("accepted") },
      application: { id: "a1", status: "running", findingIds: ["f1"], results: {}, pushed: null } as unknown as FindingApplication,
      checks: { f1: { id: "c1", status: "running", activity: [], result: null, error: null } as unknown as FindingCheck },
    };
    const restored = restoreRun(run, savedAt, nothingActive);

    expect({
      application: { status: restored.application?.status, summary: restored.application?.summary },
      stillPlanned: restored.reviews.f1,
      check: { status: restored.checks.f1.status, error: restored.checks.f1.error },
    }).toEqual({
      application: { status: "failed", summary: "Skillflow closed before Claude Code finished. The checkout may hold part of its edits." },
      stillPlanned: reviewFor("accepted"),
      check: { status: "failed", error: "Skillflow closed before this double-check finished." },
    });
  });
});
