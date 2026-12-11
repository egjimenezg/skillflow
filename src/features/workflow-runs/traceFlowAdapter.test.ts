import { describe, expect, it } from "vitest";

import { fittedHeight, sidesBetween, toTraceEdges, traceDiagramHeight, traceDiagramWidth, traceLanes } from "./traceFlowAdapter";
import type { ShownTraceStep } from "./traceSteps";

function shown(number: number, file: string, failing = false): ShownTraceStep {
  return { step: { file, line: number * 10, note: "" }, number, failing };
}

describe("trace diagram layout", () => {
  it("gives each file a column in the order the trace reaches it", () => {
    const steps = [shown(1, "api.ts"), shown(2, "store.ts"), shown(3, "api.ts"), shown(4, "view.tsx", true)];

    expect(traceLanes(steps)).toEqual([
      { file: "api.ts", column: 0 },
      { file: "store.ts", column: 1 },
      { file: "view.tsx", column: 2 },
    ]);
  });

  it("makes the box as tall as the diagram once scaled to the width, never scaling up", () => {
    const halfOfThreeColumns = traceDiagramWidth(3) / 2 + 20;

    expect([fittedHeight(1, 3, 2000, 10), fittedHeight(3, 4, halfOfThreeColumns, 10)])
      .toEqual([traceDiagramHeight(3) + 20, Math.round(traceDiagramHeight(4) * 0.5) + 20]);
  });

  it("goes down within a file and sideways to another", () => {
    expect([sidesBetween(1, 1), sidesBetween(0, 2), sidesBetween(2, 0)]).toEqual([
      { sourceHandle: "bottom-out", targetHandle: "top-in" },
      { sourceHandle: "right-out", targetHandle: "left-in" },
      { sourceHandle: "left-out", targetHandle: "right-in" },
    ]);
  });

  it("joins the drawn steps in order, keeping the trace's numbers across a hidden step", () => {
    const edges = toTraceEdges([shown(1, "api.ts"), shown(3, "store.ts"), shown(4, "store.ts", true)]);

    expect(edges.map(({ source, target, className }) => ({ source, target, className }))).toEqual([
      { source: "step:1", target: "step:3", className: "trace-edge" },
      { source: "step:3", target: "step:4", className: "trace-edge failing" },
    ]);
  });
});
