import { useContext } from "react";

import type { ChoiceFor } from "../../../lib/tauri/savedWork";
import type { Checker } from "../types";
import { WorkflowRunsContext } from "../WorkflowRunsProvider";

/**
 * The agent, model and effort the user last chose for double-checks or for
 * drawing diagrams, each kept on its own across restarts.
 */
export function useCheckerChoice(purpose: ChoiceFor) {
  const context = useContext(WorkflowRunsContext);
  if (!context) throw new Error("useCheckerChoice must be used inside <WorkflowRunsProvider>.");
  const { choices, choose } = context;
  return { checker: choices[purpose], setChecker: (checker: Checker) => choose(purpose, checker) };
}
