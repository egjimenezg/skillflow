import "@xyflow/react/dist/style.css";

import { ReactFlow } from "@xyflow/react";
import { useMemo } from "react";

import { useElementWidth } from "../../hooks/useElementWidth";
import { fittedHeight, toTraceEdges, toTraceNodes, traceLanes } from "./traceFlowAdapter";
import type { ShownTraceStep } from "./traceSteps";
import { TraceLaneNode, TraceStepNode } from "./TraceStepNode";
import type { CodeExcerpt } from "./types";

const nodeTypes = { traceStep: TraceStepNode, traceLane: TraceLaneNode };
// React Flow 13 reads a bare number as pixels, not as a fraction of the viewport.
const FIT_VIEW_PADDING = 12;
/** Past this height in pixels, the diagram is scaled down further to fit. */
const MAX_HEIGHT = 480;

/**
 * A finding's trace as a diagram: a column per file and an arrow per step,
 * ending at the step where it goes wrong. Clicking a step shows its code in
 * the list below (`onShowStep`).
 */
export function TraceDiagram({ steps, excerptAt, onShowStep }: {
  steps: ShownTraceStep[];
  excerptAt: (step: ShownTraceStep) => CodeExcerpt | undefined;
  onShowStep: (number: number) => void;
}) {
  const { nodes, edges } = useMemo(() => {
    const codeAt = (shown: ShownTraceStep) => {
      const excerpt = excerptAt(shown);
      return excerpt?.found ? excerpt.lines[excerpt.line - excerpt.startLine]?.trim() || null : null;
    };
    return { nodes: toTraceNodes(steps, codeAt), edges: toTraceEdges(steps) };
  }, [steps, excerptAt]);
  const [measure, width] = useElementWidth<HTMLDivElement>();
  const height = width === null
    ? null
    : Math.min(MAX_HEIGHT, fittedHeight(traceLanes(steps).length, steps.length, width, FIT_VIEW_PADDING));

  return (
    <div
      aria-label="The trace as a diagram, a column per file"
      className="trace-diagram"
      ref={measure}
      role="img"
      style={{ height: height ?? undefined }}
    >
      {/* Keyed by height: React Flow fits the view only when it mounts. */}
      {height !== null && <ReactFlow
        key={height}
        edges={edges}
        edgesFocusable={false}
        elementsSelectable={false}
        fitView
        fitViewOptions={{ padding: FIT_VIEW_PADDING }}
        forceColorMode="light"
        nodeTypes={nodeTypes}
        nodes={nodes}
        nodesConnectable={false}
        nodesDraggable={false}
        nodesFocusable={false}
        onNodeClick={(_, node) => node.type === "traceStep" && onShowStep(Number(node.id.slice("step:".length)))}
        preventScrolling={false}
        zoomOnDoubleClick={false}
        zoomOnScroll={false}
      />}
    </div>
  );
}
