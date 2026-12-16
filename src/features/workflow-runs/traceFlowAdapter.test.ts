import { describe, expect, it } from "vitest";

import { rowTops, sidesBetween, toTraceEdges, toTraceNodes, traceDiagramHeight, traceLanes, UNMEASURED_STEP_HEIGHT } from "./traceFlowAdapter";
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

  it("makes each row as tall as its step, and the diagram as tall as its rows", () => {
    const steps = [shown(1, "api.ts"), shown(2, "store.ts"), shown(4, "api.ts", true)];
    const heights = new Map([[1, 150], [4, 60]]);

    expect({ tops: rowTops(steps, heights), height: traceDiagramHeight(steps, heights) }).toEqual({
      tops: [40, 40 + 150 + 30, 40 + 150 + 30 + UNMEASURED_STEP_HEIGHT + 30],
      height: 40 + 150 + 30 + UNMEASURED_STEP_HEIGHT + 30 + 60 + 12,
    });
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

  it("stacks the steps in one column, each naming its file, when they're stacked", () => {
    const steps = [shown(1, "src/api.ts"), shown(2, "src/store.ts", true)];
    const heights = new Map([[1, 100], [2, 80]]);

    const nodes = toTraceNodes(steps, () => null, heights, () => {}, { stacked: true, stepWidth: 480 });
    const edges = toTraceEdges(steps, true);

    expect({
      nodes: nodes.map(({ type, position, data }) => ({ type, position, file: "file" in data ? data.file : null, width: data.width })),
      edges: edges.map(({ sourceHandle, targetHandle }) => ({ sourceHandle, targetHandle })),
    }).toEqual({
      nodes: [
        { type: "traceStep", position: { x: 0, y: 0 }, file: "src/api.ts", width: 480 },
        { type: "traceStep", position: { x: 0, y: 130 }, file: "src/store.ts", width: 480 },
      ],
      edges: [{ sourceHandle: "bottom-out", targetHandle: "top-in" }],
    });
  });
});
