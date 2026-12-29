import { beforeEach, describe, expect, mock, test } from "bun:test";
import { streamText } from "ai";
import { getFunctionName } from "convex/server";
import { FakeDb, setLeadTurnRow, withLeadTurnRow } from "./fake-db";

// Stop (orchestratorStop.ts): a person ends the lead's running turn. The
// turn is flagged (`stopSeq`), the running turn polls the flag, aborts its
// model call and keeps what it had written, then a "stopped" line. A turn
// not started yet is dropped with its events.

const ORG = "org_1";
const DANA = "user_dana";
const MEMBERS = [
  {
    memberId: "m1",
    userId: DANA,
    role: "owner",
    createdAt: 1,
    name: "Dana Lee",
    email: "dana@example.com",
    image: null,
  },
];

const active = () => ({
  userId: DANA,
  access: { organization: { id: ORG } },
  permissions: { thread: ["create", "handoff"] },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

// The fake model below is a v2 one: no compatibility warnings in the output.
Object.assign(globalThis, { AI_SDK_LOG_WARNINGS: false });

const chats = await import("../convex/chats");
const stop = await import("../convex/orchestratorStop");
const live = await import("../convex/orchestratorLive");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;

const argKeys = (args: unknown) => Object.keys((args ?? {}) as object).sort();

const callRef = (ref: unknown, args: unknown) => {
  if (
    (args as { config?: { rate?: unknown } } | undefined)?.config?.rate !==
    undefined
  ) {
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  const keys = argKeys(args).join(",");
  if (keys === "organizationId") {
    return Promise.resolve(MEMBERS);
  }
  if (keys === "organizationId,userId") {
    return Promise.resolve({ memberId: "m1", role: "owner", dynamicRoles: [] });
  }
  throw new Error(`unexpected call ${getFunctionName(ref as never)}`);
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const rows = (table: string) => db.rows(table) as Row[];
const threadRow = (id: string) =>
  withLeadTurnRow(
    db,
    rows("threads").find((row) => row._id === id) as Row
  ) as Row & {
    orchestrator: Record<string, unknown>;
  };

const createChat = async () =>
  (
    await run<{ chatId: string }>(chats.create, {
      text: "Write me a long story",
    })
  ).chatId;

beforeEach(() => {
  db = new FakeDb();
  Object.assign(db, {
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  });
  ctx = {
    db,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: { runAfter: () => Promise.resolve("job") },
  };
});

describe("stop flag", () => {
  test("stopping a running turn flags it; the turn sees the flag", async () => {
    const chatId = await createChat();
    const state = threadRow(chatId).orchestrator;
    expect(state.running).toBe(true);
    const turnSeq = state.turnSeq as number;
    expect(await run(stop.stopRequested, { threadId: chatId, turnSeq })).toBe(
      false
    );
    expect(
      (await run<{ working: boolean }>(chats.get, { chatId })).working
    ).toBe(true);

    expect(await run(chats.stop, { chatId })).toBe("stopping");
    expect(threadRow(chatId).orchestrator.stopSeq).toBe(turnSeq);
    expect(await run(stop.stopRequested, { threadId: chatId, turnSeq })).toBe(
      true
    );
    // The Stop button goes as soon as the flag is written.
    expect(
      (await run<{ working: boolean }>(chats.get, { chatId })).working
    ).toBe(false);
    // A later turn isn't stopped by it.
    expect(
      await run(stop.stopRequested, { threadId: chatId, turnSeq: turnSeq + 1 })
    ).toBe(true);
    await setLeadTurnRow(db, chatId, {
      ...threadRow(chatId).orchestrator,
      turnSeq: turnSeq + 1,
    });
    expect(
      await run(stop.stopRequested, { threadId: chatId, turnSeq: turnSeq + 1 })
    ).toBe(false);
  });

  test("an idle chat has nothing to stop", async () => {
    const chatId = await createChat();
    await setLeadTurnRow(db, chatId, {
      running: false,
      pendingWakes: 0,
      turnSeq: 1,
    });
    expect(await run(chats.stop, { chatId })).toBe("idle");
    expect(rows("threadActivities").some((row) => row.kind === "stopped")).toBe(
      false
    );
  });

  test("a held message is dropped and the chat says stopped", async () => {
    const chatId = await createChat();
    const now = Date.now();
    await setLeadTurnRow(db, chatId, {
      running: false,
      pendingWakes: 1,
      turnSeq: 1,
      heldSince: now,
      heldUntil: now + 1500,
      heldSeq: 3,
    });
    expect(
      (await run<{ working: boolean }>(chats.get, { chatId })).working
    ).toBe(true);
    expect(await run(chats.stop, { chatId })).toBe("cancelled");
    const state = threadRow(chatId).orchestrator;
    expect(state).toMatchObject({ running: false, pendingWakes: 0 });
    expect(state.heldSince).toBeUndefined();
    expect(
      rows("orchestratorEvents").every((row) => row.consumedAt !== undefined)
    ).toBe(true);
    expect(rows("threadActivities").at(-1)).toMatchObject({
      type: "event",
      kind: "stopped",
    });
    expect(
      (await run<{ working: boolean }>(chats.get, { chatId })).working
    ).toBe(false);
  });

  test("a turn waiting on its retry shows as working, and Stop drops it", async () => {
    const chatId = await createChat();
    await setLeadTurnRow(db, chatId, {
      running: false,
      pendingWakes: 1,
      turnSeq: 1,
      retryAttempt: 1,
      retryAt: Date.now() + 60_000,
      retryKind: "server",
    });
    // Thinking and Stop stay up through the backoff, also after a reload.
    expect(
      (await run<{ working: boolean }>(chats.get, { chatId })).working
    ).toBe(true);
    expect(await run(chats.stop, { chatId })).toBe("cancelled");
    const state = threadRow(chatId).orchestrator;
    expect(state).toMatchObject({ running: false, pendingWakes: 0 });
    expect(state.retryAt).toBeUndefined();
    expect(
      rows("orchestratorEvents").every((row) => row.consumedAt !== undefined)
    ).toBe(true);
    expect(
      (await run<{ working: boolean }>(chats.get, { chatId })).working
    ).toBe(false);
  });

  test("a turn whose run died isn't shown as thinking", async () => {
    const chatId = await createChat();
    await setLeadTurnRow(db, chatId, {
      running: true,
      pendingWakes: 1,
      turnSeq: 1,
      // Started before this deployment did: its action is gone.
      turnStartedAt: 1,
    });
    expect(
      (await run<{ working: boolean }>(chats.get, { chatId })).working
    ).toBe(false);
  });

  test("a turn that gave up offers Try again, which runs it again", async () => {
    const chatId = await createChat();
    // Escalated (a stalled model): its events still wait, nothing runs.
    await setLeadTurnRow(db, chatId, {
      running: false,
      pendingWakes: 1,
      turnSeq: 1,
    });
    const before = await run<{ canRetry: boolean; working: boolean }>(
      chats.get,
      { chatId }
    );
    expect(before).toMatchObject({ canRetry: true, working: false });
    expect(await run(chats.retry, { chatId })).toBe(true);
    const state = threadRow(chatId).orchestrator;
    expect(state.running || state.heldSince !== undefined).toBe(true);
    expect(
      await run<{ canRetry: boolean; working: boolean }>(chats.get, { chatId })
    ).toMatchObject({ canRetry: false, working: true });
  });

  test("a stopped turn keeps its partial reply, then the stopped line", async () => {
    const chatId = await createChat();
    await run(stop.recordStopped, {
      threadId: chatId,
      agentKey: "handoff",
      partial: "Once upon a time, there was",
    });
    const tail = rows("threadActivities").slice(-2);
    expect(tail[0]).toMatchObject({
      type: "message",
      body: "Once upon a time, there was",
    });
    expect(tail[1]).toMatchObject({ type: "event", kind: "stopped" });
  });
});

// ---- The turn's model call ends promptly on Stop ---------------------------

const DELTA_MS = 25;
const DELTAS = 200;

/** A model that streams one word every DELTA_MS and honours its abort signal. */
const slowModel = () => ({
  specificationVersion: "v2" as const,
  provider: "fake",
  modelId: "slow",
  supportedUrls: {},
  doGenerate: () => Promise.reject(new Error("stream only")),
  doStream: ({ abortSignal }: { abortSignal?: AbortSignal }) => {
    let sent = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        controller.enqueue({ type: "text-start", id: "t" });
        const tick = () => {
          if (sent >= DELTAS) {
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({
              type: "finish",
              finishReason: "stop",
              usage: { inputTokens: 1, outputTokens: DELTAS, totalTokens: 1 },
            });
            controller.close();
            return;
          }
          sent += 1;
          controller.enqueue({ type: "text-delta", id: "t", delta: "word " });
          timer = setTimeout(tick, DELTA_MS);
        };
        abortSignal?.addEventListener("abort", () => {
          clearTimeout(timer);
          controller.error(abortSignal.reason);
        });
        tick();
      },
    });
    return Promise.resolve({ stream });
  },
});

test("Stop aborts the streaming reply within a poll and keeps what was written", async () => {
  let flagged = false;
  const clock = live.createTurnClock({ onIdle: () => undefined });
  const watch = live.watchForStop({
    check: () => Promise.resolve(flagged),
    everyMs: 20,
    onStop: () => clock.stop(),
  });
  const drafts = live.createDraftReporter({
    write: () => Promise.resolve(),
    max: 100_000,
  });
  const capture = live.createDraftCapture({
    canShow: () => true,
    limit: 100_000,
    onWriting: () => undefined,
    reporter: drafts,
  });
  const started = Date.now();
  setTimeout(() => {
    flagged = true;
  }, 150);
  const result = streamText({
    model: slowModel() as never,
    prompt: "Tell me a story",
    abortSignal: clock.signal,
    onChunk: ({ chunk }) => {
      capture(chunk as never);
    },
    onError: () => undefined,
  });
  await result.consumeStream();
  const elapsed = Date.now() - started;
  watch.dispose();
  clock.dispose();
  expect(clock.stopped()).toBe(true);
  expect(clock.timedOut()).toBeNull();
  expect(clock.signal.aborted).toBe(true);
  // The full reply takes DELTAS * DELTA_MS = 5 s; Stop ends it well before.
  expect(elapsed).toBeLessThan(1000);
  const kept = drafts.latest();
  expect(kept.startsWith("word")).toBe(true);
  expect(kept.length).toBeLessThan("word ".length * DELTAS);
});

test("watchForStop ignores failed checks and stops once", async () => {
  let calls = 0;
  let stops = 0;
  const watch = live.watchForStop({
    check: () => {
      calls += 1;
      if (calls === 1) {
        return Promise.reject(new Error("transient"));
      }
      return Promise.resolve(calls >= 3);
    },
    everyMs: 5,
    onStop: () => {
      stops += 1;
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 80));
  watch.dispose();
  expect(stops).toBe(1);
  expect(calls).toBe(3);
});
