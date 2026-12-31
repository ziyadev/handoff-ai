import dagre from "@dagrejs/dagre";
import type {
  FlowEdge,
  FlowGraph,
  FlowNode,
} from "@handoff/backend/convex/flowMapModel";

// Places the flow map's nodes left to right (You → Handoff → helpers) with
// dagre, so nothing is drawn by hand: a new helper or a hand-off moves the
// rest aside. Pure, so it is tested without a browser.

/** Card sizes per kind (px). Taller cards hold the result or the live line. */
const SIZE: Record<FlowNode["kind"], { height: number; width: number }> = {
  person: { width: 168, height: 64 },
  start: { width: 220, height: 76 },
  lead: { width: 264, height: 112 },
  team: { width: 248, height: 112 },
  helper: { width: 248, height: 112 },
  tool: { width: 176, height: 64 },
  "other-task": { width: 232, height: 96 },
};
/** Room for the result line under a card's tools. */
const RESULT_EXTRA = 26;
const RANK_GAP = 120;
const NODE_GAP = 28;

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
  const base = SIZE[node.kind];
  const tall =
    node.kind !== "person" &&
    node.kind !== "tool" &&
    Boolean(node.handedBack || node.waitingOn);
  return {
    width: base.width,
    height: base.height + (tall ? RESULT_EXTRA : 0),
  };
};

/** Every node with its top-left corner, left to right by who handed to whom. */
export const layoutFlow = (graph: FlowGraph): PlacedFlow => {
  const layout = new dagre.graphlib.Graph();
  layout.setGraph({
    rankdir: "LR",
    ranksep: RANK_GAP,
    nodesep: NODE_GAP,
    marginx: 24,
    marginy: 24,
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
