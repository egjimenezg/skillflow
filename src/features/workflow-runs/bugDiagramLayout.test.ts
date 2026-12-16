import { describe, expect, it } from "vitest";

import { BOX_WIDTH, layersOf, layOut, orderedLayers, toBugEdges, UNMEASURED_BOX_HEIGHT } from "./bugDiagramLayout";
import type { BugDiagram, BugDiagramNodeKind } from "./types";

const node = (id: string, kind: BugDiagramNodeKind = "step") => ({ id, kind, label: id, detail: null, file: null, line: null });
const edge = (from: string, to: string, label: string | null = null) => ({ from, to, label });

/** A request that branches on a condition, one branch going wrong. */
const branching: BugDiagram = {
  nodes: [node("start", "input"), node("check", "decision"), node("fine", "outcome"), node("crash", "failure"), node("reply", "outcome")],
  edges: [edge("start", "check"), edge("check", "fine", "yes"), edge("check", "crash", "no"), edge("crash", "reply")],
};

describe("bug diagram layout", () => {
  it("puts each box one layer below the furthest box leading to it", () => {
    const layers = layersOf(["a", "b", "c", "d"], [edge("a", "b"), edge("b", "c"), edge("a", "c"), edge("c", "d")]);

    expect(Object.fromEntries(layers)).toEqual({ a: 0, b: 1, c: 2, d: 3 });
  });

  it("still ranks a diagram whose arrows go round in a loop", () => {
    const layers = layersOf(["try", "fail", "retry"], [edge("try", "fail"), edge("fail", "retry"), edge("retry", "try")]);

    expect(Object.fromEntries(layers)).toEqual({ try: 0, fail: 1, retry: 2 });
  });

  it("orders a layer so its arrows don't cross", () => {
    const links = [edge("a", "y"), edge("b", "x")];
    const layers = orderedLayers(["a", "b", "x", "y"], links, layersOf(["a", "b", "x", "y"], links));

    expect(layers).toEqual([["a", "b"], ["y", "x"]]);
  });

  it("stacks the layers by their tallest box and keeps boxes of a layer apart", () => {
    const { positions, height } = layOut(branching, new Map([["check", 100]]));
    const layerTops = [...new Set([...positions.values()].map((position) => position.y))];
    const fine = positions.get("fine")!;
    const crash = positions.get("crash")!;

    expect({
      layerTops,
      height,
      apart: Math.abs(fine.x - crash.x) >= BOX_WIDTH,
      startOverCheck: positions.get("start")!.x === positions.get("check")!.x,
      replyUnderCrash: positions.get("reply")!.x === crash.x,
    }).toEqual({
      layerTops: [0, UNMEASURED_BOX_HEIGHT + 56, UNMEASURED_BOX_HEIGHT + 56 + 100 + 56, UNMEASURED_BOX_HEIGHT * 2 + 100 + 56 * 3],
      height: UNMEASURED_BOX_HEIGHT * 3 + 100 + 56 * 3,
      apart: true,
      startOverCheck: true,
      replyUnderCrash: true,
    });
  });

  it("labels each arrow with its branch and marks the ones into a failure", () => {
    expect(toBugEdges(branching, layOut(branching, new Map())).map(({ id, label, className }) => ({ id, label, className }))).toEqual([
      { id: "start->check", label: undefined, className: "bug-edge" },
      { id: "check->fine", label: "yes", className: "bug-edge" },
      { id: "check->crash", label: "no", className: "bug-edge failing" },
      { id: "crash->reply", label: undefined, className: "bug-edge" },
    ]);
  });

  it("sends an arrow back up around the boxes' left side", () => {
    const retrying: BugDiagram = { nodes: [node("send"), node("refused"), node("wait")], edges: [edge("send", "refused"), edge("refused", "wait"), edge("wait", "send", "retry")] };

    expect(toBugEdges(retrying, layOut(retrying, new Map())).map(({ id, sourceHandle, targetHandle }) => ({ id, sourceHandle, targetHandle }))).toEqual([
      { id: "send->refused", sourceHandle: "bottom-out", targetHandle: "top-in" },
      { id: "refused->wait", sourceHandle: "bottom-out", targetHandle: "top-in" },
      { id: "wait->send", sourceHandle: "left-out", targetHandle: "left-in" },
    ]);
  });
});
