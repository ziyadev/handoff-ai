import dagre from "@dagrejs/dagre";
import type {
  FlowEdge,
  FlowGraph,
  FlowNode,
} from "@handoff/backend/convex/flowMapModel";
import { noteOf, subtitleOf } from "#/components/flow/flow-words.ts";

// Places the flow map's nodes left to right (You → Handoff → helpers) with
// dagre, so nothing is drawn by hand: a new helper or a hand-off moves the
// rest aside. Card heights follow what each card says (its job and note
// wrap to two lines), so nothing is cut off. Pure, so it is tested without
// a browser.

/** Card widths per kind (px), at the app's body text size. */
const WIDTH: Record<FlowNode["kind"], number> = {
  person: 180,
  start: 300,
  lead: 300,
  team: 300,
  helper: 300,
  tool: 220,
  "other-task": 300,
};
/** The card's padding (p-3), top and bottom. */
const PAD = 24;
/** The mark + name + status row. */
const HEAD = 28;
/** One line of `text-sm` (13.5px × 1.45). */
const LINE = 20;
const GAP = 6;
/** The tool chips' row (h-6) and the gap above it. */
const CHIPS = 38;
/** Average `text-sm` glyph width, for a line-count estimate. */
const GLYPH_PX = 6.6;
const MAX_LINES = 2;
const RANK_GAP = 200;
const NODE_GAP = 32;

/** About how many lines `text` takes in a card `width` wide (at most two). */
const linesOf = (text: string, width: number): number =>
  Math.min(MAX_LINES, Math.max(1, Math.ceil((text.length * GLYPH_PX) / width)));

export interface PlacedNode {
  height: number;
  node: FlowNode;
  width: number;
  x: number;
  y: number;
}

export interface PlacedFlow {
  edges: FlowEdge[];
  height: number;
  nodes: PlacedNode[];
  width: number;
}

export const nodeSize = (node: FlowNode) => {
  const width = WIDTH[node.kind];
  const inner = width - PAD;
  let height = PAD + HEAD + GAP + linesOf(subtitleOf(node), inner) * LINE;
  const note = noteOf(node);
  if (note) {
    height += GAP + linesOf(`${note.lead ?? ""}${note.text}`, inner) * LINE;
  }
  const chips = node.kind !== "person" && node.kind !== "tool";
  if (chips && node.tools.length > 0) {
    height += CHIPS;
  }
  return { width, height };
};

/** Every node with its top-left corner, left to right by who handed to whom. */
export const layoutFlow = (graph: FlowGraph): PlacedFlow => {
  const layout = new dagre.graphlib.Graph();
  layout.setGraph({
    rankdir: "LR",
    ranksep: RANK_GAP,
    nodesep: NODE_GAP,
    marginx: 0,
    marginy: 0,
  });
  layout.setDefaultEdgeLabel(() => ({}));
  const known = new Set<string>();
  for (const node of graph.nodes) {
    known.add(node.id);
    layout.setNode(node.id, nodeSize(node));
  }
  const edges = graph.edges.filter(
    (edge) => known.has(edge.from) && known.has(edge.to)
  );
  for (const edge of edges) {
    layout.setEdge(edge.from, edge.to);
  }
  dagre.layout(layout);
  const nodes = graph.nodes.map((node) => {
    const placed = layout.node(node.id);
    const size = nodeSize(node);
    return {
      node,
      ...size,
      x: (placed?.x ?? 0) - size.width / 2,
      y: (placed?.y ?? 0) - size.height / 2,
    };
  });
  const box = layout.graph();
  return {
    nodes,
    edges,
    width: box.width ?? 0,
    height: box.height ?? 0,
  };
};

/** The fit zoom's floor and ceiling: cards stay readable, never blown up. */
export const FIT_ZOOM_MIN = 0.85;
export const FIT_ZOOM_MAX = 1;
/** Room around the map (px on screen). */
export const FIT_PAD = 32;

/**
 * Where to put the map in a pane: as large as fits between FIT_ZOOM_MIN and
 * FIT_ZOOM_MAX, centred on each axis it fits on. Too big at the floor: it
 * starts from the left (You) and the top, and the person pans.
 */
export const fitViewport = (
  map: { height: number; width: number },
  pane: { height: number; width: number },
  /** A card to keep on screen (the one whose panel is open). */
  keep?: { width: number; x: number }
) => {
  const room = {
    width: Math.max(1, pane.width - FIT_PAD * 2),
    height: Math.max(1, pane.height - FIT_PAD * 2),
  };
  const zoom = Math.min(
    FIT_ZOOM_MAX,
    Math.max(
      FIT_ZOOM_MIN,
      Math.min(room.width / map.width, room.height / map.height)
    )
  );
  const shown = { width: map.width * zoom, height: map.height * zoom };
  const along = (size: number, paneSize: number) =>
    size <= paneSize - FIT_PAD * 2 ? (paneSize - size) / 2 : FIT_PAD;
  let x = along(shown.width, pane.width);
  if (keep) {
    const right = x + (keep.x + keep.width) * zoom;
    const left = x + keep.x * zoom;
    if (right > pane.width - FIT_PAD) {
      x -= right - (pane.width - FIT_PAD);
    } else if (left < FIT_PAD) {
      x += FIT_PAD - left;
    }
  }
  return { x, y: along(shown.height, pane.height), zoom };
};
