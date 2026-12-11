import { describe, expect, it } from "vitest";

import {
  appendNode,
  checkConnection,
  connect,
  disconnect,
  edgeId,
  emptyWorkflow,
  executionOrder,
  executionStages,
  isSequential,
  layoutByStage,
  moveInSequence,
  removeNode,
  ROW_SPACING,
  setNodeInput,
  STAGE_SPACING,
} from "./graph";
import type { Workflow } from "../types";

function skillNode(id: string) {
  return { id, skillId: `/skills/${id}/SKILL.md`, skillName: id, kind: "transform" as const };
}

/** Builds a workflow by appending nodes, so `chain("a", "b", "c")` is a → b → c. */
function chain(...ids: string[]): Workflow {
  return ids.reduce((workflow, id) => appendNode(workflow, skillNode(id)), emptyWorkflow);
}

function edgePairs(workflow: Workflow) {
  return workflow.edges.map((edge) => `${edge.from}->${edge.to}`).sort();
}

describe("appendNode", () => {
  it("attaches each new node after the previous final node", () => {
    const workflow = chain("refactor", "review", "summarize");

    expect(edgePairs(workflow)).toEqual(["refactor->review", "review->summarize"]);
    expect(executionOrder(workflow)).toEqual(["refactor", "review", "summarize"]);
  });

  it("places the new node one stage to the right of the final node", () => {
    const workflow = chain("refactor", "review");

    expect(workflow.nodes.review.position).toEqual({ x: STAGE_SPACING, y: 0 });
  });

  it("joins every branch when the workflow has several final nodes", () => {
    let workflow = chain("refactor", "review");
    workflow = appendNode(workflow, skillNode("lint"));
    workflow = disconnect(workflow, "review->lint");
    workflow = connect(workflow, "refactor", "lint");

    workflow = appendNode(workflow, skillNode("summarize"));

    expect(edgePairs(workflow)).toEqual([
      "lint->summarize",
      "refactor->lint",
      "refactor->review",
      "review->summarize",
    ]);
  });
});

describe("checkConnection", () => {
  const workflow = chain("a", "b", "c");

  it.each([
    { from: "a", to: "a", reason: "self" },
    { from: "a", to: "b", reason: "duplicate" },
    { from: "c", to: "a", reason: "cycle" },
    { from: "b", to: "a", reason: "cycle" },
    { from: "a", to: "missing", reason: "missing-node" },
  ])("rejects $from → $to as $reason", ({ from, to, reason }) => {
    expect(checkConnection(workflow, from, to)).toEqual({ allowed: false, reason });
  });

  it("allows a shortcut that keeps the graph acyclic", () => {
    expect(checkConnection(workflow, "a", "c")).toEqual({ allowed: true });
  });
});

describe("connect", () => {
  it("leaves the workflow unchanged when the edge would create a cycle", () => {
    const workflow = chain("a", "b", "c");

    expect(connect(workflow, "c", "a")).toBe(workflow);
  });
});

describe("executionStages", () => {
  it("groups independent branches into the same stage", () => {
    const branches = ["review", "lint", "summarize"];
    const workflow: Workflow = {
      nodes: Object.fromEntries(
        ["refactor", ...branches].map((id, row) => [id, { ...skillNode(id), position: { x: 0, y: row * ROW_SPACING } }]),
      ),
      edges: branches.map((to) => ({ id: edgeId("refactor", to), from: "refactor", to })),
    };

    expect(executionStages(workflow)).toEqual([["refactor"], ["review", "lint", "summarize"]]);
  });

  it("orders nodes within a stage top to bottom as drawn", () => {
    const workflow: Workflow = {
      nodes: {
        lower: { ...skillNode("lower"), position: { x: 0, y: 200 } },
        upper: { ...skillNode("upper"), position: { x: 0, y: -50 } },
      },
      edges: [],
    };

    expect(executionStages(workflow)).toEqual([["upper", "lower"]]);
  });
});

describe("isSequential", () => {
  it("accepts a single chain", () => {
    expect(isSequential(chain("a", "b", "c"))).toBe(true);
  });

  it("rejects a chain with a shortcut edge", () => {
    expect(isSequential(connect(chain("a", "b", "c"), "a", "c"))).toBe(false);
  });

  it("rejects branches", () => {
    const workflow = connect(disconnect(chain("a", "b", "c"), "b->c"), "a", "c");

    expect(isSequential(workflow)).toBe(false);
  });
});

describe("removeNode", () => {
  it("bridges the removed node's predecessors to its successors", () => {
    const workflow = removeNode(chain("a", "b", "c"), "b");

    expect({ nodes: Object.keys(workflow.nodes), edges: edgePairs(workflow) }).toEqual({
      nodes: ["a", "c"],
      edges: ["a->c"],
    });
  });

  it("does not duplicate an edge that already bridges the gap", () => {
    const workflow = removeNode(connect(chain("a", "b", "c"), "a", "c"), "b");

    expect(edgePairs(workflow)).toEqual(["a->c"]);
  });

  it("removes an end node without adding edges", () => {
    expect(edgePairs(removeNode(chain("a", "b", "c"), "c"))).toEqual(["a->b"]);
  });
});

describe("moveInSequence", () => {
  it("swaps a node with the one before it and rebuilds the chain", () => {
    const workflow = moveInSequence(chain("a", "b", "c"), "c", "earlier");

    expect({ order: executionOrder(workflow), edges: edgePairs(workflow) }).toEqual({
      order: ["a", "c", "b"],
      edges: ["a->c", "c->b"],
    });
  });

  it("swaps the two nodes' canvas positions", () => {
    const original = chain("a", "b");
    const workflow = moveInSequence(original, "a", "later");

    expect({ a: workflow.nodes.a.position, b: workflow.nodes.b.position }).toEqual({
      a: original.nodes.b.position,
      b: original.nodes.a.position,
    });
  });

  it("leaves the first node in place when moved earlier", () => {
    const workflow = chain("a", "b");

    expect(moveInSequence(workflow, "a", "earlier")).toBe(workflow);
  });

  it("leaves a branching workflow unchanged", () => {
    const workflow = connect(disconnect(chain("a", "b", "c"), "b->c"), "a", "c");

    expect(moveInSequence(workflow, "c", "earlier")).toBe(workflow);
  });
});

describe("layoutByStage", () => {
  it("spaces stages horizontally and centres each stage vertically", () => {
    const workflow = layoutByStage(connect(disconnect(chain("a", "b", "c"), "b->c"), "a", "c"));

    expect({
      a: workflow.nodes.a.position,
      b: workflow.nodes.b.position,
      c: workflow.nodes.c.position,
    }).toEqual({
      a: { x: 0, y: 0 },
      b: { x: STAGE_SPACING, y: -ROW_SPACING / 2 },
      c: { x: STAGE_SPACING, y: ROW_SPACING / 2 },
    });
  });
});

describe("setNodeInput", () => {
  it("keeps the input a step gives its skill, and removes it when blank", () => {
    const workflow = chain("notes");
    const withInput = setNodeInput(workflow, "notes", "in Spanish");

    expect({
      set: withInput.nodes.notes.input,
      cleared: "input" in setNodeInput(withInput, "notes", "  ").nodes.notes,
      unchanged: setNodeInput(withInput, "notes", "in Spanish") === withInput,
    }).toEqual({ set: "in Spanish", cleared: false, unchanged: true });
  });
});
