import { describe, expect, test } from "bun:test";
import type { FlowGraph, FlowNode } from "@handoff/backend/convex/flowMapModel";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FIT_ZOOM_MIN,
  fitViewport,
  layoutFlow,
  nodeSize,
} from "../src/components/flow/flow-layout.ts";
import { FlowNodeCard } from "../src/components/flow/flow-node.tsx";
import { nodeLabel } from "../src/components/flow/flow-words.ts";
import { threadViewOf } from "../src/components/flow/thread-view-switch.tsx";
import { TooltipProvider } from "../src/components/ui/tooltip.tsx";

// The flow map in the web app: laid out left to right by who handed what to
// whom, each card a real button that says what it is in plain words.

const JARGON = /orchestrat|worker|session/iu;
const ignore = () => undefined;

const node = (more: Partial<FlowNode> & Pick<FlowNode, "id">): FlowNode => ({
  kind: "helper",
  name: "Helper",
  status: "done",
  tools: [],
  ...more,
});

const graph: FlowGraph = {
  mode: "live",
  nodes: [
    node({ id: "you", kind: "person", name: "You" }),
    node({
      id: "agent:lead",
      kind: "lead",
      name: "Handoff",
      status: "working",
    }),
    node({
      id: "agent:a",
      name: "Researcher",
      status: "working",
      activity: "Opening example.com",
      tools: [{ kind: "browser", label: "Browser", uses: 3 }],
    }),
    node({
      id: "agent:b",
      name: "Writer",
      handedBack: "Wrote the summary",
      tools: [{ kind: "app", label: "Orders", uses: 1 }],
    }),
  ],
  edges: [
    {
      id: "e1",
      from: "you",
      to: "agent:lead",
      status: "done",
      label: "Plan it",
    },
    { id: "e2", from: "agent:lead", to: "agent:a", status: "active" },
    { id: "e3", from: "agent:lead", to: "agent:b", status: "done" },
    { id: "e4", from: "agent:lead", to: "agent:gone", status: "done" },
  ],
};

describe("layoutFlow", () => {
  test("places You, then Handoff, then the helpers, left to right", () => {
    const placed = layoutFlow(graph);
    const x = (id: string) =>
      placed.nodes.find((item) => item.node.id === id)?.x ?? Number.NaN;
    expect(x("you")).toBeLessThan(x("agent:lead"));
    expect(x("agent:lead")).toBeLessThan(x("agent:a"));
    expect(x("agent:a")).toBe(x("agent:b"));
    const y = (id: string) =>
      placed.nodes.find((item) => item.node.id === id)?.y ?? Number.NaN;
    expect(y("agent:a")).not.toBe(y("agent:b"));
    expect(placed.width).toBeGreaterThan(0);
  });

  test("drops arrows to cards that aren't on the map", () => {
    const placed = layoutFlow(graph);
    expect(placed.edges.map((edge) => edge.id)).toEqual(["e1", "e2", "e3"]);
  });

  test("a long job or result gets a second line, never a third", () => {
    const short = nodeSize(node({ id: "a", job: "Writes" }));
    const long = nodeSize(
      node({
        id: "b",
        job: "Does the hands-on work: a price list, a stock sheet, a customer email",
      })
    );
    const longer = nodeSize(node({ id: "c", job: "x".repeat(400) }));
    expect(long.height).toBeGreaterThan(short.height);
    expect(longer.height).toBe(long.height);
  });

  test("fits a small map centred at full size, a big one readable from the left", () => {
    const small = fitViewport(
      { width: 400, height: 200 },
      { width: 1000, height: 600 }
    );
    expect(small).toEqual({ x: 300, y: 200, zoom: 1 });
    const big = fitViewport(
      { width: 3000, height: 400 },
      { width: 900, height: 600 }
    );
    expect(big.zoom).toBe(FIT_ZOOM_MIN);
    expect(big.x).toBe(32);
    expect(big.y).toBeCloseTo((600 - 400 * FIT_ZOOM_MIN) / 2);
  });

  test("keeps the card whose panel is open on screen", () => {
    const view = fitViewport(
      { width: 1200, height: 300 },
      { width: 700, height: 600 },
      { x: 900, width: 300 }
    );
    expect(view.x + (900 + 300) * view.zoom).toBeLessThanOrEqual(700 - 32);
  });

  test("gives a card with a result line more room", () => {
    const plain = nodeSize(node({ id: "a" }));
    const tall = nodeSize(node({ id: "b", handedBack: "Done" }));
    expect(tall.height).toBeGreaterThan(plain.height);
  });
});

describe("FlowNodeCard", () => {
  const html = (item: FlowNode) =>
    renderToStaticMarkup(
      <TooltipProvider>
        <FlowNodeCard node={item} onSelect={ignore} selected={false} />
      </TooltipProvider>
    );

  test("is a button with its status, live line and tool chips", () => {
    const markup = html(graph.nodes[2] as FlowNode);
    expect(markup).toContain("<button");
    expect(markup).toContain('data-status="working"');
    expect(markup).toContain("flow-pulse");
    expect(markup).toContain("Opening example.com");
    expect(markup).toContain('data-flow-tool="browser"');
  });

  test("shows what a finished helper handed back", () => {
    const markup = html(graph.nodes[3] as FlowNode);
    expect(markup).toContain("Handed back");
    expect(markup).toContain("Wrote the summary");
    expect(markup).not.toContain("flow-pulse");
  });

  test("says it in plain words for screen readers", () => {
    const label = nodeLabel(graph.nodes[2] as FlowNode);
    expect(label).toBe(
      "Researcher. Helper. Working. Opening example.com. Uses Browser"
    );
    expect(label).not.toMatch(JARGON);
  });
});

describe("threadViewOf", () => {
  const change = () => undefined;
  const id = "t1" as Parameters<typeof threadViewOf>[0];

  test("opens the map only for a saved task on a page that can switch", () => {
    expect(threadViewOf(id, change, "flow").flowShown).toBe(true);
    expect(threadViewOf(undefined, change, "flow").view).toBe("chat");
    expect(threadViewOf(id, undefined, "flow").view).toBe("chat");
    expect(threadViewOf(id, change, undefined)).toMatchObject({
      chatHidden: undefined,
      view: "chat",
    });
  });
});
