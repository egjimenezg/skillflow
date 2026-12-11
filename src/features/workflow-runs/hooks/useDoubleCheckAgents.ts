import { useCallback, useEffect, useState } from "react";

import { commandErrorMessage } from "../../../lib/tauri/github";
import type { CheckerOption } from "../../../lib/tauri/types";
import { listDoubleCheckAgents } from "../../../lib/tauri/workflowRuns";

/** Shared by every finding, so Codex is asked for its models once per session unless the user looks again. */
let listing: Promise<CheckerOption[]> | null = null;

/**
 * The agents that can double-check, read once for the session. `reload`
 * looks again, such as after installing Codex.
 */
export function useDoubleCheckAgents() {
  const [agents, setAgents] = useState<CheckerOption[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback((fresh: boolean) => {
    if (fresh || !listing) listing = listDoubleCheckAgents();
    const current = listing;
    setError("");
    current
      .then((listed) => listing === current && setAgents(listed))
      .catch((reason) => {
        if (listing === current) listing = null;
        setError(commandErrorMessage(reason, "Skillflow couldn't tell which agents can double-check."));
      });
  }, []);

  useEffect(() => load(false), [load]);
  return { agents, error, reload: () => load(true) };
}
