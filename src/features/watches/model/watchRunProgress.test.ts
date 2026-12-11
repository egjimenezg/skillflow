import { describe, expect, it } from "vitest";

import { newRun } from "../../workflow-runs/runsReducer";
import type { WorkflowRun } from "../../workflow-runs/types";
import type { PullRequestKey } from "../../workflows/types";
import type { WatchStartedRun } from "../types";
import { watchRunProgress } from "./watchRunProgress";

const key = "octo/app#7" as PullRequestKey;

function started(overrides: Partial<WatchStartedRun> = {}): WatchStartedRun {
  return { number: 7, title: "Fix totals", url: "", runId: "r1", state: "running", startedAt: "2026-12-07T15:00:00Z", error: null, attempt: 1, reviewSince: null, ...overrides };
}

function liveRun(id: string, change: (run: WorkflowRun) => WorkflowRun = (run) => run): WorkflowRun {
  return change(newRun({
    id,
    pullRequestKey: key,
    steps: [
      { nodeId: "a", skillName: "format", kind: "transform" },
      { nodeId: "b", skillName: "code-review", kind: "review" },
    ],
  }));
}

describe("watchRunProgress", () => {
  it("names the step running now", () => {
    const run = liveRun("r1", (run) => ({
      ...run,
      steps: [{ ...run.steps[0], status: "succeeded" }, { ...run.steps[1], status: "running" }],
    }));

    const progress = watchRunProgress(started(), "octo/app", { [key]: run });

    expect({ state: progress.state, step: progress.current?.step.skillName, number: progress.current?.number, total: progress.current?.total, noDetails: progress.noDetails })
      .toEqual({ state: "running", step: "code-review", number: 2, total: 2, noDetails: null });
  });

  it("shows a run waiting for an answer as soon as its step asks, and running again once answered", () => {
    const asked = { questions: [{ question: "Which release?", header: null, options: [], multiSelect: false }], message: "" };
    const asking = liveRun("r1", (run) => ({ ...run, steps: [{ ...run.steps[0], status: "needsInput", asked }, run.steps[1]] }));
    const answered = liveRun("r1", (run) => ({ ...run, steps: [{ ...run.steps[0], status: "running" }, run.steps[1]] }));

    const waiting = watchRunProgress(started(), "octo/app", { [key]: asking });
    const resumed = watchRunProgress(started({ state: "needsInput" }), "octo/app", { [key]: answered });

    expect([waiting.state, waiting.asking?.skillName, resumed.state, resumed.asking])
      .toEqual(["needsInput", "format", "running", null]);
  });

  it("counts findings once the run finishes, before Rust's saved state catches up", () => {
    const run = liveRun("r1", (run) => ({
      ...run,
      finishedAt: "2026-12-07T15:10:00Z",
      steps: run.steps.map((step) => ({ ...step, status: "succeeded" })),
      findings: [{ id: "f1" }, { id: "f2" }] as WorkflowRun["findings"],
    }));

    const progress = watchRunProgress(started(), "octo/app", { [key]: run });

    expect({ state: progress.state, findingCount: progress.findingCount }).toEqual({ state: "succeeded", findingCount: 2 });
  });

  it("says why it can't show the steps", () => {
    expect([
      watchRunProgress(started({ state: "succeeded" }), "octo/app", {}).noDetails,
      watchRunProgress(started(), "octo/app", { [key]: liveRun("a newer run") }).noDetails,
      watchRunProgress(started({ state: "queued", startedAt: null }), "octo/app", {}).noDetails,
    ]).toEqual([
      "Step details are only kept while Skillflow is open.",
      "A newer run of this pull request replaced it.",
      null,
    ]);
  });

  it("shows Rust's error exactly as reported", () => {
    const error = "Stopped because code-review failed: claude exited with status 1";

    expect(watchRunProgress(started({ state: "failed", error }), "octo/app", {}).error).toBe(error);
  });
});
