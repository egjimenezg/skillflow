import { useCallback, useMemo, useState } from "react";

import { DiagramViewer } from "../../components/DiagramViewer";
import { BugBoxNode } from "./BugBoxNode";
import { layOut, toBugEdges, toBugNodes, type BoxHeights } from "./bugDiagramLayout";
import type { BugDiagram } from "./types";

const nodeTypes = { bugBox: BugBoxNode };
/** The box opens no shorter or taller than this, in pixels; the diagram is fitted inside. */
const MIN_HEIGHT = 220;
const MAX_HEIGHT = 520;
/** Room around the diagram inside its box, in pixels. */
const MARGIN = 48;
/** Room beside the boxes for arrows that curve back up and their labels, in pixels. */
const ARROW_ROOM = 40;

/**
 * The diagram a review gave to explain a bug: where it starts, what it
 * checks and which way it goes, the values that matter, where it goes wrong
 * and what comes of it, in a box that can be panned, zoomed and opened over
 * the whole window.
 */
export function BugDiagramView({ diagram }: { diagram: BugDiagram }) {
  const [heights, setHeights] = useState<BoxHeights>(new Map());
  const measured = useCallback((id: string, height: number) => setHeights((current) =>
    current.get(id) === height ? current : new Map(current).set(id, height)), []);

  const layout = useMemo(() => layOut(diagram, heights), [diagram, heights]);
  const nodes = useMemo(() => toBugNodes(diagram, layout, measured), [diagram, layout, measured]);
  const edges = useMemo(() => toBugEdges(diagram, layout), [diagram, layout]);
  const height = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, layout.height + MARGIN));

  return (
    <section aria-label="What goes wrong" className="bug-diagram">
      <p className="inspector-label">What goes wrong</p>
      <DiagramViewer
        ariaLabel="A diagram of how the bug happens"
        edges={edges}
        height={height}
        bounds={{ x: -ARROW_ROOM, y: 0, width: layout.width + ARROW_ROOM * 2, height: layout.height }}
        nodeTypes={nodeTypes}
        nodes={nodes}
      />
    </section>
  );
}
