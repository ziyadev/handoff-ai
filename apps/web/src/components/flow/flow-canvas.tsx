import "@xyflow/react/dist/base.css";
import type {
  FlowEdge,
  FlowGraph,
  FlowNode,
} from "@handoff/backend/convex/flowMapModel";
import {
  Add01Icon,
  CenterFocusIcon,
  MinusSignIcon,
} from "@hugeicons/core-free-icons";
import type { Edge, EdgeProps, Node, NodeProps } from "@xyflow/react";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import { cn } from "cn";
import {
  createContext,
  memo,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { fitViewport, layoutFlow } from "#/components/flow/flow-layout.ts";
import { FlowNodeCard } from "#/components/flow/flow-node.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// The flow map's canvas (@xyflow/react, laid out by dagre in flow-layout.ts):
// cards are real buttons (Tab moves between them, Enter opens one), arrows
// show who handed what to whom and run while that work is going. Panning
// and zoom are for looking around; nothing can be dragged or rewired, since
// the map is what happened, not a drawing. Loaded on its own when a map
// opens (it carries the graph libraries).

interface CardData extends Record<string, unknown> {
  node: FlowNode;
}
interface ArrowData extends Record<string, unknown> {
  edge: FlowEdge;
}
type CardNode = Node<CardData, "card">;
type ArrowEdge = Edge<ArrowData, "arrow">;

/** The selection and its setter, read by every card without re-laying the map. */
const SelectContext = createContext<{
  onSelect: (id: string) => void;
  selectedId: string | undefined;
}>({ onSelect: () => undefined, selectedId: undefined });

const HIDDEN_HANDLE =
  "!pointer-events-none !size-px !min-h-0 !min-w-0 !border-0 !bg-transparent";

const CardView = ({ data }: NodeProps<CardNode>) => {
  const { onSelect, selectedId } = use(SelectContext);
  return (
    <>
      <Handle
        className={HIDDEN_HANDLE}
        isConnectable={false}
        position={Position.Left}
        type="target"
      />
      <FlowNodeCard
        node={data.node}
        onSelect={onSelect}
        selected={selectedId === data.node.id}
      />
      <Handle
        className={HIDDEN_HANDLE}
        isConnectable={false}
        position={Position.Right}
        type="source"
      />
    </>
  );
};
const Card = memo(CardView);

const ARROW_CLASS: Record<FlowEdge["status"], string> = {
  active: "flow-edge-active stroke-brand",
  done: "stroke-border-strong",
  planned: "stroke-fg-4 [stroke-dasharray:4_5]",
  failed: "stroke-red",
};

const ArrowView = ({
  data,
  sourcePosition,
  sourceX,
  sourceY,
  targetPosition,
  targetX,
  targetY,
}: EdgeProps<ArrowEdge>) => {
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const edge = data?.edge;
  const status = edge?.status ?? "done";
  return (
    <>
      <BaseEdge
        className={cn("fill-none [stroke-width:1.5]", ARROW_CLASS[status])}
        markerEnd={`url(#flow-arrow-${status})`}
        path={path}
      />
      {edge?.label ? (
        <EdgeLabelRenderer>
          <span
            className="bg-background text-fg-2 nodrag nopan pointer-events-none absolute line-clamp-2 w-max max-w-[170px] rounded-md border px-2 py-0.5 text-center text-xs leading-[1.4] text-balance"
            data-status={status}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            title={edge.label}
          >
            {edge.label}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
};
const Arrow = memo(ArrowView);

const NODE_TYPES = { card: Card };
/**
 * Without a click handler the canvas makes its cards ignore the pointer
 * (nothing to select or drag); the card's own button does the work.
 */
const letCardsTakeClicks = () => undefined;
const EDGE_TYPES = { arrow: Arrow };

const ARROW_FILL: Record<FlowEdge["status"], string> = {
  active: "var(--brand)",
  done: "var(--border-strong)",
  planned: "var(--fg-4)",
  failed: "var(--red)",
};

/** Arrowheads in each status colour (markers can't read CSS classes). */
const ArrowHeads = () => (
  <svg aria-hidden="true" className="absolute size-0">
    <defs>
      {Object.entries(ARROW_FILL).map(([status, fill]) => (
        <marker
          id={`flow-arrow-${status}`}
          key={status}
          markerHeight="8"
          markerUnits="userSpaceOnUse"
          markerWidth="8"
          orient="auto-start-reverse"
          refX="7"
          refY="4"
          viewBox="0 0 8 8"
        >
          <path d="M0,0 L8,4 L0,8 Z" style={{ fill }} />
        </marker>
      ))}
    </defs>
  </svg>
);

const EDGE_WORD: Record<FlowEdge["status"], string> = {
  active: "in progress",
  done: "done",
  planned: "planned",
  failed: "didn't finish",
};

/**
 * The arrows in words, for screen readers (the drawing itself is hidden
 * from them): "Handoff handed Researcher: Check the menu (in progress)".
 */
const HandoffList = ({ graph }: { graph: FlowGraph }) => {
  const names = new Map(graph.nodes.map((node) => [node.id, node.name]));
  return (
    <ul aria-label="Who handed what to whom" className="sr-only">
      {graph.edges.map((edge) => (
        <li
          data-flow-edge={edge.id}
          data-from={edge.from}
          data-status={edge.status}
          data-to={edge.to}
          key={edge.id}
        >
          {names.get(edge.from) ?? "Someone"}{" "}
          {graph.mode === "plan" ? "hands to" : "handed to"}{" "}
          {names.get(edge.to) ?? "someone"}
          {edge.label ? `: ${edge.label}` : ""} ({EDGE_WORD[edge.status]})
        </li>
      ))}
    </ul>
  );
};

/** Padding is in pixels (a bare number), not a fraction. */
const FIT_DURATION_MS = 260;

interface PaneSize {
  height: number;
  width: number;
}

/** The pane's size: the side panel opening, the window resizing, a tab shown. */
const usePaneSize = (element: HTMLElement | null): PaneSize | undefined => {
  const [size, setSize] = useState<PaneSize | undefined>();
  useEffect(() => {
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect;
      if (box && box.width > 0 && box.height > 0) {
        setSize({ width: box.width, height: box.height });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return size;
};

/** Fits the map again when cards come or go, or the pane changes size. */
const FitOnChange = ({
  keep,
  map,
  pane,
  signature,
}: {
  keep?: { width: number; x: number };
  map: PaneSize;
  pane: PaneSize | undefined;
  signature: string;
}) => {
  const { setViewport } = useReactFlow();
  const fitted = useRef(false);
  useEffect(() => {
    if (!pane || signature === "") {
      return;
    }
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    // The first fit lands at once; later ones glide.
    const duration = reduced || !fitted.current ? 0 : FIT_DURATION_MS;
    fitted.current = true;
    setViewport(fitViewport(map, pane, keep), { duration });
  }, [keep, map, pane, setViewport, signature]);
  return null;
};

const ZoomButtons = ({ onFit }: { onFit: () => void }) => {
  const { zoomIn, zoomOut } = useReactFlow();
  const onZoomIn = useCallback(() => zoomIn(), [zoomIn]);
  const onZoomOut = useCallback(() => zoomOut(), [zoomOut]);
  return (
    <div className="bg-background absolute bottom-3 left-3 z-10 flex items-center gap-0.5 rounded-lg border p-0.5 shadow-xs">
      <Button
        aria-label="Zoom in"
        onClick={onZoomIn}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={Add01Icon} />
      </Button>
      <Button
        aria-label="Zoom out"
        onClick={onZoomOut}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={MinusSignIcon} />
      </Button>
      <Button
        aria-label="Fit the map"
        onClick={onFit}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={CenterFocusIcon} />
      </Button>
    </div>
  );
};

export interface FlowCanvasProps {
  className?: string;
  graph: FlowGraph;
  /** Read by screen readers before the cards ("How this task flows"). */
  label: string;
  onSelect: (id: string) => void;
  selectedId?: string;
}

const FlowCanvasInner = ({
  className,
  graph,
  label,
  onSelect,
  selectedId,
}: FlowCanvasProps) => {
  const placed = useMemo(() => layoutFlow(graph), [graph]);
  const nodes = useMemo<CardNode[]>(
    () =>
      placed.nodes.map((item) => ({
        id: item.node.id,
        type: "card",
        position: { x: item.x, y: item.y },
        width: item.width,
        height: item.height,
        data: { node: item.node },
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
      })),
    [placed]
  );
  const edges = useMemo<ArrowEdge[]>(
    () =>
      placed.edges.map((edge) => ({
        id: edge.id,
        source: edge.from,
        target: edge.to,
        type: "arrow",
        data: { edge },
        selectable: false,
        focusable: false,
      })),
    [placed]
  );
  const [paneEl, setPaneEl] = useState<HTMLElement | null>(null);
  const pane = usePaneSize(paneEl);
  const map = useMemo(
    () => ({ width: placed.width, height: placed.height }),
    [placed.width, placed.height]
  );
  // Refit when the cards change, not on every status tick.
  const signature = placed.nodes
    .map((item) => `${item.node.id}:${item.height}`)
    .join("|");
  const keepNode = placed.nodes.find((item) => item.node.id === selectedId);
  const keepX = keepNode?.x;
  const keepWidth = keepNode?.width;
  const keep = useMemo(
    () =>
      keepX === undefined || keepWidth === undefined
        ? undefined
        : { x: keepX, width: keepWidth },
    [keepX, keepWidth]
  );
  const [fitTick, setFitTick] = useState(0);
  const refit = useCallback(() => setFitTick((tick) => tick + 1), []);
  const select = useMemo(
    () => ({ onSelect, selectedId }),
    [onSelect, selectedId]
  );
  return (
    <SelectContext value={select}>
      <section
        aria-label={label}
        className={cn("bg-sunken relative size-full", className)}
        data-flow-map={graph.mode}
        ref={setPaneEl}
      >
        <ArrowHeads />
        <HandoffList graph={graph} />
        <ReactFlow
          edges={edges}
          edgesFocusable={false}
          edgeTypes={EDGE_TYPES}
          elementsSelectable={false}
          maxZoom={1.6}
          minZoom={0.3}
          nodes={nodes}
          nodesConnectable={false}
          nodesDraggable={false}
          nodesFocusable={false}
          nodeTypes={NODE_TYPES}
          onNodeClick={letCardsTakeClicks}
          proOptions={{ hideAttribution: true }}
          zoomOnDoubleClick={false}
        >
          <Background
            color="var(--border-strong)"
            gap={18}
            size={1}
            variant={BackgroundVariant.Dots}
          />
          <FitOnChange
            keep={keep}
            map={map}
            pane={pane}
            signature={`${signature}#${fitTick}`}
          />
          <ZoomButtons onFit={refit} />
        </ReactFlow>
      </section>
    </SelectContext>
  );
};

/** The map, laid out left to right; a click on a card selects it. */
export const FlowCanvas = (props: FlowCanvasProps) => (
  <ReactFlowProvider>
    <FlowCanvasInner {...props} />
  </ReactFlowProvider>
);
