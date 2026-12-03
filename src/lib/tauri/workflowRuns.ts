import { Channel, invoke } from "@tauri-apps/api/core";

import type { RunEvent, RunRequest } from "./types";

/**
 * Starts a workflow run in Rust. Resolves once the run is under way; its
 * progress arrives through `onEvent`, ending with a `runFinished` event.
 * Rejects only when the run can't start (invalid request, a run already in
 * progress for the pull request, a disconnected account).
 */
export async function startWorkflowRun(request: RunRequest, onEvent: (event: RunEvent) => void): Promise<void> {
  const channel = new Channel<RunEvent>();
  channel.onmessage = onEvent;
  return invoke("start_workflow_run", { request, onEvent: channel });
}

/** Interrupts the run's current step. The run still ends with `runFinished`. */
export async function cancelWorkflowRun(runId: string): Promise<void> {
  return invoke("cancel_workflow_run", { runId });
}
