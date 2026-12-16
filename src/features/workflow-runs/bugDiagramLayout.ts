/**
 * Lays out a {@link BugDiagram} top to bottom for React Flow, in layers: each
 * box sits one layer below the furthest box leading to it, each layer is
 * ordered to cross as few arrows as it can, and each box sits under the
 * boxes leading to it. The diagrams are small (a dozen boxes at most), so a
 * plain layered layout is enough and no layout library is needed.
 */
import { MarkerType, type Edge, type Node } from "@xyflow/react";

import type { BugDiagram, BugDiagramNodeKind } from "./types";

export const BOX_WIDTH = 210;
const COLUMN_GAP = 36;
/** The space between layers, for the arrows and their labels. */
const LAYER_GAP = 56;
/** A box's height, in pixels, until it has been drawn and measured. */
export const UNMEASURED_BOX_HEIGHT = 64;
/** Sweeps up and down the layers to untangle arrows; a few settle a small diagram. */
const ORDERING_SWEEPS = 4;

/** Each drawn box's height in pixels, by its id. */
export type BoxHeights = ReadonlyMap<string, number>;

export type BugBoxData = {
  id: string;
  kind: BugDiagramNodeKind;
  label: string;
  detail: string | null;
  /** `file:line`, when one place in the code does it. */
  location: string | null;
  /** Reports the box's drawn height, which places the layers below it. */
  onMeasure: (id: string, height: number) => void;
};

export type BugBoxFlowNode = Node<BugBoxData, "bugBox">;

export type BugDiagramLayout = {
  /** Each box's top-left corner, in pixels. */
  positions: Map<string, { x: number; y: number }>;
  width: number;
  height: number;
};

export type Link = { from: string; to: string };

/**
 * The edges with any loop turned around, so that ranks can be counted: an
 * edge back to a box still being visited (a retry, say) would otherwise
 * make the ranking go round forever.
 */
function withoutLoops(ids: string[], links: Link[]): Link[] {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const turned = new Set<Link>();
  const visit = (id: string) => {
    visiting.add(id);
    for (const link of links.filter((each) => each.from === id)) {
      if (visiting.has(link.to)) turned.add(link);
      else if (!visited.has(link.to)) visit(link.to);
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of ids) if (!visited.has(id)) visit(id);
  return links.map((link) => turned.has(link) ? { from: link.to, to: link.from } : link);
}

/** Each box's layer: one below the furthest box leading to it, the starts at 0. */
export function layersOf(ids: string[], links: Link[]): Map<string, number> {
  const forward = withoutLoops(ids, links);
  const layer = new Map(ids.map((id) => [id, 0]));
  const waiting = new Map(ids.map((id) => [id, forward.filter((link) => link.to === id).length]));
  const ready = ids.filter((id) => waiting.get(id) === 0);
  while (ready.length) {
    const id = ready.shift()!;
    for (const link of forward.filter((each) => each.from === id)) {
      layer.set(link.to, Math.max(layer.get(link.to)!, layer.get(id)! + 1));
      waiting.set(link.to, waiting.get(link.to)! - 1);
      if (waiting.get(link.to) === 0) ready.push(link.to);
    }
  }
  return layer;
}

/**
 * The boxes of each layer, left to right. They start in the order the review
 * gave them, then each layer is sorted by where its neighbours in the layer
 * above (going down) or below (going up) sit, which uncrosses most arrows.
 */
export function orderedLayers(ids: string[], links: Link[], layer: Map<string, number>): string[][] {
  const count = Math.max(0, ...layer.values()) + 1;
  const layers: string[][] = Array.from({ length: count }, () => []);
  for (const id of ids) layers[layer.get(id)!].push(id);
  const placeOf = () => new Map(layers.flatMap((row) => row.map((id, index) => [id, index] as const)));
  const sortBy = (row: string[], neighbours: (id: string) => string[]) => {
    const place = placeOf();
    const centre = (id: string) => {
      const around = neighbours(id).map((each) => place.get(each)!);
      return around.length ? around.reduce((sum, each) => sum + each, 0) / around.length : place.get(id)!;
    };
    const centres = new Map(row.map((id) => [id, centre(id)]));
    row.sort((left, right) => centres.get(left)! - centres.get(right)!);
  };
  const above = (id: string) => links.filter((link) => link.to === id && layer.get(link.from)! < layer.get(id)!).map((link) => link.from);
  const below = (id: string) => links.filter((link) => link.from === id && layer.get(link.to)! > layer.get(id)!).map((link) => link.to);
  for (let sweep = 0; sweep < ORDERING_SWEEPS; sweep += 1) {
    if (sweep % 2 === 0) for (let index = 1; index < count; index += 1) sortBy(layers[index], above);
    else for (let index = count - 2; index >= 0; index -= 1) sortBy(layers[index], below);
  }
  return layers;
}

/**
 * Where each box goes. Layers are as tall as their tallest box. Each box
 * aims for the middle of the boxes leading to it, then the layer is spread
 * so no two boxes overlap and shifted back toward where its boxes aimed.
 */
export function layOut(diagram: BugDiagram, heights: BoxHeights): BugDiagramLayout {
  return layOutBoxes(diagram.nodes.map((node) => node.id), diagram.edges.map(({ from, to }) => ({ from, to })), heights);
}

/**
 * Lays out any boxes joined by arrows the way `layOut` lays out a bug's
 * diagram, for boxes `boxWidth` pixels wide.
 */
export function layOutBoxes(ids: string[], links: Link[], heights: BoxHeights, boxWidth = BOX_WIDTH): BugDiagramLayout {
  const layer = layersOf(ids, links);
  const layers = orderedLayers(ids, links, layer);
  const heightOf = (id: string) => heights.get(id) ?? UNMEASURED_BOX_HEIGHT;
  const positions = new Map<string, { x: number; y: number }>();
  const centreOf = (id: string) => positions.get(id)!.x + boxWidth / 2;

  let top = 0;
  for (const row of layers) {
    const aims = row.map((id, index) => {
      const leading = links.filter((link) => link.to === id && positions.has(link.from)).map((link) => centreOf(link.from));
      return leading.length
        ? leading.reduce((sum, each) => sum + each, 0) / leading.length
        : index * (boxWidth + COLUMN_GAP) + boxWidth / 2;
    });
    const centres: number[] = [];
    aims.forEach((aim, index) => {
      const earliest = index === 0 ? -Infinity : centres[index - 1] + boxWidth + COLUMN_GAP;
      centres.push(Math.max(aim, earliest));
    });
    const drift = centres.reduce((sum, centre, index) => sum + aims[index] - centre, 0) / centres.length;
    row.forEach((id, index) => positions.set(id, { x: centres[index] + drift - boxWidth / 2, y: top }));
    top += Math.max(...row.map(heightOf)) + LAYER_GAP;
  }

  const left = Math.min(...[...positions.values()].map((position) => position.x));
  for (const position of positions.values()) position.x -= left;
  const width = Math.max(...[...positions.values()].map((position) => position.x)) + boxWidth;
  return { positions, width, height: Math.max(0, top - LAYER_GAP) };
}

export function toBugNodes(diagram: BugDiagram, layout: BugDiagramLayout, onMeasure: BugBoxData["onMeasure"]): BugBoxFlowNode[] {
  return diagram.nodes.map((node) => ({
    id: node.id,
    type: "bugBox",
    position: layout.positions.get(node.id) ?? { x: 0, y: 0 },
    data: {
      id: node.id,
      kind: node.kind,
      label: node.label,
      detail: node.detail,
      location: node.file && node.line ? `${node.file}:${node.line}` : null,
      onMeasure,
    },
    draggable: false,
    selectable: false,
  }));
}

/**
 * An arrow per edge, with the branch or what passes along on it; arrows into
 * a failure are red. An arrow down goes from a box's bottom to the next one's
 * top; one back up, such as a retry, leaves and enters by the left side, so
 * it curves around the boxes instead of through them.
 */
export function toBugEdges(diagram: BugDiagram, layout: BugDiagramLayout): Edge[] {
  const failures = new Set(diagram.nodes.filter((node) => node.kind === "failure").map((node) => node.id));
  const topOf = (id: string) => layout.positions.get(id)?.y ?? 0;
  return diagram.edges.map((edge) => ({
    id: `${edge.from}->${edge.to}`,
    source: edge.from,
    target: edge.to,
    ...(topOf(edge.to) > topOf(edge.from)
      ? { sourceHandle: "bottom-out", targetHandle: "top-in" }
      : { sourceHandle: "left-out", targetHandle: "left-in" }),
    type: "smoothstep",
    label: edge.label ?? undefined,
    className: failures.has(edge.to) ? "bug-edge failing" : "bug-edge",
    labelBgPadding: [6, 3] as [number, number],
    labelBgBorderRadius: 4,
    markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
    focusable: false,
  }));
}
