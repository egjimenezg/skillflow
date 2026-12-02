import { createContext, useCallback, useContext, useMemo, useReducer, type ReactNode } from "react";

import type { Skill } from "../../lib/tauri/types";
import { emptyWorkflow, type SequenceDirection } from "./graph";
import { inferSkillKind } from "./skillKind";
import type { CanvasPosition, PullRequestKey, SkillKind, Workflow } from "./types";
import { workflowsReducer, type WorkflowChange, type WorkflowsState } from "./workflowsReducer";

type WorkflowsContextValue = {
  workflows: WorkflowsState;
  change: (pullRequestKey: PullRequestKey, change: WorkflowChange) => void;
};

const WorkflowsContext = createContext<WorkflowsContextValue | null>(null);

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

function useWorkflowsContext() {
  const context = useContext(WorkflowsContext);
  if (!context) throw new Error("useWorkflows must be used inside <WorkflowsProvider>.");
  return context;
}

/** Every configured workflow, keyed by pull request; for summaries such as the PR list. */
export function useWorkflows() {
  return useWorkflowsContext().workflows;
}

/** One pull request's workflow and the edits that can be made to it. */
export function useWorkflow(pullRequestKey: PullRequestKey) {
  const { workflows, change } = useWorkflowsContext();
  const workflow: Workflow = workflows[pullRequestKey] ?? emptyWorkflow;

  const actions = useMemo(() => {
    const apply = (workflowChange: WorkflowChange) => change(pullRequestKey, workflowChange);
    return {
      addSkill: (skill: Skill) => apply({
        type: "appendNode",
        node: { id: crypto.randomUUID(), skillId: skill.id, skillName: skill.name, kind: inferSkillKind(skill) },
      }),
      removeNodes: (nodeIds: string[]) => apply({ type: "removeNodes", nodeIds }),
      connect: (from: string, to: string) => apply({ type: "connect", from, to }),
      removeEdges: (edgeIds: string[]) => apply({ type: "removeEdges", edgeIds }),
      moveNodes: (positions: Record<string, CanvasPosition>) => apply({ type: "moveNodes", positions }),
      moveInSequence: (nodeId: string, direction: SequenceDirection) => apply({ type: "moveInSequence", nodeId, direction }),
      setNodeKind: (nodeId: string, kind: SkillKind) => apply({ type: "setNodeKind", nodeId, kind }),
      tidyLayout: () => apply({ type: "tidyLayout" }),
    };
  }, [change, pullRequestKey]);

  return { workflow, ...actions };
}

export type WorkflowActions = Omit<ReturnType<typeof useWorkflow>, "workflow">;
