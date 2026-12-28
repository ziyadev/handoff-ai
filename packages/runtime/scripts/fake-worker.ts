/**
 * A scripted stand-in for the harness Worker (`alchemy dev`), so worker runs,
 * harness sign-in and repository prep work in local dev without Docker, a
 * Claude login or spend. Nothing is cloned, run or pushed: every account,
 * commit sha and report is FAKE. In-memory: a restart forgets all sessions.
 *
 *   bun scripts/fake-worker.ts          # http://127.0.0.1:1337 (in packages/runtime)
 *   bunx convex env set HARNESS_WORKER_URL http://127.0.0.1:1337   # packages/backend
 *
 * SERVICE_SECRET and CONVEX_SITE_URL come from the environment, else
 * packages/runtime/.env. It refuses to start unless CONVEX_SITE_URL is on
 * localhost. FAKE_WORKER_PORT (1337), FAKE_WORKER_STEP_MS (1000; a turn has
 * about 6 steps) and FAKE_WORKER_HEARTBEAT_MS (10000) tune it.
 *
 * Words in a task or follow-up message script that turn:
 *
 *   !fail   the run fails
 *   !slow   about 60 s instead of 6 (with heartbeats)
 *   !ask    calls ask_orchestrator on the "handoff" MCP server, then waits
 *
 * Harness runs still need the GitHub App on the Convex side: Convex mints the
 * git token itself before it calls /run/start.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { serve } from "bun";
import { sendCallback, sendRunCallback } from "../src/callback.ts";
import { parseRemoteControlStart } from "../src/remote-control-spec.ts";
import { parseRepoRef, parseStartBody } from "../src/repo-prep-spec.ts";
import type {
  RunCallback,
  RunResult,
  RunStartInput,
  SessionItem,
} from "../src/run-spec.ts";
import {
  fitRunCallback,
  isTerminalRunEvent,
  parseRunMessage,
  parseRunnerRef,
  parseRunResume,
  parseRunStart,
  parseRunStatus,
  RUN_CAPABILITIES,
  sessionOwnership,
  sessionRunnerName,
} from "../src/run-spec.ts";
import type { Account, Attempt, Owner } from "../src/types.ts";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);
const DOCKER_HOST = "host.docker.internal";
const ENV_LINE = /^\s*(?<name>[A-Z_]+)\s*=\s*(?<value>.*?)\s*$/u;
const DIRECTIVE = /(?<!\S)!(?<name>fail|slow|ask)\b/gu;
const LOGIN_PATH = /^\/login\/(?<id>[^/]+)(?:\/(?:code|cancel))?$/u;
const SLOW_FACTOR = 10;
const DELIVERY_ATTEMPTS = 5;
const RETRY_MS = 500;
const LOGIN_TTL_MS = 16 * 60_000;
const ACCOUNT: Account = {
  email: "fake-harness@example.invalid",
  label: "FAKE login (scripts/fake-worker.ts)",
  plan: "FAKE plan",
};
const REMOTE_CONTROL_URL = "https://claude.ai/code/FAKE-not-a-real-session";

export interface FakeWorkerOptions {
  heartbeatMs?: number;
  port?: number;
  secret: string;
  siteUrl: string;
  stepMs?: number;
}

type Status = "idle" | "running" | "stopped" | "suspended";

interface Session extends Owner {
  abort?: AbortController;
  chain: Promise<void>;
  input: RunStartInput;
  lastActivityAt: number;
  lastTerminal?: RunCallback;
  messageIds: Set<string>;
  pending: number;
  queue: string[];
  seq: number;
  sessionId: string;
  started: boolean;
  status: Status;
  turns: number;
}

type Body = Record<string, unknown>;

const reply = (value: unknown, status = 200) =>
  Response.json(value, { status });

const refuse = (status: number, code: string, message: string) =>
  reply({ error: { code, message } }, status);

const badRequest = (message: string) => refuse(400, "bad_request", message);

const noRoute = () => refuse(404, "not_found", "No such route.");

const noSession = () => refuse(404, "not_found", "No such session.");

const stoppedSession = () =>
  refuse(409, "invalid_state", "This session was stopped.");

/** A fake 40-hex commit sha, recognisably not real. */
const fakeSha = () => `fa4e${randomBytes(18).toString("hex")}`;

const log = (line: string) => {
  console.log(`[fake-worker] ${line}`);
};

/** Resolves early when aborted. */
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });

/** One tools/call on the run's "handoff" MCP server; false if unavailable. */
const callHandoffTool = async (
  input: RunStartInput,
  name: string,
  args: Body
): Promise<boolean> => {
  const server = input.mcpServers.find((entry) => entry.name === "handoff");
  if (!server) {
    return false;
  }
  try {
    // The fake runs on the host, not in a container.
    const url = server.url.replace(DOCKER_HOST, "127.0.0.1");
    const response = await fetch(url, {
      method: "POST",
      headers: {
        ...server.headers,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    const ok = response.ok && !text.includes('"isError":true');
    log(`${name}: ${ok ? "ok" : `refused (${response.status}) ${text}`}`);
    return ok;
  } catch (error) {
    log(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
};

/** The progress a turn streams, one entry per step. */
const scriptFor = (turn: number, plan: boolean): SessionItem[][] => {
  let n = 0;
  const id = () => {
    n += 1;
    return `t${turn}-${n}`;
  };
  const thought = (text: string): SessionItem[] => [
    { id: id(), type: "thought", text },
  ];
  const call = (
    tool: string,
    command: string,
    output: string
  ): SessionItem[] => [
    { id: id(), type: "tool-call", tool, command },
    { id: id(), type: "tool-result", output, exitCode: 0 },
  ];
  const edit = plan
    ? thought("Plan only: I would update README.md, nothing is edited.")
    : call("Edit", "README.md", "(fake) applied 1 edit, +3 -1");
  return [
    thought("(fake run) Reading the task and looking around the repository."),
    call("Read", "README.md", "(fake) # Project\nSetup and usage notes."),
    call("Bash", "rg -n TODO src", "(fake) src/index.ts:12: // TODO"),
    edit,
    call("Bash", "bun test", "(fake) 12 pass, 0 fail"),
  ];
};

const resultFor = (session: Session, commit: boolean): RunResult => {
  const { workBranch } = session.input.repo;
  if (!commit) {
    return {
      text: "FAKE run: looked around, changed nothing.",
      branch: workBranch,
      pushed: false,
      pushState: "nothing",
      newCommits: [],
      costUsd: 0,
    };
  }
  const commitSha = fakeSha();
  return {
    text: "FAKE run: updated README.md, tests pass (nothing was really run or pushed).",
    branch: workBranch,
    commitSha,
    pushed: true,
    pushState: "pushed",
    newCommits: [{ sha: commitSha, subject: "docs: fake change" }],
    filesChanged: 1,
    additions: 3,
    deletions: 1,
    turnFilesChanged: 1,
    turnAdditions: 3,
    turnDeletions: 1,
    costUsd: 0,
  };
};

export const startFakeWorker = (options: FakeWorkerOptions) => {
  const { secret, siteUrl, stepMs = 1000, heartbeatMs = 10_000 } = options;
  if (!secret) {
    throw new Error("SERVICE_SECRET is empty (packages/runtime/.env).");
  }
  if (!(URL.canParse(siteUrl) && LOCAL_HOSTS.has(new URL(siteUrl).hostname))) {
    throw new Error(
      `CONVEX_SITE_URL must be on localhost or 127.0.0.1, got "${siteUrl}".`
    );
  }
  const config = { secret, siteUrl };
  const sessions = new Map<string, Session>();
  const disconnected = new Set<string>();
  const preps = new Map<string, { abort: AbortController; status: string }>();

  // ---- Callbacks ---------------------------------------------------------------

  const deliver = async (payload: object) => {
    for (let attempt = 0; attempt < DELIVERY_ATTEMPTS; attempt += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: retries are sequential.
      const outcome = await sendRunCallback(config, payload);
      if (outcome !== "retry") {
        if (outcome === "drop") {
          log("Convex refused a callback");
        }
        return;
      }
      await pause(RETRY_MS);
    }
    log("gave up on a callback: is Convex running?");
  };

  /** Queues one run callback; a session's callbacks arrive in `seq` order. */
  const post = (session: Session, body: Partial<RunCallback>) => {
    session.seq += 1;
    session.lastActivityAt = Date.now();
    const payload = fitRunCallback({
      event: "items",
      ...body,
      kind: "run",
      organizationId: session.organizationId,
      userId: session.userId,
      sessionId: session.sessionId,
      seq: session.seq,
      turn: session.turns,
    });
    if (isTerminalRunEvent(payload.event)) {
      session.lastTerminal = payload;
    }
    session.pending += 1;
    session.chain = session.chain.then(async () => {
      await deliver(payload);
      session.pending -= 1;
    });
  };

  // ---- Turns -------------------------------------------------------------------

  const askOrchestrator = async (session: Session) => {
    const question =
      "FAKE worker question: should the README change cover setup, usage or both?";
    const items = scriptFor(session.turns, true);
    post(session, { items: items[0] });
    const asked = await callHandoffTool(session.input, "ask_orchestrator", {
      question,
      kind: "question",
    });
    if (asked) {
      await callHandoffTool(session.input, "report_result", {
        status: "needs_input",
        summary: "FAKE run: waiting for an answer to my question.",
        forPerson: "Waiting for an answer to a question.",
        kind: "question",
        ready: false,
      });
    }
    const text = asked
      ? "Asked the orchestrator; waiting for the answer."
      : `The ask_orchestrator tool isn't reachable, so: ${question}`;
    post(session, {
      event: "turn-finished",
      cliSessionId: `fake-${session.sessionId}`,
      result: { ...resultFor(session, false), text },
    });
  };

  const runTurn = async (
    session: Session,
    prompt: string,
    signal: AbortSignal
  ) => {
    const words = new Set(
      [...prompt.matchAll(DIRECTIVE)].map((match) => match.groups?.name)
    );
    const step = words.has("slow") ? stepMs * SLOW_FACTOR : stepMs;
    const cliSessionId = `fake-${session.sessionId}`;
    if (!session.started) {
      session.started = true;
      post(session, { event: "started", cliSessionId });
    }
    await pause(step, signal);
    if (signal.aborted) {
      return;
    }
    if (words.has("ask")) {
      await askOrchestrator(session);
      return;
    }
    const plan =
      session.input.permissionMode === "plan" ||
      session.input.readOnly === true;
    for (const items of scriptFor(session.turns, plan)) {
      post(session, { items, cliSessionId });
      // biome-ignore lint/performance/noAwaitInLoops: one step at a time.
      await pause(step, signal);
      if (signal.aborted) {
        return;
      }
    }
    if (words.has("fail")) {
      post(session, {
        event: "failed",
        cliSessionId,
        error: "FAKE failure: the task asked for it with !fail.",
      });
      return;
    }
    const result = resultFor(session, !plan);
    post(session, {
      items: [
        {
          id: `t${session.turns}-final`,
          type: "message",
          authorId: "agent",
          text: result.text,
        },
      ],
    });
    await callHandoffTool(session.input, "report_result", {
      status: "done",
      summary: result.text,
      forPerson: "Finished this step.",
      kind: "done",
      ready: true,
    });
    if (!signal.aborted) {
      post(session, { event: "turn-finished", cliSessionId, result });
    }
  };

  /** Runs queued prompts one after another. */
  const kick = async (session: Session) => {
    if (session.status !== "idle") {
      return;
    }
    const prompt = session.queue.shift();
    if (prompt === undefined) {
      return;
    }
    const abort = new AbortController();
    session.abort = abort;
    session.status = "running";
    session.turns += 1;
    const beat = setInterval(() => post(session, { items: [] }), heartbeatMs);
    try {
      await runTurn(session, prompt, abort.signal);
    } finally {
      clearInterval(beat);
    }
    if (!abort.signal.aborted) {
      session.status = "idle";
      await kick(session);
    }
  };

  const interrupt = (session: Session, status: Status) => {
    session.abort?.abort();
    session.status = status;
  };

  // ---- /run/* ------------------------------------------------------------------

  const startRun = (body: unknown) => {
    const parsed = parseRunStart(body);
    if (!parsed.ok) {
      return badRequest(parsed.message);
    }
    const input = parsed.value;
    const runnerName = sessionRunnerName(input.sessionId);
    const existing = sessions.get(input.sessionId);
    if (existing) {
      return existing.status === "stopped"
        ? stoppedSession()
        : reply({ runnerName }, 202);
    }
    const session: Session = {
      organizationId: input.organizationId,
      userId: input.userId,
      sessionId: input.sessionId,
      chain: Promise.resolve(),
      input,
      lastActivityAt: Date.now(),
      messageIds: new Set(),
      pending: 0,
      queue: [input.prompt],
      seq: 0,
      started: false,
      status: "idle",
      turns: 0,
    };
    sessions.set(input.sessionId, session);
    log(`run ${input.sessionId} on ${input.repo.fullName}`);
    kick(session);
    return reply({ runnerName }, 202);
  };

  const findSession = (ref: Owner & { sessionId: string }) => {
    const session = sessions.get(ref.sessionId);
    return session && sessionOwnership(session, ref) !== "other"
      ? session
      : undefined;
  };

  const messageRun = (body: unknown) => {
    const parsed = parseRunMessage(body);
    if (!parsed.ok) {
      return badRequest(parsed.message);
    }
    const { messageId, text, permissionMode, readOnly, mcpServers } =
      parsed.value;
    const session = findSession(parsed.value);
    if (!session) {
      return noSession();
    }
    if (messageId && session.messageIds.has(messageId)) {
      return reply({ queued: session.queue.length, duplicate: true }, 202);
    }
    if (session.status === "stopped") {
      return stoppedSession();
    }
    if (messageId) {
      session.messageIds.add(messageId);
    }
    session.input = {
      ...session.input,
      ...(permissionMode ? { permissionMode } : {}),
      ...(readOnly === undefined ? {} : { readOnly }),
      ...(mcpServers ? { mcpServers } : {}),
    };
    if (session.status === "suspended") {
      session.status = "idle";
      post(session, { event: "resumed" });
    }
    session.queue.push(text);
    const queued = session.queue.length;
    kick(session);
    return reply({ queued }, 202);
  };

  const stopRun = (session: Session) => {
    const stopped = session.status !== "stopped";
    if (stopped) {
      interrupt(session, "stopped");
      session.queue = [];
      post(session, { event: "stopped" });
    }
    return reply({ stopped });
  };

  const suspendRun = (session: Session) => {
    if (session.status === "stopped") {
      return stoppedSession();
    }
    const suspended = session.status !== "suspended";
    if (suspended) {
      interrupt(session, "suspended");
      post(session, {
        event: "suspended",
        reason: "manual",
        snapshotSavedAt: Date.now(),
      });
    }
    return reply({ suspended }, 202);
  };

  /** Wakes a suspended session, or reopens a stopped one. */
  const resumeRun = (session: Session) => {
    const resumed =
      session.status === "stopped" || session.status === "suspended";
    if (resumed) {
      session.status = "idle";
      post(session, { event: "resumed" });
      kick(session);
    }
    return reply({ resumed }, 202);
  };

  const controls = { stop: stopRun, suspend: suspendRun, resume: resumeRun };

  const controlRun = (action: keyof typeof controls, body: unknown) => {
    const parsed =
      action === "resume" ? parseRunResume(body) : parseRunnerRef(body);
    if (!parsed.ok) {
      return badRequest(parsed.message);
    }
    const session = findSession(parsed.value);
    return session ? controls[action](session) : noSession();
  };

  const runStatus = async (body: unknown) => {
    const parsed = parseRunStatus(body);
    if (!parsed.ok) {
      return badRequest(parsed.message);
    }
    if (!sessions.has(parsed.value.sessionId)) {
      return reply({ exists: false });
    }
    const session = findSession(parsed.value);
    if (!session) {
      return noSession();
    }
    if (parsed.value.flush) {
      await session.chain;
    }
    const running = session.status === "running";
    return reply({
      exists: true,
      status: session.status,
      turns: session.turns,
      queueLength: session.queue.length,
      inFlight: running,
      active: running,
      lastActivityAt: session.lastActivityAt,
      outbox: { pending: session.pending, lastSeq: session.seq },
      ...(session.lastTerminal ? { lastTerminal: session.lastTerminal } : {}),
    });
  };

  const remoteControl = (action: string, body: unknown) => {
    const parsed =
      action === "start" ? parseRemoteControlStart(body) : parseRunnerRef(body);
    if (!parsed.ok) {
      return badRequest(parsed.message);
    }
    const session = sessions.get(parsed.value.sessionId);
    if (!session) {
      return noSession();
    }
    if (action === "start") {
      post(session, {
        event: "remote-control-started",
        url: REMOTE_CONTROL_URL,
      });
      return reply({ starting: true }, 202);
    }
    post(session, {
      event: "remote-control-ended",
      remoteControlReason: "stopped",
    });
    return reply({ stopping: true }, 202);
  };

  const runRoute = (action: string, body: unknown) => {
    if (action === "capabilities") {
      return reply(RUN_CAPABILITIES);
    }
    if (action === "start") {
      return startRun(body);
    }
    if (action === "message") {
      return messageRun(body);
    }
    if (action === "status") {
      return runStatus(body);
    }
    if (action === "stop" || action === "suspend" || action === "resume") {
      return controlRun(action, body);
    }
    if (action.startsWith("remote-control/")) {
      return remoteControl(action.slice("remote-control/".length), body);
    }
    return noRoute();
  };

  // ---- Sign-in and connections -------------------------------------------------

  const connectionKey = (body: Body) =>
    `${body.organizationId}:${body.userId}:${body.harnessId ?? "claude-code"}`;

  const attemptOf = (
    attemptId: string,
    status: Attempt["status"]
  ): Attempt => ({
    attemptId,
    harnessId: "claude-code",
    mode: "remote-control",
    status,
    expiresAt: Date.now() + LOGIN_TTL_MS,
    ...(status === "connected" ? { account: ACCOUNT } : {}),
  });

  const loginRoute = (pathname: string, body: Body) => {
    if (pathname === "/login/start") {
      const attempt = attemptOf(String(body.attemptId), "connected");
      disconnected.delete(connectionKey(body));
      const owner = {
        organizationId: String(body.organizationId),
        userId: String(body.userId),
      };
      sendCallback(config, owner, attempt);
      return reply(attempt);
    }
    const id = LOGIN_PATH.exec(pathname)?.groups?.id;
    if (!id) {
      return noRoute();
    }
    const status = pathname.endsWith("/cancel") ? "cancelled" : "connected";
    return reply(attemptOf(decodeURIComponent(id), status));
  };

  const connectionRoute = (action: string, body: Body) => {
    const key = connectionKey(body);
    const connected = !disconnected.has(key);
    const test = {
      ok: true,
      durationMs: 1,
      reply: "FAKE reply",
      account: ACCOUNT,
    };
    if (action === "status") {
      return reply(
        connected
          ? { connected, account: ACCOUNT, kind: "full" }
          : { connected }
      );
    }
    if (action === "test") {
      return reply(test);
    }
    if (action === "token") {
      disconnected.delete(key);
      return reply({ connected: true, account: ACCOUNT, test });
    }
    if (action === "disconnect") {
      disconnected.add(key);
      return reply({ ok: true });
    }
    if (action === "adopt") {
      return reply({ adopted: true, account: ACCOUNT, kind: "full" });
    }
    if (action === "remote-control/status") {
      return reply({ connected: true, subscriptionType: ACCOUNT.plan });
    }
    if (action === "remote-control/disconnect") {
      return reply({ ok: true });
    }
    return noRoute();
  };

  // ---- Repository prep ---------------------------------------------------------

  const runPrep = async (
    body: unknown,
    signal: AbortSignal
  ): Promise<string> => {
    const parsed = parseStartBody(body);
    if (!parsed.ok) {
      return "failed";
    }
    const { organizationId, userId, repositoryId, prepId } = parsed.value;
    const base = {
      kind: "repo-prep",
      organizationId,
      userId,
      repositoryId,
      prepId,
    };
    const startedAt = Date.now();
    for (const step of ["cloning", "installing", "snapshotting"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one step at a time.
      await deliver({ ...base, status: "building", step });
      await pause(stepMs, signal);
      if (signal.aborted) {
        await deliver({ ...base, status: "cancelled" });
        return "cancelled";
      }
    }
    await deliver({
      ...base,
      status: "ready",
      commitSha: fakeSha(),
      snapshotKey: `repo-snapshots/v1/${organizationId}/${repositoryId}/${prepId}.tar.zst`,
      sizeBytes: 1024,
      durationMs: Date.now() - startedAt,
      logTail: "(fake) nothing was cloned or installed",
    });
    return "ready";
  };

  const prepRoute = (action: string, body: unknown) => {
    const parsed =
      action === "start" ? parseStartBody(body) : parseRepoRef(body);
    if (!parsed.ok) {
      return badRequest(parsed.message);
    }
    const { organizationId, repositoryId } = parsed.value;
    const key = `${organizationId}:${repositoryId}`;
    const current = preps.get(key);
    if (action === "start") {
      const { prepId } = body as { prepId: string };
      const prep = { abort: new AbortController(), status: "building" };
      current?.abort.abort();
      preps.set(key, prep);
      runPrep(body, prep.abort.signal).then((status) => {
        prep.status = status;
      });
      return reply({ prepId, status: "building" }, 202);
    }
    if (action === "status") {
      return reply({ status: current?.status ?? "idle" });
    }
    const cancelled = current?.status === "building";
    current?.abort.abort();
    if (action === "cancel") {
      return reply({ cancelled });
    }
    preps.delete(key);
    return action === "delete" ? reply({ deleted: 0 }) : noRoute();
  };

  // ---- Server ------------------------------------------------------------------

  const route = async (request: Request): Promise<Response> => {
    if (request.headers.get("authorization") !== `Bearer ${secret}`) {
      return refuse(401, "unauthorized", "Missing or invalid token.");
    }
    const { pathname } = new URL(request.url);
    const body: Body =
      request.method === "POST"
        ? ((await request.json().catch(() => null)) ?? {})
        : {};
    const [, area = "", ...rest] = pathname.split("/");
    const action = rest.join("/");
    if (area === "login") {
      return loginRoute(pathname, body);
    }
    if (request.method !== "POST") {
      return noRoute();
    }
    if (area === "connection") {
      return connectionRoute(action, body);
    }
    if (area === "repo-prep") {
      return prepRoute(action, body);
    }
    return area === "run" ? runRoute(action, body) : noRoute();
  };

  const server = serve({
    hostname: "127.0.0.1",
    port: options.port ?? 1337,
    fetch: route,
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => {
      for (const session of sessions.values()) {
        session.abort?.abort();
      }
      for (const prep of preps.values()) {
        prep.abort.abort();
      }
      server.stop(true);
    },
  };
};

/** `name=value` lines of packages/runtime/.env; the environment wins. */
const readEnv = (name: string): string => {
  const fromEnv = process.env[name];
  if (fromEnv !== undefined) {
    return fromEnv;
  }
  let text = "";
  try {
    text = readFileSync(new URL("../.env", import.meta.url), "utf8");
  } catch {
    return "";
  }
  for (const line of text.split("\n")) {
    const groups = ENV_LINE.exec(line)?.groups;
    if (groups?.name === name) {
      return groups.value ?? "";
    }
  }
  return "";
};

if (import.meta.main) {
  const worker = startFakeWorker({
    secret: readEnv("SERVICE_SECRET"),
    siteUrl: readEnv("CONVEX_SITE_URL"),
    port: Number(process.env.FAKE_WORKER_PORT ?? 1337),
    stepMs: Number(process.env.FAKE_WORKER_STEP_MS ?? 1000),
    heartbeatMs: Number(process.env.FAKE_WORKER_HEARTBEAT_MS ?? 10_000),
  });
  log(`listening on ${worker.url} (everything it reports is FAKE)`);
}
