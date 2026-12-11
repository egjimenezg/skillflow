import { useCallback, useEffect, useState } from "react";

import { commandErrorMessage } from "../../../lib/tauri/github";
import type { CompletedRun } from "../../../lib/tauri/types";
import { listCompletedRuns } from "../../../lib/tauri/workflowRuns";

const none: Readonly<Record<string, CompletedRun>> = {};

/**
 * The latest finished run of each pull request, as saved in Rust, read on
 * mount and again on `reload` (after a run finishes, say). While it can't be
 * read, no pull request has one, and `error` says why.
 */
export function useCompletedRuns() {
  const [completedRuns, setCompletedRuns] = useState(none);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    listCompletedRuns()
      .then((runs) => {
        setCompletedRuns(runs);
        setError(null);
      })
      .catch((reason) => setError(commandErrorMessage(reason, "The finished runs couldn't be read.")));
  }, []);

  useEffect(reload, [reload]);

  return { completedRuns, error, reload };
}
