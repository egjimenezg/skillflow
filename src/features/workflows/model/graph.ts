import type { CanvasPosition, SkillKind, Workflow, WorkflowEdge, WorkflowNode } from "../types";

/** Horizontal distance between execution stages on the canvas. */
export const STAGE_SPACING = 280;
/** Vertical distance between nodes that share a stage. */
export const ROW_SPACING = 120;

export const emptyWorkflow: Workflow = { nodes: {}, edges: [] };

export type ConnectionCheck =
  | { allowed: true }
  | { allowed: false; reason: "missing-node" | "self" | "duplicate" | "cycle" };

export type SequenceDirection = "earlier" | "later";

export function edgeId(from: string, to: string) {
  return `${from}->${to}`;
}

function edgeBetween(from: string, to: string): WorkflowEdge {
  return { id: edgeId(from, to), from, to };
}

export function nodeCount(workflow: Workflow) {
  return Object.keys(workflow.nodes).length;
}

export function predecessorsOf(workflow: Workflow, nodeId: string) {
  return workflow.edges.filter((edge) => edge.to === nodeId).map((edge) => edge.from);
}

export function successorsOf(workflow: Workflow, nodeId: string) {
  return workflow.edges.filter((edge) => edge.from === nodeId).map((edge) => edge.to);
}

/** Nodes nothing runs after: where a newly added skill is attached. */
export function finalNodes(workflow: Workflow) {
  return Object.keys(workflow.nodes).filter((id) => successorsOf(workflow, id).length === 0);
}

/** Whether a directed path leads from `start` to `target`. */
export function canReach(workflow: Workflow, start: string, target: string) {
  const visited = new Set<string>();
  const pending = [start];
  while (pending.length) {
    const current = pending.pop()!;
    if (current === target) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    pending.push(...successorsOf(workflow, current));
  }
  return false;
}

export function checkConnection(workflow: Workflow, from: string, to: string): ConnectionCheck {
  if (!workflow.nodes[from] || !workflow.nodes[to]) return { allowed: false, reason: "missing-node" };
  if (from === to) return { allowed: false, reason: "self" };
  if (workflow.edges.some((edge) => edge.from === from && edge.to === to)) {
    return { allowed: false, reason: "duplicate" };
  }
  // `from → to` closes a loop exactly when `to` already leads back to `from`.
  if (canReach(workflow, to, from)) return { allowed: false, reason: "cycle" };
  return { allowed: true };
}

/** Adds `from → to`, or returns the workflow unchanged if that edge is not allowed. */
export function connect(workflow: Workflow, from: string, to: string): Workflow {
  if (!checkConnection(workflow, from, to).allowed) return workflow;
  return { ...workflow, edges: [...workflow.edges, edgeBetween(from, to)] };
}

export function disconnect(workflow: Workflow, edgeIdToRemove: string): Workflow {
  return { ...workflow, edges: workflow.edges.filter((edge) => edge.id !== edgeIdToRemove) };
}

/**
 * Groups nodes into stages with Kahn's algorithm: every node runs after all of
 * its predecessors, which sit in earlier stages. Nodes in one stage do not
 * depend on each other. Within a stage, nodes are ordered top to bottom as
 * drawn, so the sequential order matches what the user sees.
 */
export function executionStages(workflow: Workflow): string[][] {
  const remainingPredecessors = new Map(
    Object.keys(workflow.nodes).map((id) => [id, predecessorsOf(workflow, id).length]),
  );
  const byCanvasPosition = (left: string, right: string) => {
    const a = workflow.nodes[left].position;
    const b = workflow.nodes[right].position;
    return a.y - b.y || a.x - b.x || left.localeCompare(right);
  };

  const stages: string[][] = [];
  let ready = [...remainingPredecessors].filter(([, count]) => count === 0).map(([id]) => id);
  while (ready.length) {
    const stage = ready.sort(byCanvasPosition);
    stages.push(stage);
    ready = [];
    for (const id of stage) {
      for (const successor of successorsOf(workflow, id)) {
        const count = remainingPredecessors.get(successor)! - 1;
        remainingPredecessors.set(successor, count);
        if (count === 0) ready.push(successor);
      }
    }
  }
  return stages;
}

/** The order the current sequential runner executes nodes in. */
export function executionOrder(workflow: Workflow) {
  return executionStages(workflow).flat();
}

/** Maps each node id to its zero-based stage. */
export function stageIndexByNode(workflow: Workflow) {
  const index = new Map<string, number>();
  executionStages(workflow).forEach((stage, stageNumber) => {
    for (const id of stage) index.set(id, stageNumber);
  });
  return index;
}

/**
 * True when the workflow is one straight line A → B → C. Such a workflow can be
 * reordered as a list; anything with branches is edited in the graph.
 */
export function isSequential(workflow: Workflow) {
  const stages = executionStages(workflow);
  // Single-node stages already imply a chain of n - 1 edges between
  // consecutive stages; any further edge would be a shortcut such as A → C.
  return stages.every((stage) => stage.length === 1) && workflow.edges.length === stages.length - 1;
}

/** Places a node one stage after the current final nodes, in line with them. */
function positionAfter(workflow: Workflow, nodeIds: string[]): CanvasPosition {
  if (!nodeIds.length) return { x: 0, y: 0 };
  const positions = nodeIds.map((id) => workflow.nodes[id].position);
  return {
    x: Math.max(...positions.map((position) => position.x)) + STAGE_SPACING,
    y: Math.min(...positions.map((position) => position.y)),
  };
}

/** Appends a node so it runs after everything already in the workflow. */
export function appendNode(workflow: Workflow, node: Omit<WorkflowNode, "position">): Workflow {
  const previousFinalNodes = finalNodes(workflow);
  return {
    nodes: { ...workflow.nodes, [node.id]: { ...node, position: positionAfter(workflow, previousFinalNodes) } },
    edges: [...workflow.edges, ...previousFinalNodes.map((from) => edgeBetween(from, node.id))],
  };
}

/**
 * Removes a node and joins each of its predecessors to each of its successors,
 * so removing B from A → B → C leaves A → C rather than two disconnected nodes.
 * The new edges cannot form a cycle because each replaces a path that existed.
 */
export function removeNode(workflow: Workflow, nodeId: string): Workflow {
  if (!workflow.nodes[nodeId]) return workflow;
  const predecessors = predecessorsOf(workflow, nodeId);
  const successors = successorsOf(workflow, nodeId);
  const { [nodeId]: _removed, ...nodes } = workflow.nodes;

  let result: Workflow = {
    nodes,
    edges: workflow.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
  };
  for (const from of predecessors) {
    for (const to of successors) result = connect(result, from, to);
  }
  return result;
}

export function moveNode(workflow: Workflow, nodeId: string, position: CanvasPosition): Workflow {
  const node = workflow.nodes[nodeId];
  if (!node) return workflow;
  return { ...workflow, nodes: { ...workflow.nodes, [nodeId]: { ...node, position } } };
}

export function setNodeKind(workflow: Workflow, nodeId: string, kind: SkillKind): Workflow {
  const node = workflow.nodes[nodeId];
  if (!node) return workflow;
  return { ...workflow, nodes: { ...workflow.nodes, [nodeId]: { ...node, kind } } };
}

/** Sets what a step gives its skill as arguments; blank input removes it. */
export function setNodeInput(workflow: Workflow, nodeId: string, input: string): Workflow {
  const node = workflow.nodes[nodeId];
  if (!node || (node.input ?? "") === input) return workflow;
  const { input: _previous, ...rest } = node;
  const updated = input.trim() ? { ...rest, input } : rest;
  return { ...workflow, nodes: { ...workflow.nodes, [nodeId]: updated } };
}

/**
 * Swaps a node with its neighbour in a sequential workflow and rebuilds the
 * chain. The two nodes also swap canvas positions so the graph keeps reading
 * left to right. Workflows with branches are returned unchanged.
 */
export function moveInSequence(workflow: Workflow, nodeId: string, direction: SequenceDirection): Workflow {
  if (!isSequential(workflow)) return workflow;
  const order = executionOrder(workflow);
  const index = order.indexOf(nodeId);
  const neighbourIndex = direction === "earlier" ? index - 1 : index + 1;
  if (index === -1 || neighbourIndex < 0 || neighbourIndex >= order.length) return workflow;

  const neighbourId = order[neighbourIndex];
  [order[index], order[neighbourIndex]] = [order[neighbourIndex], order[index]];

  const node = workflow.nodes[nodeId];
  const neighbour = workflow.nodes[neighbourId];
  return {
    nodes: {
      ...workflow.nodes,
      [nodeId]: { ...node, position: neighbour.position },
      [neighbourId]: { ...neighbour, position: node.position },
    },
    edges: order.slice(1).map((to, position) => edgeBetween(order[position], to)),
  };
}

/** Lays nodes out left to right by stage, centring each stage vertically. */
export function layoutByStage(workflow: Workflow): Workflow {
  const nodes = { ...workflow.nodes };
  executionStages(workflow).forEach((stage, stageNumber) => {
    const top = -((stage.length - 1) * ROW_SPACING) / 2;
    stage.forEach((id, row) => {
      nodes[id] = { ...nodes[id], position: { x: stageNumber * STAGE_SPACING, y: top + row * ROW_SPACING } };
    });
  });
  return { ...workflow, nodes };
}
