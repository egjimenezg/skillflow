import type { WorkflowRunsState } from "../../workflow-runs/runsReducer";
import type { RunStep, WorkflowRun } from "../../workflow-runs/types";
import type { PullRequestKey } from "../../workflows/types";
import type { WatchRunState, WatchStartedRun } from "../types";

/** What a watch run's row shows, from Rust's saved state and the run itself while the screen has it. */
export type WatchRunProgress = {
  state: WatchRunState;
  /** The run, with its steps, while the runs state still holds it. */
  run: WorkflowRun | null;
  /** Why the steps aren't shown for a run that started, if they aren't. */
  noDetails: string | null;
  /** The step waiting for the user's answer, while the screen has the run. */
  asking: RunStep | null;
  /** The step running now, counted from 1. */
  current: { step: RunStep; number: number; total: number } | null;
  /** Once it succeeded and the screen still has it. */
  findingCount: number | null;
  /** Exactly as reported. */
  error: string | null;
};

/** How a finished run ended, from its own events. */
function outcome(run: WorkflowRun): WatchRunState {
  if (run.error) return "failed";
  if (run.steps.some((step) => step.status === "cancelled")) return "cancelled";
  if (run.steps.some((step) => step.status === "failed")) return "failed";
  return "succeeded";
}

/**
 * Joins a run a check started with its live state. Rust saves each run's
 * state, so that's what shows after a restart; the steps, their timing and
 * the findings come from the runs state, which keeps only the latest run of
 * each pull request and only while Skillflow is open.
 */
export function watchRunProgress(started: WatchStartedRun, repository: string, runs: WorkflowRunsState): WatchRunProgress {
  const latest = runs[`${repository}#${started.number}` as PullRequestKey];
  const run = latest?.id === started.runId ? latest : null;
  const asking = run?.steps.find((step) => step.status === "needsInput") ?? null;
  const unfinished = started.state === "running" || started.state === "queued" || started.state === "needsInput";
  let state = started.state;
  if (run?.finishedAt && unfinished) state = outcome(run);
  else if (run && unfinished) state = asking ? "needsInput" : "running";
  const runningIndex = run ? run.steps.findIndex((step) => step.status === "running") : -1;

  let noDetails: string | null = null;
  if (!run && state !== "queued" && state !== "needsInput") {
    noDetails = latest ? "A newer run of this pull request replaced it." : "Step details are only kept while Skillflow is open.";
  }

  return {
    state,
    run,
    noDetails,
    asking,
    current: run && runningIndex >= 0 ? { step: run.steps[runningIndex], number: runningIndex + 1, total: run.steps.length } : null,
    findingCount: run && state === "succeeded" ? run.findings.length : null,
    error: started.error ?? run?.error ?? null,
  };
}
