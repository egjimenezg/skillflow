import { createContext, useCallback, useMemo, useReducer, useState, type ReactNode } from "react";

import { savePullRequestWorkflow } from "../../lib/tauri/savedWork";
import { useSaveChanges } from "../saved-work/hooks/useSaveChanges";
import { useSavedWork } from "../saved-work/hooks/useSavedWork";
import { emptyWorkflow } from "./model/graph";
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
 * Holds every pull request's workflow, and the template it was copied from.
 * They start from what was saved, and every change is saved.
 */
export function WorkflowsProvider({ children }: { children: ReactNode }) {
  const { restored, save } = useSavedWork();
  const [workflows, dispatch] = useReducer(workflowsReducer, restored.workflows);
  const change = useCallback(
    (pullRequestKey: PullRequestKey, change: WorkflowChange) => dispatch({ pullRequestKey, change }),
    [],
  );
  const [templateOrigins, setTemplateOrigins] = useState(restored.templateOrigins);
  const rememberTemplate = useCallback((pullRequestKey: PullRequestKey, templateId: string | null) =>
    setTemplateOrigins((current) => {
      const { [pullRequestKey]: _previous, ...others } = current;
      return templateId ? { ...others, [pullRequestKey]: templateId } : others;
    }), []);
  const saveWorkflow = (key: string) => {
    const graph = workflows[key as PullRequestKey] ?? emptyWorkflow;
    const templateId = templateOrigins[key as PullRequestKey] ?? null;
    save(`workflow ${key}`, () => savePullRequestWorkflow(key, graph, templateId));
  };
  useSaveChanges(workflows, saveWorkflow);
  useSaveChanges(templateOrigins, saveWorkflow);

  const value = useMemo(
    () => ({ workflows, change, templateOrigins, rememberTemplate }),
    [workflows, change, templateOrigins, rememberTemplate],
  );
  return <WorkflowsContext.Provider value={value}>{children}</WorkflowsContext.Provider>;
}
