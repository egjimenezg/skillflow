/**
 * Stands in for real skill execution, which does not exist yet.
 *
 * It mirrors the shape the real runner is expected to have: a Rust command that
 * runs each step through Claude Code and streams `RunEvent`s back over a Tauri
 * channel. Replacing this module with a `lib/tauri/workflowRuns.ts` wrapper
 * around that command should not require changes to its callers.
 */
import { mockFindingsFor, mockTransformSummary } from "./mockFindings";
import type { RunEvent, RunStep } from "./types";

const STEP_DURATION_MS = 1100;

export type StopRun = () => void;

/** Runs `steps` one after another, reporting progress through `onEvent`. */
export function startMockRun(runId: string, steps: RunStep[], onEvent: (event: RunEvent) => void): StopRun {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const wait = (milliseconds: number) => new Promise<void>((resolve) => {
    timer = setTimeout(resolve, milliseconds);
  });

  async function run() {
    for (const step of steps) {
      if (stopped) return;
      onEvent({ type: "stepStarted", nodeId: step.nodeId });
      await wait(STEP_DURATION_MS);
      if (stopped) return;

      const findings = step.kind === "review" ? mockFindingsFor(step, runId) : [];
      const summary = step.kind === "review"
        ? `Reported ${findings.length} finding${findings.length === 1 ? "" : "s"}.`
        : mockTransformSummary(step);
      onEvent({ type: "stepFinished", nodeId: step.nodeId, status: "succeeded", summary, findings });
    }
    if (!stopped) onEvent({ type: "runFinished", finishedAt: new Date().toISOString() });
  }

  void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
