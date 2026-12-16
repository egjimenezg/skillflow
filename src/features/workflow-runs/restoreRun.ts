import { applyApplicationEvent, applyRunEvent } from "./runsReducer";
import type { WorkflowRun } from "./types";

/**
 * A saved run as it stands after a restart. The Claude Code sessions stopped
 * with Skillflow, so whatever was still going is closed with that reason, and
 * everything already finished, its findings and their triage, stays.
 *
 * @param savedAt - When the run last changed, which is when an unfinished one stopped.
 * @param activeIds - What Rust still has going, which is only the case when
 * the window was reloaded. A watch's run keeps reporting then; anything else
 * reported to the window that is gone.
 */
export function restoreRun(saved: WorkflowRun, savedAt: string, activeIds: ReadonlySet<string>): WorkflowRun {
  const stopped = (id: string) => activeIds.has(id) ? "Skillflow's window was reloaded" : "Skillflow closed";
  // Runs saved before reviews could approve or request changes have no record of one.
  let run: WorkflowRun = { ...saved, lastPublishedReview: saved.lastPublishedReview ?? null };

  if (!run.finishedAt && !(run.startedByWatch && activeIds.has(run.id))) {
    const asking = run.steps.some((step) => step.status === "needsInput");
    const reason = stopped(run.id);
    run = applyRunEvent({
      ...run,
      steps: run.steps.map((step) => {
        if (step.status !== "running" && step.status !== "needsInput") return step;
        const summary = step.status === "running"
          ? `${reason} before this step finished.`
          : `${reason} while this step was waiting for your answer.`;
        return { ...step, status: "failed", asked: null, summary, finishedAt: savedAt };
      }),
    }, {
      type: "runFinished",
      error: asking ? `${reason} while this run was waiting for your answer.` : `${reason} before this run finished.`,
    }, savedAt);
  }

  if (run.application?.status === "running") {
    run = applyApplicationEvent(run, {
      type: "finished", status: "failed", results: [], changes: null, costUsd: null,
      summary: `${stopped(run.application.id)} before Claude Code finished. The checkout may hold part of its edits.`,
    }, savedAt);
  }

  const checks = Object.entries(run.checks).map(([findingId, check]) => [
    findingId,
    check.status === "running"
      ? { ...check, status: "failed", error: `${stopped(check.id)} before this double-check finished.` }
      : check,
  ]);
  return { ...run, checks: Object.fromEntries(checks) };
}
