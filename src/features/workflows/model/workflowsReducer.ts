import {
  appendNode,
  connect,
  disconnect,
  emptyWorkflow,
  layoutByStage,
  moveInSequence,
  moveNode,
  removeNode,
  setNodeInput,
  setNodeKind,
  type SequenceDirection,
} from "./graph";
import type { CanvasPosition, PullRequestKey, SkillKind, Workflow, WorkflowNode } from "../types";

/** Every pull request's workflow; a missing key means an empty workflow. */
export type WorkflowsState = Partial<Record<PullRequestKey, Workflow>>;

export type WorkflowChange =
  | { type: "appendNode"; node: Omit<WorkflowNode, "position"> }
  | { type: "removeNodes"; nodeIds: string[] }
  | { type: "connect"; from: string; to: string }
  | { type: "removeEdges"; edgeIds: string[] }
  | { type: "moveNodes"; positions: Record<string, CanvasPosition> }
  | { type: "moveInSequence"; nodeId: string; direction: SequenceDirection }
  | { type: "setNodeKind"; nodeId: string; kind: SkillKind }
  | { type: "setNodeInput"; nodeId: string; input: string }
  | { type: "tidyLayout" }
  /** Replaces the whole graph, such as with a copy of a template. */
  | { type: "replace"; workflow: Workflow };

export type WorkflowsAction = { pullRequestKey: PullRequestKey; change: WorkflowChange };

export function applyWorkflowChange(workflow: Workflow, change: WorkflowChange): Workflow {
  switch (change.type) {
    case "appendNode":
      return appendNode(workflow, change.node);
    case "removeNodes":
      return change.nodeIds.reduce(removeNode, workflow);
    case "connect":
      return connect(workflow, change.from, change.to);
    case "removeEdges":
      return change.edgeIds.reduce(disconnect, workflow);
    case "moveNodes":
      return Object.entries(change.positions).reduce(
        (current, [nodeId, position]) => moveNode(current, nodeId, position),
        workflow,
      );
    case "moveInSequence":
      return moveInSequence(workflow, change.nodeId, change.direction);
    case "setNodeKind":
      return setNodeKind(workflow, change.nodeId, change.kind);
    case "setNodeInput":
      return setNodeInput(workflow, change.nodeId, change.input);
    case "tidyLayout":
      return layoutByStage(workflow);
    case "replace":
      return change.workflow;
  }
}

export function workflowsReducer(state: WorkflowsState, { pullRequestKey, change }: WorkflowsAction): WorkflowsState {
  const current = state[pullRequestKey] ?? emptyWorkflow;
  const next = applyWorkflowChange(current, change);
  return next === current ? state : { ...state, [pullRequestKey]: next };
}
