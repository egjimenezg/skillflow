import { useEffect, useState } from "react";

import { commandErrorMessage } from "../../../lib/tauri/github";
import type { ChangesSinceRun, CompletedRun, PullRequest } from "../../../lib/tauri/types";
import { readChangesSinceRun } from "../../../lib/tauri/workflowRuns";
import { pullRequestKey } from "../identity";

/**
 * Reads are kept for the session, by pull request and the two commits, since
 * the changes between two commits never change; a failed read is dropped so
 * the next one tries again.
 */
const reads = new Map<string, Promise<ChangesSinceRun>>();

function readOnce(pullRequest: PullRequest, run: CompletedRun) {
  const key = `${pullRequestKey(pullRequest)}:${run.headSha}..${pullRequest.head.sha}`;
  let read = reads.get(key);
  if (!read) {
    read = readChangesSinceRun(pullRequest.repository_full_name, pullRequest.number);
    read.catch(() => reads.delete(key));
    reads.set(key, read);
  }
  return read;
}

export type ChangesState =
  | { status: "loading" }
  | { status: "loaded"; changes: ChangesSinceRun }
  | { status: "failed"; error: string };

/**
 * What was pushed to the pull request since `run`, read once `run` is given;
 * `null` without one. Reading fetches the pull request with the GitHub CLI's
 * login, so it takes a moment.
 */
export function useChangesSinceRun(pullRequest: PullRequest, run: CompletedRun | null): ChangesState | null {
  const [state, setState] = useState<ChangesState | null>(null);
  useEffect(() => {
    if (!run) {
      setState(null);
      return;
    }
    let current = true;
    setState({ status: "loading" });
    readOnce(pullRequest, run).then(
      (changes) => current && setState({ status: "loaded", changes }),
      (reason) => current && setState({ status: "failed", error: commandErrorMessage(reason, "What changed since the run couldn't be read.") }),
    );
    return () => {
      current = false;
    };
  }, [pullRequest, run]);
  return state;
}
