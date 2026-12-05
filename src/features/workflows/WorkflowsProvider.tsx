import { createContext, useCallback, useMemo, useReducer, type ReactNode } from "react";

import type { PullRequestKey } from "./model/types";
import { workflowsReducer, type WorkflowChange, type WorkflowsState } from "./model/workflowsReducer";

export type WorkflowsContextValue = {
  workflows: WorkflowsState;
  change: (pullRequestKey: PullRequestKey, change: WorkflowChange) => void;
};

/** Read it through the hooks in `hooks/`, not directly. */
export const WorkflowsContext = createContext<WorkflowsContextValue | null>(null);

/**
 * Holds every pull request's workflow for the life of the app. Like connected
 * accounts, workflows are kept in memory only and are gone after a restart.
 */
export function WorkflowsProvider({ children }: { children: ReactNode }) {
  const [workflows, dispatch] = useReducer(workflowsReducer, {});
  const change = useCallback(
    (pullRequestKey: PullRequestKey, change: WorkflowChange) => dispatch({ pullRequestKey, change }),
    [],
  );
  const value = useMemo(() => ({ workflows, change }), [workflows, change]);
  return <WorkflowsContext.Provider value={value}>{children}</WorkflowsContext.Provider>;
}
