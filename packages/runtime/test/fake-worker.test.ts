import { afterAll, describe, expect, test } from "bun:test";
import { serve, sleep } from "bun";
import { startFakeWorker } from "../scripts/fake-worker.ts";

const secret = "test-secret";
const events: Record<string, unknown>[] = [];
const stub = serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    events.push((await request.json()) as Record<string, unknown>);
    return Response.json({ ok: true });
  },
});
const worker = startFakeWorker({
  port: 0,
  secret,
  siteUrl: `http://127.0.0.1:${stub.port}`,
  stepMs: 5,
});

afterAll(() => {
  worker.stop();
  stub.stop(true);
});

const owner = { organizationId: "org1", userId: "workspace" };

const call = async (path: string, body: object, token = secret) => {
  const response = await fetch(`${worker.url}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...owner, ...body }),
  });
  return { status: response.status, json: await response.json() };
};

const start = (sessionId: string, prompt: string, extra: object = {}) =>
  call("/run/start", {
    ...extra,
    sessionId,
    harnessId: "claude-code",
    instance: "basic",
    prompt,
    gitToken: "",
    env: {},
    repo: {
      fullName: "acme/app",
      cloneUrl: "https://github.com/acme/app.git",
      branch: "main",
      workBranch: `handoff/${sessionId}`,
    },
  });

/** The session's callbacks, once one of them is `event`. */
const until = async (sessionId: string, event: string) => {
  for (let tries = 0; tries < 400; tries += 1) {
    const seen = events.filter((entry) => entry.sessionId === sessionId);
    if (seen.some((entry) => entry.event === event)) {
      return seen;
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling.
    await sleep(5);
  }
  throw new Error(`no ${event} for ${sessionId}`);
};

describe("fake worker", () => {
  test("refuses a remote Convex and a wrong secret", async () => {
    expect(() =>
      startFakeWorker({ secret, siteUrl: "https://x.convex.site" })
    ).toThrow("localhost");
    expect((await call("/run/capabilities", {}, "nope")).status).toBe(401);
  });

  test("login connects at once with fake account details", async () => {
    const { json } = await call("/login/start", {
      attemptId: "a1",
      harnessId: "claude-code",
      mode: "remote-control",
    });
    expect(json).toMatchObject({ attemptId: "a1", status: "connected" });
    expect(json.account.plan).toBe("FAKE plan");
  });

  test("a run streams ordered callbacks, takes a follow-up and stops", async () => {
    expect((await start("s1", "Fix the README")).json).toEqual({
      runnerName: "session:s1",
    });
    const first = await until("s1", "turn-finished");
    expect(first[0]?.event).toBe("started");
    expect(first.map((entry) => entry.seq)).toEqual(
      first.map((_, index) => index + 1)
    );
    expect(first.at(-1)?.result).toMatchObject({
      branch: "handoff/s1",
      pushed: true,
    });
    const ref = { sessionId: "s1", runnerName: "session:s1" };
    await call("/run/message", { ...ref, text: "again !fail" });
    await until("s1", "failed");
    await call("/run/stop", ref);
    await until("s1", "stopped");
    const status = await call("/run/status", { ...ref, flush: true });
    expect(status.json).toMatchObject({ status: "stopped", turns: 2 });
  });

  test("!ask calls ask_orchestrator on the handoff MCP server", async () => {
    await start("s2", "!ask", {
      mcpServers: [
        {
          name: "handoff",
          url: `http://host.docker.internal:${stub.port}/mcp`,
          headers: { Authorization: "Bearer session-token" },
        },
      ],
    });
    await until("s2", "turn-finished");
    expect(events).toContainEqual(
      expect.objectContaining({
        method: "tools/call",
        params: expect.objectContaining({ name: "ask_orchestrator" }),
      })
    );
  });

  test("repo prep reports ready", async () => {
    await call("/repo-prep/start", {
      repositoryId: "r1",
      prepId: "p1",
      instance: "basic",
      installCommand: null,
      env: {},
      token: "",
      repo: {
        fullName: "acme/app",
        cloneUrl: "https://github.com/acme/app.git",
        branch: "main",
      },
    });
    for (let tries = 0; tries < 200; tries += 1) {
      if (events.some((entry) => entry.status === "ready")) {
        break;
      }
      // biome-ignore lint/performance/noAwaitInLoops: polling.
      await sleep(5);
    }
    expect(events.some((entry) => entry.status === "ready")).toBe(true);
  });
});
