import "@xyflow/react/dist/style.css";

import { ReactFlow } from "@xyflow/react";
import { useMemo } from "react";

import { watchFlow } from "./model/watchFlow";
import type { Watch } from "./types";
import { toStageEdges, toStageNodes } from "./watchFlowAdapter";
import { WatchStageNode } from "./WatchStageNode";

const nodeTypes = { stage: WatchStageNode };
// React Flow 13 reads a bare number as pixels, not as a fraction of the viewport.
const FIT_VIEW_PADDING = 16;

/**
 * A read-only diagram of how the watch treats a pull request, from waiting on
 * review to a second review after new commits, with the pull requests its
 * latest check left on each step.
 */
export function WatchFlow({ watch }: { watch: Watch }) {
  const { nodes, edges } = useMemo(() => {
    const flow = watchFlow(watch);
    return { nodes: toStageNodes(flow.stages), edges: toStageEdges(flow.edges, flow.stages) };
  }, [watch]);

  return (
    <div className="watch-flow" aria-label={`How the watch on ${watch.repository} treats a pull request`} role="img">
      <ReactFlow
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
        panOnDrag={false}
        preventScrolling={false}
        zoomOnDoubleClick={false}
        zoomOnPinch={false}
        zoomOnScroll={false}
      />
    </div>
  );
}
