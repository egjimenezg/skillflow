import { createContext, useCallback, useMemo, useReducer, useState, type ReactNode } from "react";

import type { PullRequestKey } from "./types";
import { workflowsReducer, type WorkflowChange, type WorkflowsState } from "./model/workflowsReducer";

export type WorkflowsContextValue = {
  workflows: WorkflowsState;
  change: (pullRequestKey: PullRequestKey, change: WorkflowChange) => void;
  /** The template each workflow was last copied from, by id, so it can be updated from it. */
  templateOrigins: Partial<Record<PullRequestKey, string>>;
  rememberTemplate: (pullRequestKey: PullRequestKey, templateId: string | null) => void;
};

/** Read it through the hooks in `hooks/`, not directly. */
export const WorkflowsContext = createContext<WorkflowsContextValue | null>(null);

/**
 * Holds every pull request's workflow, and the template it was copied from,
 * for the life of the app. Like the runs, they're kept in memory only and are
 * gone after a restart.
 */
export function WorkflowsProvider({ children }: { children: ReactNode }) {
  const [workflows, dispatch] = useReducer(workflowsReducer, {});
  const change = useCallback(
    (pullRequestKey: PullRequestKey, change: WorkflowChange) => dispatch({ pullRequestKey, change }),
    [],
  );
  const [templateOrigins, setTemplateOrigins] = useState<Partial<Record<PullRequestKey, string>>>({});
  const rememberTemplate = useCallback((pullRequestKey: PullRequestKey, templateId: string | null) =>
    setTemplateOrigins((current) => {
      const { [pullRequestKey]: _previous, ...others } = current;
      return templateId ? { ...others, [pullRequestKey]: templateId } : others;
    }), []);
  const value = useMemo(
    () => ({ workflows, change, templateOrigins, rememberTemplate }),
    [workflows, change, templateOrigins, rememberTemplate],
  );
  return <WorkflowsContext.Provider value={value}>{children}</WorkflowsContext.Provider>;
}
