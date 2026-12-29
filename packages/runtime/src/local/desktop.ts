/**
 * Agents use apps on the person's computer (docs/desktop.md).
 *
 * - `/desktop/mcp`: the agents' MCP server (streamable HTTP, JSON answers),
 *   behind a bearer token per access level (`desktopToken`). Served here,
 *   in the runtime, so every check happens before anything reaches an app:
 *   the access level, the declared effect and Ask me first
 *   (desktop-guard.ts), Stop, and never while the person types or moves
 *   the mouse (the call waits for them, then goes on).
 * - The apps are read and driven by this computer's own accessibility
 *   helper (local/desktop/driver.ts).
 * - `/desktop/status|stop|resume|settings` (service secret): Settings and
 *   the desktop shell. `/desktop/overlay` (loopback, its nonce): the small
 *   "Agent is using <app>" window with Stop, which the shell shows while an
 *   agent works (`onState`).
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserToolCall } from "../browser-guard.ts";
import { toolCallsOf, toolError } from "../browser-guard.ts";
import type {
  DesktopNode,
  DesktopTarget,
  DesktopVerdict,
} from "../desktop-guard.ts";
import {
  appOfCall,
  busyWords,
  DESKTOP_TOOLS,
  formatTree,
  gateDesktopCall,
  PAUSE_MAX_MS,
  personIsActive,
  STOPPED_WORDS,
} from "../desktop-guard.ts";
import type { DesktopAccess, DesktopTurn } from "../desktop-spec.ts";
import {
  DESKTOP_MCP_PATH,
  DESKTOP_READ_TOOLS,
  DESKTOP_TOKEN_LABEL,
  desktopTurn,
} from "../desktop-spec.ts";
import { errorResponse, isAuthorized, readJson } from "../http.ts";
import type { DesktopDriver, DriverAnswer } from "./desktop/driver.ts";
import { createDesktopDriver } from "./desktop/driver.ts";
import { overlayHtml } from "./desktop/overlay-page.ts";

const ACCESS_LEVELS: readonly DesktopAccess[] = ["look", "act", "approved"];

/** Bearer token agents send to `/desktop/mcp`, one per access level. */
export const desktopToken = (
  serviceSecret: string,
  access: DesktopAccess
): string =>
  createHmac("sha256", serviceSecret)
    .update(`${DESKTOP_TOKEN_LABEL}:${access}`)
    .digest("base64url");

/** What the overlay and Settings show. */
export interface DesktopState {
  /** The person is typing or moving the mouse: the agent waits. */
  paused: boolean;
  /** Stop was pressed: no agent acts until the person turns it back on. */
  stopped: boolean;
  /** The app an agent is using right now (cleared a few seconds after). */
  using?: string;
}

export interface DesktopServiceOptions {
  dataDir: string;
  /** Replaces this computer's helper (tests). */
  driver?: DesktopDriver;
  log?: (message: string) => void;
  /** The overlay should show (`using`), change or hide. */
  onState?: (state: DesktopState, overlayUrl: string | undefined) => void;
  /** How long an acting call waits for the person (tests shorten it). */
  pauseMaxMs?: number;
  /** How often a waiting call checks again. */
  pollMs?: number;
  serviceSecret: string;
}

const BEARER = /^Bearer\s+/iu;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const OVERLAY_PATH = "/desktop/overlay";
/** "Agent is using <app>" stays this long after the last call. */
const USING_MS = 6000;
const DEFAULT_POLL_MS = 250;
/** After opening an app, give its window a moment to appear. */
const OPEN_SETTLE_MS = 1500;
const PROTOCOL_VERSION = "2025-06-18";
const MAX_SESSIONS = 200;
const SAFE_FILE = /[^a-zA-Z0-9_-]+/gu;

interface RpcMessage {
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const rpcResult = (id: unknown, result: unknown) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  result,
});

const textResult = (id: unknown, text: string, extra: unknown[] = []) =>
  rpcResult(id, { content: [{ type: "text", text }, ...extra] });

const errorResult = (id: unknown, message: string) =>
  JSON.parse(toolError(id, message)) as unknown;

const sleep = (ms: number) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

const str = (value: unknown): string =>
  typeof value === "string" ? value : "";

export class DesktopService {
  private readonly driver: DesktopDriver;
  private readonly log: (message: string) => void;
  private readonly tokens: ReadonlyMap<string, DesktopAccess>;
  private readonly overlayNonce = randomBytes(16).toString("base64url");
  private runtimeUrl: string | undefined;
  private availability: Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Refs of each MCP session's last snapshot of each app. */
  private readonly refs = new Map<
    string,
    Map<string, Map<string, DesktopTarget>>
  >();
  private state: DesktopState = { paused: false, stopped: false };
  private usingTimer: ReturnType<typeof setTimeout> | undefined;
  /** When an agent last pressed a key or clicked (resets the idle clock). */
  private ownInputAt: number | undefined;
  /** Aborted by Stop: the helper running now is killed. */
  private abort = new AbortController();

  private readonly options: DesktopServiceOptions;

  constructor(options: DesktopServiceOptions) {
    this.options = options;
    this.driver =
      options.driver ?? createDesktopDriver({ dataDir: options.dataDir });
    this.log = options.log ?? (() => undefined);
    this.tokens = new Map(
      ACCESS_LEVELS.map((access) => [
        desktopToken(options.serviceSecret, access),
        access,
      ])
    );
    this.availability = Promise.resolve({ ok: false, reason: "Not checked." });
    this.availability = this.checkAvailable();
  }

  setRuntimeUrl(url: string): void {
    this.runtimeUrl = url;
  }

  /** The desktop server for a turn at `access`. */
  turn(access: DesktopAccess): DesktopTurn {
    return desktopTurn({
      access,
      token: desktopToken(this.options.serviceSecret, access),
      url: `${this.runtimeUrl ?? ""}${DESKTOP_MCP_PATH}`,
    });
  }

  /** Stop: refuse every acting call and kill the one running. */
  stopNow(): void {
    this.abort.abort();
    this.abort = new AbortController();
    this.setState({ ...this.state, stopped: true, paused: false });
    this.log("desktop: stopped by the person");
  }

  /** The person lets agents use apps again. */
  resume(): void {
    this.setState({ ...this.state, stopped: false });
  }

  getState(): DesktopState {
    return { ...this.state };
  }

  private checkAvailable() {
    return this.driver.available().catch((error: unknown) => ({
      ok: false as const,
      reason: String(error),
    }));
  }

  private overlayUrl(): string | undefined {
    return this.runtimeUrl
      ? `${this.runtimeUrl}${OVERLAY_PATH}?n=${this.overlayNonce}`
      : undefined;
  }

  private setState(next: DesktopState): void {
    const changed =
      next.paused !== this.state.paused ||
      next.stopped !== this.state.stopped ||
      next.using !== this.state.using;
    this.state = next;
    if (changed) {
      this.options.onState?.(this.getState(), this.overlayUrl());
    }
  }

  private markUsing(app: string): void {
    clearTimeout(this.usingTimer);
    this.setState({ ...this.state, using: app });
    this.usingTimer = setTimeout(() => {
      const { using: _gone, ...rest } = this.state;
      this.setState({ ...rest, paused: false });
    }, USING_MS);
    this.usingTimer.unref?.();
  }

  private accessOf(request: Request): DesktopAccess | undefined {
    const given = Buffer.from(
      (request.headers.get("authorization") ?? "").replace(BEARER, "")
    );
    for (const [token, access] of this.tokens) {
      const expected = Buffer.from(token);
      if (
        given.length === expected.length &&
        timingSafeEqual(given, expected)
      ) {
        return access;
      }
    }
    return undefined;
  }

  private sessionRefs(
    session: string
  ): Map<string, Map<string, DesktopTarget>> {
    let refs = this.refs.get(session);
    if (!refs) {
      if (this.refs.size >= MAX_SESSIONS) {
        const oldest = this.refs.keys().next().value;
        if (oldest !== undefined) {
          this.refs.delete(oldest);
        }
      }
      refs = new Map();
      this.refs.set(session, refs);
    }
    return refs;
  }

  /**
   * Waits until the person has been still a moment: "busy" when they kept
   * going past `pauseMaxMs`, "stopped" when they pressed Stop meanwhile.
   */
  private async waitForPerson(): Promise<"go" | "busy" | "stopped"> {
    const poll = this.options.pollMs ?? DEFAULT_POLL_MS;
    const deadline = Date.now() + (this.options.pauseMaxMs ?? PAUSE_MAX_MS);
    while (Date.now() <= deadline) {
      if (this.state.stopped) {
        return "stopped";
      }
      // biome-ignore lint/performance/noAwaitInLoops: polled until the person is still.
      const idle = await this.driver.run({ cmd: "idle" });
      const active = personIsActive({
        idleMs: typeof idle.idleMs === "number" ? idle.idleMs : undefined,
        ownInputAgoMs:
          this.ownInputAt === undefined
            ? undefined
            : Date.now() - this.ownInputAt,
      });
      if (!active) {
        if (this.state.paused) {
          this.setState({ ...this.state, paused: false });
          this.log("desktop: the person is still again, going on");
        }
        return "go";
      }
      if (!this.state.paused) {
        this.setState({ ...this.state, paused: true });
        this.log("desktop: the person is using the computer, waiting");
      }
      await sleep(poll);
    }
    this.setState({ ...this.state, paused: false });
    return this.state.stopped ? "stopped" : "busy";
  }

  private async snapshotText(
    session: string,
    app: string
  ): Promise<{ error: string } | { text: string }> {
    const answer = await this.driver.run({ cmd: "tree", app });
    if (!answer.ok) {
      return { error: answer.error ?? "Couldn't read the app." };
    }
    const name = str(answer.app) || app;
    const nodes = Array.isArray(answer.nodes)
      ? (answer.nodes as DesktopNode[])
      : [];
    const { refs, text } = formatTree(name, nodes);
    const byApp = this.sessionRefs(session);
    byApp.set(app.toLowerCase(), refs);
    byApp.set(name.toLowerCase(), refs);
    return { text: `### ${name}\n${text}` };
  }

  private target(
    session: string,
    app: string,
    ref: string
  ): DesktopTarget | undefined {
    return this.refs.get(session)?.get(app.toLowerCase())?.get(ref.trim());
  }

  private async screenshot(id: unknown, app: string): Promise<unknown> {
    const dir = join(this.options.dataDir, "presented", "desktop");
    mkdirSync(dir, { recursive: true });
    const file = `${(app || "screen").replace(SAFE_FILE, "-").slice(0, 40)}-${Date.now()}.png`;
    const path = join(dir, file);
    const answer = await this.driver.run({
      cmd: "screenshot",
      ...(app ? { app } : {}),
      path,
    });
    if (!answer.ok) {
      return errorResult(id, answer.error ?? "Couldn't take a screenshot.");
    }
    let image: unknown[] = [];
    try {
      image = [
        {
          type: "image",
          mimeType: "image/png",
          data: readFileSync(path).toString("base64"),
        },
      ];
    } catch {
      image = [];
    }
    return textResult(
      id,
      `Saved the screenshot: [${file}](${path}) (link it to show the person).`,
      image
    );
  }

  private async act(
    call: BrowserToolCall,
    session: string,
    app: string
  ): Promise<{ answer: DriverAnswer; what: string } | { error: string }> {
    const { signal } = this.abort;
    switch (call.name) {
      case "desktop_open_app": {
        const answer = await this.driver.run(
          { cmd: "open", name: app },
          signal
        );
        await sleep(OPEN_SETTLE_MS);
        return { answer, what: `Opened ${app}.` };
      }
      case "desktop_press_key": {
        const keys = str(call.args.keys);
        const answer = await this.driver.run({ cmd: "key", app, keys }, signal);
        return { answer, what: `Pressed ${keys} in ${app}.` };
      }
      case "desktop_click":
      case "desktop_type": {
        const ref = str(call.args.ref);
        const target = ref ? this.target(session, app, ref) : undefined;
        if (ref && !target) {
          return {
            error: `There is no ref ${ref} in your last snapshot of ${app}: take a desktop_snapshot first and use its refs.`,
          };
        }
        if (call.name === "desktop_click") {
          if (!target) {
            return { error: "Say which element to click (ref)." };
          }
          const answer = await this.driver.run(
            { cmd: "click", app, target },
            signal
          );
          return {
            answer,
            what: `Clicked ${target.role} "${target.name}" in ${app}.`,
          };
        }
        const answer = await this.driver.run(
          {
            cmd: "type",
            app,
            text: str(call.args.text),
            submit: call.args.submit === true,
            ...(target ? { target } : {}),
          },
          signal
        );
        return {
          answer,
          what: `Typed in ${target ? `${target.role} "${target.name}"` : "the focused field"} of ${app}.`,
        };
      }
      default:
        return { error: `There is no ${call.name} tool.` };
    }
  }

  /** One tools/call, every check first. */
  async callTool(
    id: unknown,
    call: BrowserToolCall,
    access: DesktopAccess,
    session: string
  ): Promise<unknown> {
    const verdict: DesktopVerdict = gateDesktopCall(call, {
      access,
      stopped: this.state.stopped,
    });
    if ("refusal" in verdict) {
      return errorResult(id, verdict.refusal);
    }
    const available = await this.availability;
    if (!available.ok) {
      // Checked again next time: the person may have just granted it.
      this.availability = this.checkAvailable();
      return errorResult(id, available.reason);
    }
    const app = appOfCall(call);
    if (app) {
      this.markUsing(app);
    }
    if (DESKTOP_READ_TOOLS.includes(call.name)) {
      return await this.look(id, call, session, app);
    }
    const waited = await this.waitForPerson();
    if (waited !== "go") {
      return errorResult(
        id,
        waited === "stopped" ? STOPPED_WORDS : busyWords(app)
      );
    }
    const done = await this.act(call, session, app);
    this.markUsing(app);
    if ("error" in done) {
      return errorResult(id, done.error);
    }
    if (done.answer.input === true) {
      this.ownInputAt = Date.now();
    }
    if (!done.answer.ok) {
      return errorResult(
        id,
        done.answer.stopped
          ? STOPPED_WORDS
          : (done.answer.error ?? "It failed.")
      );
    }
    if (call.name === "desktop_open_app") {
      return textResult(
        id,
        `${done.what} Take a desktop_snapshot of it once its window is up (desktop_apps lists it).`
      );
    }
    const after = await this.snapshotText(session, app);
    return textResult(
      id,
      `${done.what}\n${"text" in after ? after.text : `(Couldn't read it again: ${after.error})`}`
    );
  }

  private async look(
    id: unknown,
    call: BrowserToolCall,
    session: string,
    app: string
  ): Promise<unknown> {
    if (call.name === "desktop_apps") {
      const answer = await this.driver.run({ cmd: "apps" });
      if (!answer.ok) {
        return errorResult(id, answer.error ?? "Couldn't list the apps.");
      }
      const apps = Array.isArray(answer.apps)
        ? (answer.apps as { name?: unknown; windows?: unknown }[])
        : [];
      const lines = apps.map((item) => {
        const windows = Array.isArray(item.windows)
          ? item.windows.map((title) => JSON.stringify(String(title)))
          : [];
        return `- ${str(item.name)}${windows.length > 0 ? ` (windows: ${windows.join(", ")})` : ""}`;
      });
      return textResult(
        id,
        lines.length > 0
          ? `### Open apps\n${lines.join("\n")}`
          : "No app windows are open."
      );
    }
    if (call.name === "desktop_screenshot") {
      return await this.screenshot(id, app);
    }
    const snapshot = await this.snapshotText(session, app);
    return "text" in snapshot
      ? textResult(id, snapshot.text)
      : errorResult(id, snapshot.error);
  }

  private async rpc(
    message: RpcMessage,
    access: DesktopAccess,
    session: string
  ): Promise<unknown> {
    const method = str(message.method);
    const params = recordOf(message.params);
    switch (method) {
      case "initialize":
        return rpcResult(message.id, {
          protocolVersion: str(params.protocolVersion) || PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "handoff-desktop", version: "1" },
        });
      case "ping":
        return rpcResult(message.id, {});
      case "tools/list":
        return rpcResult(message.id, {
          tools:
            access === "look"
              ? DESKTOP_TOOLS.filter((tool) =>
                  DESKTOP_READ_TOOLS.includes(tool.name)
                )
              : DESKTOP_TOOLS,
        });
      case "tools/call": {
        const name = str(params.name);
        return await this.callTool(
          message.id,
          { id: message.id, name, args: recordOf(params.arguments) },
          access,
          session
        );
      }
      default:
        return {
          jsonrpc: "2.0",
          id: message.id ?? null,
          error: { code: -32_601, message: `Unknown method ${method}.` },
        };
    }
  }

  /** `/desktop/mcp`: an agent's MCP request. */
  private async mcp(request: Request): Promise<Response> {
    const access = this.accessOf(request);
    if (!access) {
      return errorResponse(401, "unauthorized", "Missing or invalid token.");
    }
    if (request.method === "DELETE") {
      return new Response(null, { status: 200 });
    }
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { allow: "POST" } });
    }
    const text = await request.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return errorResponse(400, "bad_request", "Send JSON-RPC.");
    }
    if ((toolCallsOf(text) ?? []).length > 1) {
      return errorResponse(400, "bad_request", "One tool call at a time.");
    }
    const session =
      request.headers.get("mcp-session-id") ??
      randomBytes(12).toString("base64url");
    const messages = (Array.isArray(parsed) ? parsed : [parsed]).map(
      recordOf
    ) as RpcMessage[];
    const answers: unknown[] = [];
    for (const message of messages) {
      if (message.id === undefined) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: one at a time, in order.
      answers.push(await this.rpc(message, access, session));
    }
    const headers = {
      "content-type": "application/json",
      "mcp-session-id": session,
    };
    if (answers.length === 0) {
      return new Response(null, { status: 202, headers });
    }
    return new Response(
      JSON.stringify(Array.isArray(parsed) ? answers : answers[0]),
      { headers }
    );
  }

  /** What Settings shows. */
  async status(): Promise<Record<string, unknown>> {
    const available = await this.availability;
    return {
      platform: process.platform,
      available: available.ok,
      ...(available.ok ? {} : { reason: available.reason }),
      ...this.getState(),
    };
  }

  /** The overlay page and its two calls (loopback, the overlay's nonce). */
  private overlay(request: Request): Response {
    const url = new URL(request.url);
    if (!LOOPBACK_HOSTS.has(url.hostname)) {
      return errorResponse(403, "forbidden", "Open this from Handoff.");
    }
    const nonce =
      url.searchParams.get("n") ?? request.headers.get("x-handoff-overlay");
    if (nonce !== this.overlayNonce) {
      return errorResponse(403, "forbidden", "Open this from Handoff.");
    }
    if (request.method === "GET" && url.pathname === OVERLAY_PATH) {
      return new Response(overlayHtml(this.overlayNonce), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy":
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
        },
      });
    }
    if (request.method === "GET" && url.pathname === `${OVERLAY_PATH}/state`) {
      return Response.json(this.getState(), {
        headers: { "cache-control": "no-store" },
      });
    }
    if (request.method === "POST" && url.pathname === `${OVERLAY_PATH}/stop`) {
      this.stopNow();
      return Response.json({ ok: true, ...this.getState() });
    }
    return errorResponse(404, "not_found", "No such page.");
  }

  /** The desktop routes, or undefined for any other path. */
  async handle(request: Request): Promise<Response | undefined> {
    const { pathname } = new URL(request.url);
    if (pathname === DESKTOP_MCP_PATH) {
      return await this.mcp(request);
    }
    if (!pathname.startsWith("/desktop/")) {
      return undefined;
    }
    if (pathname === OVERLAY_PATH || pathname.startsWith(`${OVERLAY_PATH}/`)) {
      return this.overlay(request);
    }
    if (request.method !== "POST") {
      return errorResponse(405, "bad_request", "Use POST.");
    }
    if (!isAuthorized(request, this.options.serviceSecret)) {
      return errorResponse(401, "unauthorized", "Missing or invalid token.");
    }
    if (pathname === "/desktop/status") {
      // A fresh check: the person may have just granted access.
      this.availability = this.checkAvailable();
      return Response.json({ ok: true, ...(await this.status()) });
    }
    if (pathname === "/desktop/stop") {
      this.stopNow();
      return Response.json({ ok: true, ...(await this.status()) });
    }
    if (pathname === "/desktop/resume") {
      this.resume();
      return Response.json({ ok: true, ...(await this.status()) });
    }
    if (pathname === "/desktop/settings") {
      const body = recordOf(await readJson(request));
      const opened = await this.driver.run({
        cmd: "settings",
        pane: body.pane === "screen" ? "screen" : "accessibility",
      });
      return Response.json({ ok: opened.ok, ...(await this.status()) });
    }
    return errorResponse(404, "not_found", "No such route.");
  }

  stop(): void {
    clearTimeout(this.usingTimer);
    this.abort.abort();
  }
}
