import type { ToolSet } from "ai";
import { tool as aiTool, jsonSchema } from "ai";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { env, internalMutation, internalQuery } from "./_generated/server";
import { browserEventText, siteOf } from "./browserModel";
import { isDesktop } from "./harnessFallback";
import { workerConfigured } from "./harnessWorker";
import { matchApproval } from "./orchestratorContext";
import type { McpBridgeOptions, McpToolResult } from "./orchestratorMcp";
import { clipText, isMcpWriteApproval } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { threadPermissionOf } from "./threadCore";
import { threadBrowserGroup } from "./threadModel";
import { permissionGate } from "./threadPermissions";

// The web browser for Handoff's own agents in Convex (the lead of a chat or
// a task, a team lead), docs/browser.md. Every agent gets the browser the
// same way: helper agents' runs get the runtime's `browser` MCP server
// (packages/runtime/src/browser-spec.ts), and an orchestrator turn calls the
// very same server, `/browser/mcp` on the desktop runtime, with a bearer
// token for its access. The runtime's proxy enforces everything there as for
// any agent: the declared `effect` and Ask me first, the network check that
// holds back what a "look" call's page sends, the sign-in page refusal, the
// agent's own tab. Nothing here is a second browser path.
//
// - Access, as a helper agent's turn gets it: Plan only mode looks only; a
//   person's unused yes (an approval for `{kind: "mcp_write", tool:
//   "browser"}`) is `approved`; otherwise `act`, where a change on the Ask
//   me first list is refused by the proxy until a person says yes.
// - One MCP session per orchestrator agent of a thread, kept across its
//   turns (`browserSessions`), so its tab stays its own.
// - Live: the step shows what it does ("Opening x.com"), and the thread gets
//   "used the browser · opened x.com", as for helper agents.

/** Same as the runtime's BROWSER_MCP_PATH and BROWSER_TOKEN_LABEL. */
const BROWSER_MCP_PATH = "/browser/mcp";
const TOKEN_LABEL = "handoff-browser";
/** Same as the runtime's BROWSER_SESSION_HEADER. */
const SESSION_HEADER = "X-Handoff-Session";
/**
 * Same as the runtime's BROWSER_INLINE_HEADER: Convex can't read the
 * snapshot files Playwright saves, so the proxy puts them in the answer.
 */
const INLINE_HEADER = "X-Handoff-Inline-Files";
/**
 * Same as the runtime's BROWSER_GROUP_*_HEADER: the thread's tab group in
 * the person's own browser (docs/browser.md "Your own browser"), the same
 * one its task agents use (the runtime keys theirs by thread too).
 */
const GROUP_KEY_HEADER = "X-Handoff-Group-Key";
const GROUP_TITLE_HEADER = "X-Handoff-Group-Title";

/**
 * The longest one browser call may take. The proxy gives up on a call after
 * 60 s (CALL_DEADLINE_MS) and answers why; this leaves it room for that,
 * and stays under the model's silence clock (MODEL_SILENCE_MS, 90 s), so a
 * slow call ends as a tool error the model reads, never as a dead turn.
 */
export const BROWSER_CALL_MAX_MS = 75_000;
/** What a call leaves of the turn's time for the model to answer after it. */
export const BROWSER_CALL_RESERVE_MS = 20_000;
/** A call with less time than this isn't started (it couldn't finish). */
export const BROWSER_CALL_MIN_MS = 5000;

/**
 * How long a browser call may take now: BROWSER_CALL_MAX_MS, or less near
 * the end of the turn, so the call ends (with a tool error) before the
 * turn's own clock would cut it off mid-call. Undefined: no time is left
 * for one.
 */
export const browserCallTimeoutMs = (
  timeLeftMs: number | undefined
): number | undefined => {
  const room =
    timeLeftMs === undefined
      ? BROWSER_CALL_MAX_MS
      : Math.min(BROWSER_CALL_MAX_MS, timeLeftMs - BROWSER_CALL_RESERVE_MS);
  return room < BROWSER_CALL_MIN_MS ? undefined : room;
};

/** The tool error of a call that didn't answer in time. */
export const browserTimeoutText = (label: string, ms: number): string =>
  `The browser didn't answer within ${Math.round(ms / 1000)} s (${label}), so Handoff stopped waiting for it. It is unknown whether it finished: take a snapshot to check before doing it again, or tell the person the site is too slow right now.`;

/** The tool error of a call there was no time left for in this turn. */
export const NO_TIME_TEXT =
  "No time is left in this turn for another browser call. Nothing was done; it goes on in your next turn.";
const LIST_TIMEOUT_MS = 15_000;
/** Page snapshots are what the agent reads: more room than other MCP results. */
const RESULT_MAX = 16_000;
const ERROR_MAX = 1200;
const TRAILING_SLASHES = /\/+$/u;
const BASE64_PADDING = /[=]+$/u;
const UNDERSCORES = /_+/gu;
/** The page a result says the tab is on (`- Page URL: …`). */
const PAGE_URL = /^- Page URL: (?<url>\S+)/mu;

/**
 * The tools an orchestrator gets: looking, tabs, and acting on a page.
 * Not the sign-in request (it waits on a helper run's card; an
 * orchestrator asks the person with request_human instead), nor code.
 */
export const ORCHESTRATOR_BROWSER_TOOLS: readonly string[] = [
  "browser_navigate",
  "browser_navigate_back",
  "browser_snapshot",
  "browser_take_screenshot",
  "browser_tabs",
  "browser_wait_for",
  "browser_click",
  "browser_type",
  "browser_fill_form",
  "browser_select_option",
  "browser_press_key",
  "browser_hover",
  "browser_handle_dialog",
];

/** The approval purpose that lets one change through (`approved`). */
export const BROWSER_APPROVAL_TOOL = "browser";

export const BROWSER_INSTRUCTIONS =
  "Web browser: the browser_* tools drive the Handoff browser on this computer, a window the person can watch, with the sites they signed in to. Use it yourself whenever an ask needs a website: open tabs, go to addresses, click, type, fill in forms and read pages (browser_snapshot), then answer from what you saw. Never tell the person you can't use their browser, and don't hand them a link to do it themselves. Say each action's effect honestly (look or change, with ask_first). At a sign-in page, ask the person to sign in in that window (request_human) and never type or ask for a password.";

export type BrowserAccess = "act" | "approved" | "look";

const base64url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(BASE64_PADDING, "");

/** The runtime's browser token for `access` (browserToken there). */
export const browserTokenFor = async (
  secret: string,
  access: BrowserAccess
): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const label = access === "act" ? TOKEN_LABEL : `${TOKEN_LABEL}:${access}`;
  return base64url(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(label))
  );
};

// ---- What the turn may do ------------------------------------------------------------

const MAX_APPROVALS = 20;

export interface BrowserGate {
  approvalId: Id<"threadActivities"> | null;
  /** Plan only mode: the browser only looks. */
  lookOnly: boolean;
}

/** The thread's permission for changes, and an unused browser approval. */
export const gate = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.object({
    approvalId: v.union(v.id("threadActivities"), v.null()),
    lookOnly: v.boolean(),
  }),
  handler: async (ctx, { threadId }): Promise<BrowserGate> => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return { approvalId: null, lookOnly: true };
    }
    const approvals = (
      await ctx.db
        .query("threadActivities")
        .withIndex("by_threadId_and_type_and_at", (q) =>
          q.eq("threadId", threadId).eq("type", "approval")
        )
        .order("desc")
        .take(MAX_APPROVALS)
    ).filter(
      (row): row is Extract<Doc<"threadActivities">, { type: "approval" }> =>
        row.type === "approval"
    );
    const match = matchApproval(approvals, (row) =>
      isMcpWriteApproval(row.purpose, {
        bridgedName: BROWSER_APPROVAL_TOOL,
        integrationId: BROWSER_APPROVAL_TOOL,
        name: BROWSER_APPROVAL_TOOL,
      })
    );
    return {
      approvalId: match.approvalId,
      lookOnly:
        permissionGate(await threadPermissionOf(ctx, thread), "mcp_write") ===
        "refuse",
    };
  },
});

/**
 * The runtime access for a gate, as a helper agent's turn gets it
 * (browserAccessOf in the runtime): Plan only looks, a person's unused yes
 * is `approved`, else `act`.
 */
export const accessOf = (gated: BrowserGate): BrowserAccess => {
  if (gated.lookOnly) {
    return "look";
  }
  return gated.approvalId ? "approved" : "act";
};

// ---- The session kept across turns ----------------------------------------------------

/** The thread's tab group title (browserGroupTitle), or null when it's gone. */
export const groupTitle = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return null;
    }
    return threadBrowserGroup(thread);
  },
});

export const savedSession = internalQuery({
  args: { threadId: v.id("threads"), agentKey: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("browserSessions")
      .withIndex("by_threadId_and_agentKey", (q) =>
        q.eq("threadId", args.threadId).eq("agentKey", args.agentKey)
      )
      .unique();
    return row?.mcpSession ?? null;
  },
});

export const saveSession = internalMutation({
  args: {
    threadId: v.id("threads"),
    agentKey: v.string(),
    mcpSession: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("browserSessions")
      .withIndex("by_threadId_and_agentKey", (q) =>
        q.eq("threadId", args.threadId).eq("agentKey", args.agentKey)
      )
      .unique();
    if (row) {
      await ctx.db.patch("browserSessions", row._id, {
        mcpSession: args.mcpSession,
        at: Date.now(),
      });
    } else {
      await ctx.db.insert("browserSessions", { ...args, at: Date.now() });
    }
    return null;
  },
});

// ---- Talking to the runtime's browser server ------------------------------------------

interface ListedTool {
  description?: string;
  inputSchema?: Record<string, unknown>;
  name: string;
}

interface RpcResult {
  error?: { message?: string };
  result?: {
    content?: { text?: string; type?: string }[];
    isError?: boolean;
    tools?: ListedTool[];
  };
}

/** A JSON-RPC answer, plain or as server-sent events. */
export const rpcOf = (text: string): RpcResult => {
  const data = text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice("data: ".length))
    .find((line) => line.includes('"result"') || line.includes('"error"'));
  try {
    return JSON.parse(data ?? text) as RpcResult;
  } catch {
    return {};
  }
};

/**
 * A signal that aborts when either does, with that one's reason (not every
 * runtime has AbortSignal.any).
 */
export const eitherSignal = (
  first: AbortSignal,
  second: AbortSignal
): AbortSignal => {
  const controller = new AbortController();
  const from = (signal: AbortSignal) => () => {
    controller.abort(signal.reason);
  };
  for (const signal of [first, second]) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      return controller.signal;
    }
    signal.addEventListener("abort", from(signal), { once: true });
  }
  return controller.signal;
};

/** A session the server no longer knows (it restarted): start a new one. */
const LOST_SESSION = "LostSession";
const lostSession = (text: string): Error =>
  Object.assign(new Error(text), { name: LOST_SESSION });
const isLostSession = (error: unknown): boolean =>
  error instanceof Error && error.name === LOST_SESSION;

/** One MCP connection to the runtime's browser server, for one turn. */
class BrowserClient {
  private session: string | null;
  private nextId = 1;
  private readonly url: string;
  private readonly clientKey: string;
  private readonly group: Record<string, string>;
  private readonly onSession: (session: string) => Promise<void>;

  constructor(input: {
    clientKey: string;
    group: { key: string; title: string } | null;
    onSession: (session: string) => Promise<void>;
    session: string | null;
  }) {
    const base = (env.HARNESS_WORKER_URL ?? "").replace(TRAILING_SLASHES, "");
    this.url = `${base}${BROWSER_MCP_PATH}`;
    this.session = input.session;
    this.clientKey = input.clientKey;
    this.group = input.group
      ? {
          [GROUP_KEY_HEADER]: encodeURIComponent(input.group.key),
          [GROUP_TITLE_HEADER]: encodeURIComponent(input.group.title),
        }
      : {};
    this.onSession = input.onSession;
  }

  private takeId(): number {
    const id = this.nextId;
    this.nextId += 1;
    return id;
  }

  private async post(
    token: string,
    body: Record<string, unknown>,
    timeoutMs: number,
    session: string | null,
    abort?: AbortSignal
  ): Promise<{ session: string | null; text: string }> {
    // The caller's abort (Stop, the turn's clock) ends the call too, so it
    // never outlives the turn that made it.
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = abort ? eitherSignal(timeout, abort) : timeout;
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        [SESSION_HEADER]: this.clientKey,
        [INLINE_HEADER]: "1",
        ...this.group,
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
      signal,
    });
    const text = await response.text();
    if (session && (response.status === 404 || response.status === 400)) {
      throw lostSession(text);
    }
    if (!response.ok) {
      throw new Error(
        `The browser didn't answer (${response.status}): ${clipText(text, 200)}`
      );
    }
    return { session: response.headers.get("mcp-session-id"), text };
  }

  private async open(token: string): Promise<string> {
    const started = await this.post(
      token,
      {
        id: this.takeId(),
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "Handoff", version: "0.1.0" },
        },
      },
      LIST_TIMEOUT_MS,
      null
    );
    if (!started.session) {
      throw new Error("The browser didn't start a session.");
    }
    await this.post(
      token,
      { method: "notifications/initialized" },
      LIST_TIMEOUT_MS,
      started.session
    );
    this.session = started.session;
    await this.onSession(started.session);
    return started.session;
  }

  /** A request in the session (a fresh one when the old one is gone). */
  async request(
    token: string,
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    abort?: AbortSignal
  ): Promise<RpcResult> {
    const session = this.session ?? (await this.open(token));
    const body = { id: this.takeId(), method, params };
    try {
      return rpcOf(
        (await this.post(token, body, timeoutMs, session, abort)).text
      );
    } catch (error) {
      if (!isLostSession(error)) {
        throw error;
      }
      const fresh = await this.open(token);
      return rpcOf(
        (await this.post(token, body, timeoutMs, fresh, abort)).text
      );
    }
  }
}

const textOf = (rpc: RpcResult): string =>
  (rpc.result?.content ?? [])
    .map((item) => item.text ?? "")
    .filter(Boolean)
    .join("\n");

/** The live line for a call: "Opening x.com", "Browser · click “Save”". */
export const browserLiveLabel = (name: string, input: unknown): string => {
  const args = (input ?? {}) as Record<string, unknown>;
  if (name === "browser_navigate" && typeof args.url === "string") {
    return `Opening ${siteOf(args.url) ?? args.url}`;
  }
  const what = name.replace("browser_", "").replace(UNDERSCORES, " ");
  const element =
    typeof args.element === "string" && args.element.trim()
      ? ` “${clipText(args.element.trim(), 60)}”`
      : "";
  return `Browser · ${what}${element}`;
};

/** A refusal the proxy answers with, made to fit the orchestrator's tools. */
export const forOrchestrator = (text: string): string =>
  text.includes("request_approval")
    ? `${text} Use purpose {kind: "mcp_write", tool: "${BROWSER_APPROVAL_TOOL}"}.`
    : text;

const isTimeout = (error: unknown): boolean =>
  error instanceof Error && error.name === "TimeoutError";

/**
 * The orchestrator's browser tools for this turn (none off the desktop app,
 * or when the runtime's browser server doesn't answer). Never throws.
 */
export const buildBrowserTools = async (
  ctx: ActionCtx,
  bridge: McpBridgeOptions
): Promise<{ instructions: string; tools: ToolSet }> => {
  const secret = env.SERVICE_SECRET;
  if (!(isDesktop() && workerConfigured() && secret)) {
    return { instructions: "", tools: {} };
  }
  const agentKey = bridge.agentKey ?? "";
  let client: BrowserClient;
  let listed: ListedTool[];
  try {
    const [session, title] = await Promise.all([
      ctx.runQuery(internal.orchestratorBrowser.savedSession, {
        threadId: bridge.threadId,
        agentKey,
      }),
      ctx.runQuery(internal.orchestratorBrowser.groupTitle, {
        threadId: bridge.threadId,
      }),
    ]);
    client = new BrowserClient({
      clientKey: `orchestrator:${bridge.threadId}:${agentKey}`,
      group: title ? { key: bridge.threadId, title } : null,
      session,
      onSession: async (mcpSession) => {
        await ctx.runMutation(internal.orchestratorBrowser.saveSession, {
          threadId: bridge.threadId,
          agentKey,
          mcpSession,
        });
      },
    });
    // Listing tools opens no window (the runtime starts Chrome on a call).
    const rpc = await client.request(
      await browserTokenFor(secret, "act"),
      "tools/list",
      {},
      LIST_TIMEOUT_MS
    );
    listed = (rpc.result?.tools ?? []).filter((item) =>
      ORCHESTRATOR_BROWSER_TOOLS.includes(item.name)
    );
  } catch (error) {
    console.warn(`orchestrator browser not loaded: ${toolErrorMessage(error)}`);
    return { instructions: "", tools: {} };
  }
  const announced = new Set<string>();
  /** What a call that went through leaves: its approval used, the site line. */
  const afterCall = async (
    name: string,
    input: unknown,
    text: string,
    approvalId: Id<"threadActivities"> | null
  ) => {
    const declared = (input ?? {}) as { effect?: unknown };
    if (declared.effect === "change" && approvalId) {
      await ctx.runMutation(internal.threadOps.consumeApproval, {
        activityId: approvalId,
      });
    }
    const site = siteOf(PAGE_URL.exec(text)?.groups?.url ?? "");
    if (name === "browser_navigate" && site && !announced.has(site)) {
      announced.add(site);
      await ctx.runMutation(internal.threadOps.addEvent, {
        threadId: bridge.threadId,
        kind: "status",
        text: browserEventText(site),
        ...(bridge.agentKey ? { actorKey: bridge.agentKey } : {}),
      });
    }
  };
  const run = async (
    name: string,
    input: unknown,
    abort: AbortSignal | undefined
  ): Promise<McpToolResult> => {
    bridge.turn.toolCalls.push(name);
    const label = browserLiveLabel(name, input);
    bridge.report(label);
    const timeoutMs = browserCallTimeoutMs(bridge.timeLeft?.());
    if (timeoutMs === undefined) {
      return { ok: false, error: NO_TIME_TEXT };
    }
    try {
      const gated: BrowserGate = await ctx.runQuery(
        internal.orchestratorBrowser.gate,
        { threadId: bridge.threadId }
      );
      const rpc = await client.request(
        await browserTokenFor(secret, accessOf(gated)),
        "tools/call",
        { name, arguments: input ?? {} },
        timeoutMs,
        abort
      );
      const text = textOf(rpc) || rpc.error?.message || "";
      if (rpc.error || rpc.result?.isError) {
        const refused = forOrchestrator(text || "The browser refused that.");
        return { ok: false, error: clipText(refused, ERROR_MAX) };
      }
      await afterCall(name, input, text, gated.approvalId);
      return {
        ok: true,
        result: clipText(text || "(no output)", RESULT_MAX),
        ...(text.length > RESULT_MAX ? { truncated: true } : {}),
      };
    } catch (error) {
      const message = isTimeout(error)
        ? browserTimeoutText(label, timeoutMs)
        : toolErrorMessage(error);
      console.warn(`orchestrator browser ${name} failed: ${message}`);
      return { ok: false, error: clipText(message, ERROR_MAX) };
    }
  };
  const tools: ToolSet = {};
  for (const item of listed) {
    tools[item.name] = aiTool({
      description: item.description ?? item.name,
      inputSchema: jsonSchema(
        item.inputSchema ?? { type: "object", properties: {} }
      ),
      execute: async (input: unknown, options: { abortSignal?: AbortSignal }) =>
        await run(item.name, input, options.abortSignal),
    });
  }
  return { instructions: BROWSER_INSTRUCTIONS, tools };
};
