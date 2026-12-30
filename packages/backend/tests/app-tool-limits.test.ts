import { describe, expect, mock, test } from "bun:test";
import type { ModelMessage, ToolSet } from "ai";
import { asSchema } from "ai";
import { CUSTOM_FILES_TOTAL_MAX } from "../convex/appFiles";
import { CUSTOM_HTML_MAX, checkApp } from "../convex/appModel";
import {
  guardToolInputs,
  HISTORY_PART_MAX,
  sanitizeMessage,
  TOOL_INPUT_STRING_MAX,
} from "../convex/orchestratorHistory";
import { kioskApp, kioskSpecApp } from "./fixtures/apps";

// create_app / update_app as the orchestrator calls them: the AI SDK checks
// the input against the tool's schema, then guardToolInputs (limits from
// that same schema) runs it. A custom app far over 4 KB goes through, one
// over the app's real max is refused, and the replayed call stays clipped.

const calls: { input: unknown; name: string }[] = [];
mock.module("../convex/artifactCalls", () => ({
  artifactCalls: () =>
    new Proxy(
      {},
      {
        get:
          (_target, name: string) =>
          (input: unknown): Promise<unknown> => {
            calls.push({ name, input });
            return Promise.resolve({ title: "Front Desk Check-in" });
          },
      }
    ),
}));

const { buildArtifactTools } = await import("../convex/artifactTools");

/** The most a tool's schema as sent may weigh (JSON chars, ~4 per token). */
const SENT_SCHEMA_MAX = 80_000;

const scope = {
  threadId: "thread_1",
  turn: { posted: 0, toolCalls: [], actions: [] },
};
const tools: ToolSet = guardToolInputs(
  buildArtifactTools({} as never, scope as never)
);

/** An HTML page of about `size` characters. */
const pageOf = (size: number): string => {
  const head = "<!doctype html><html><body><h1>Check-in</h1><!-- ";
  const tail = " --></body></html>";
  return `${head}${"x".repeat(size - head.length - tail.length)}${tail}`;
};

/** The SDK's schema check, then the (guarded) execute. */
const call = async (name: string, input: unknown) => {
  const tool = tools[name];
  if (!tool?.execute) {
    throw new Error(`no tool ${name}`);
  }
  const schema = asSchema(tool.inputSchema);
  const checked = (await schema.validate?.(input)) ?? { success: true };
  const result: unknown = await tool.execute(input, {
    toolCallId: "c1",
    messages: [],
  });
  return { valid: checked.success, result };
};

const refusal = (result: unknown): string =>
  result && typeof result === "object" && "error" in result
    ? String(result.error)
    : "";

/** The kiosk as a spec app whose one custom component is `screen`. */
const kioskWith = (screen: Record<string, unknown>) => {
  const app = kioskSpecApp("artifacts:1");
  return {
    ...app,
    components: { screen: { type: "custom", height: "full", ...screen } },
  };
};

describe("create_app with a large custom component", () => {
  test("a 50 KB custom component is accepted and reaches create_app whole", async () => {
    const app = kioskWith({ html: pageOf(50_000) });
    expect(checkApp(app).ok).toBe(true);
    calls.length = 0;
    const { valid, result } = await call("create_app", { app });
    expect(valid).toBe(true);
    expect(refusal(result)).toBe("");
    expect(calls).toHaveLength(1);
    const [first] = calls;
    const sent = first?.input as
      | { app?: { components?: { screen?: { html?: string } } } }
      | undefined;
    expect(sent?.app?.components?.screen?.html?.length).toBe(50_000);
  });

  test("one over the real max (CUSTOM_HTML_MAX) is still refused", async () => {
    const app = {
      ...kioskApp("artifacts:1"),
      html: pageOf(CUSTOM_HTML_MAX + 1),
    };
    calls.length = 0;
    const { valid, result } = await call("create_app", { app });
    expect(valid).toBe(false);
    expect(refusal(result)).toContain("app.html is too long");
    expect(refusal(result)).toContain("call create_app again");
    expect(calls).toHaveLength(0);
  });

  test("multi-file components: files far over 4 KB; none over the whole app's max", async () => {
    const files = { "index.html": pageOf(60_000), "app.js": "x".repeat(9000) };
    calls.length = 0;
    const ok = await call("create_app", { app: kioskWith({ files }) });
    expect(ok.valid).toBe(true);
    expect(refusal(ok.result)).toBe("");
    const tooBig = await call("create_app", {
      app: kioskWith({
        files: { "index.html": pageOf(CUSTOM_FILES_TOTAL_MAX + 1) },
      }),
    });
    expect(refusal(tooBig.result)).toContain(
      "app.components.screen.files.index.html"
    );
    expect(calls).toHaveLength(1);
  });
});

describe("update_app with large content", () => {
  test("a whole new custom app, a patched html and file edits go through", async () => {
    calls.length = 0;
    const html = pageOf(40_000);
    const inputs = [
      { app_id: "a1", app: { ...kioskApp("artifacts:1"), html } },
      {
        app_id: "a1",
        patch: [{ op: "replace", path: "/html", value: html }],
      },
      {
        app_id: "a1",
        files: [
          { op: "write", path: "index.html", content: html },
          { op: "edit", path: "app.js", find: "a", replace: "y".repeat(8000) },
        ],
      },
    ];
    // One at a time: `calls` records them in order.
    const results: Awaited<ReturnType<typeof call>>[] = [];
    for (const input of inputs) {
      // biome-ignore lint/performance/noAwaitInLoops: sequential on purpose
      results.push(await call("update_app", input));
    }
    for (const { valid, result } of results) {
      expect(valid).toBe(true);
      expect(refusal(result)).toBe("");
    }
    expect(calls).toHaveLength(inputs.length);
  });

  test("a field with no declared max still gets the default", async () => {
    calls.length = 0;
    const { result } = await call("update_app", {
      app_id: "a1",
      change: "x".repeat(TOOL_INPUT_STRING_MAX + 1),
    });
    expect(refusal(result)).toContain("change is too long");
    expect(calls).toHaveLength(0);
  });
});

describe("replaying a large create_app call", () => {
  test("the stored call keeps the app; what is replayed is clipped", () => {
    const html = pageOf(100_000);
    const input = { app: { ...kioskApp("artifacts:1"), html } };
    const message: ModelMessage = {
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "c1", toolName: "create_app", input },
      ],
    };
    for (const currentTurn of [false, true]) {
      const replayed = sanitizeMessage(message, {
        dropReasoning: !currentTurn,
        currentTurn,
      });
      const [part] = (replayed?.content ?? []) as { input: unknown }[];
      // Clipped to about HISTORY_PART_MAX (plus the clip markers).
      expect(JSON.stringify(part?.input).length).toBeLessThan(
        HISTORY_PART_MAX * 1.2
      );
    }
    expect(input.app.html.length).toBe(100_000);
  });
});

describe("what the model is sent for the app tools", () => {
  test("create_app's shared parts go once: its schema stays small", async () => {
    const sent = JSON.stringify(
      await asSchema(tools.create_app?.inputSchema as never).jsonSchema
    );
    // Inlined it was ~440 KB (100k+ tokens on every chat request).
    expect(sent.length).toBeLessThan(SENT_SCHEMA_MAX);
    expect(sent).toContain('"$ref"');
    // A schema with nothing much to share is sent as it was.
    const artifact = JSON.stringify(
      await asSchema(tools.create_artifact?.inputSchema as never).jsonSchema
    );
    expect(artifact).not.toContain('"$ref"');
  });

  test("the whole tool list a chat turn sends stays bounded", async () => {
    const sizes = await Promise.all(
      Object.values(tools).map(
        async (tool) =>
          JSON.stringify(await asSchema(tool.inputSchema as never).jsonSchema)
            .length
      )
    );
    const total = sizes.reduce((sum, size) => sum + size, 0);
    expect(total).toBeLessThan(SENT_SCHEMA_MAX * 2);
  });
});
