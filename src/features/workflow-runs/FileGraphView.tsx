import { MarkerType, type Edge } from "@xyflow/react";
import { useCallback, useMemo, useState } from "react";

import { DiagramViewer } from "../../components/DiagramViewer";
import { type BoxHeights, layOutBoxes } from "./bugDiagramLayout";
import { FileBoxNode, type FileBoxFlowNode } from "./FileBoxNode";
import { fileGraphOf, linkLabel } from "./fileGraph";
import type { ShownTraceStep } from "./traceSteps";

const nodeTypes = { fileBox: FileBoxNode };
/** A file's box, in pixels: wide enough for a short note beside each line number. */
const FILE_BOX_WIDTH = 260;
/** The box opens no shorter or taller than this, in pixels; the graph is fitted inside. */
const MIN_HEIGHT = 200;
const MAX_HEIGHT = 480;
/** Room around the graph inside its box, in pixels. */
const MARGIN = 48;
/** Room beside the files for arrows that go back up and their labels, in pixels. */
const ARROW_ROOM = 48;

/**
 * The files a finding's trace goes through, a box each with the steps in it,
 * and arrows for the bug moving from one file to the next, numbered by step.
 * Drawn only when the trace spans two files or more, in a box that can be
 * panned, zoomed and opened over the whole window.
 */
export function FileGraphView({ steps, onShowStep }: {
  steps: ShownTraceStep[];
  onShowStep: (number: number) => void;
}) {
  const graph = useMemo(() => fileGraphOf(steps), [steps]);
  const [heights, setHeights] = useState<BoxHeights>(new Map());
  const measured = useCallback((id: string, height: number) => setHeights((current) =>
    current.get(id) === height ? current : new Map(current).set(id, height)), []);

  const layout = useMemo(
    () => layOutBoxes(graph.files.map((file) => file.path), graph.links, heights, FILE_BOX_WIDTH),
    [graph, heights],
  );
  const nodes = useMemo<FileBoxFlowNode[]>(() => graph.files.map((file) => ({
    id: file.path,
    type: "fileBox",
    position: layout.positions.get(file.path) ?? { x: 0, y: 0 },
    data: { file, onMeasure: measured, onShowStep },
    draggable: false,
    selectable: false,
    style: { width: FILE_BOX_WIDTH },
  })), [graph, layout, measured, onShowStep]);
  const edges = useMemo<Edge[]>(() => {
    const topOf = (path: string) => layout.positions.get(path)?.y ?? 0;
    return graph.links.map((link) => ({
      id: `${link.from}->${link.to}`,
      source: link.from,
      target: link.to,
      ...(topOf(link.to) > topOf(link.from)
        ? { sourceHandle: "bottom-out", targetHandle: "top-in" }
        : { sourceHandle: "left-out", targetHandle: "left-in" }),
      type: "smoothstep",
      label: linkLabel(link),
      className: link.failing ? "bug-edge failing" : "bug-edge",
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 4,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      focusable: false,
    }));
  }, [graph, layout]);

  if (graph.files.length < 2) return null;
  const height = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, layout.height + MARGIN));
  return (
    <section aria-label="Files involved" className="file-graph">
      <p className="inspector-label">Files involved</p>
      <DiagramViewer
        ariaLabel="The files the bug goes through, and how it moves between them"
        bounds={{ x: -ARROW_ROOM, y: 0, width: layout.width + ARROW_ROOM * 2, height: layout.height }}
        edges={edges}
        height={height}
        nodeTypes={nodeTypes}
        nodes={nodes}
      />
    </section>
  );
}
