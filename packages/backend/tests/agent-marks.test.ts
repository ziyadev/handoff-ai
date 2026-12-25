import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { ConvexError } from "convex/values";
import { MARKS, markSpecValidator } from "../convex/marks/stored";
import { validate } from "../convex/marks/validate";
import { FakeDb } from "./fake-db";
import { LIGHTHOUSE, OBSCENE } from "./fixtures/marks";

// Avatars on agents: who may set and generate them, what the server refuses
// to store, and the generate action against a fake OpenRouter.

const ORG = "org_1";
let permissions: Record<string, string[]> = { agent: ["manage"] };
let isLimited = false;

const active = () => ({
  userId: "user_1",
  access: { organization: { id: ORG } },
  permissions,
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: (_ctx: unknown, wanted: Record<string, string[]>) => {
    const isAllowed = Object.entries(wanted).every(([resource, actions]) =>
      actions.every((item) => permissions[resource]?.includes(item))
    );
    return isAllowed
      ? Promise.resolve(active())
      : Promise.reject(
          new ConvexError("You don't have permission to do that.")
        );
  },
}));

const orchestrators = await import("../convex/orchestrators");
const agentRoles = await import("../convex/agentRoles");
const agentMarks = await import("../convex/agentMarks");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const call = async <T = unknown>(
  fn: unknown,
  callCtx: unknown,
  args: unknown = {}
) => (await (fn as { _handler: Handler })._handler(callCtx, args)) as T;

let db: FakeDb;
let ctx: unknown;
let leadId: string;

interface Generated {
  from: string;
  rounds: number;
  spec: unknown;
}

const actionCtx = {
  runMutation: (_ref: unknown, args: object) =>
    "costUsd" in args
      ? call(agentMarks.recordCost, ctx, args)
      : call(agentMarks.begin, ctx, args),
};
const generate = (variant = 0, avoid: unknown[] = []) =>
  call<Generated>(agentMarks.generate, actionCtx, {
    name: "Lighthouse keeper",
    description: "Watches uptime",
    variant,
    avoid,
  });

const realFetch = globalThis.fetch;
const sent: {
  messages: { content: string }[];
  model: string;
  response_format: { type: string };
}[] = [];
/** OpenRouter answering `answers` in turn. */
const answering = (...answers: string[]) => {
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    const content = answers[sent.length - 1] ?? "Done.";
    return Promise.resolve(
      Response.json({
        choices: [{ message: { role: "assistant", content } }],
        usage: { cost: 0.01 },
      })
    );
  }) as unknown as typeof fetch;
};

beforeEach(async () => {
  permissions = { agent: ["manage"] };
  isLimited = false;
  sent.length = 0;
  process.env.OPENROUTER_API_KEY = "fake";
  db = new FakeDb();
  ctx = {
    db,
    scheduler: { runAfter: () => Promise.resolve("job") },
    runQuery: () => Promise.resolve(null),
    // The rate limiter component.
    runMutation: () =>
      Promise.resolve(
        isLimited ? { ok: false, retryAfter: 60_000 } : { ok: true }
      ),
  };
  await call(orchestrators.ensureDefaults, ctx);
  leadId = db.rows("orchestrators").find((row) => row.isLead)?._id as string;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const roleArgs = (mark?: unknown) => ({
  orchestratorId: leadId,
  name: "Lighthouse keeper",
  purpose: "",
  instructions: "",
  harnessId: "claude-code",
  modelId: "claude-sonnet-5-5",
  integrationIds: [],
  permission: "read-only",
  approvals: [],
  budgetPerSessionUsd: 1,
  ...(mark ? { mark } : {}),
});

describe("saving a mark", () => {
  test("a role keeps a library mark and a checked custom one", async () => {
    const { id } = await call<{ id: string }>(
      agentRoles.create,
      ctx,
      roleArgs({ kind: "library", id: "data" })
    );
    const row = () => db.rows("agentRoles").find((role) => role._id === id);
    expect(row()?.mark).toEqual({ kind: "library", id: "data" });
    await call(agentRoles.update, ctx, {
      id,
      expectedRevision: 1,
      patch: { mark: { kind: "custom", spec: LIGHTHOUSE } },
    });
    expect(row()?.mark).toEqual({ kind: "custom", spec: LIGHTHOUSE });
  });

  test("refuses a custom mark that breaks a rule, and the lead's mark", async () => {
    const before = db.rows("agentRoles").length;
    await expect(
      call(agentRoles.create, ctx, roleArgs({ kind: "custom", spec: OBSCENE }))
    ).rejects.toThrow("can't be used");
    await expect(
      call(agentRoles.create, ctx, roleArgs({ kind: "library", id: "handoff" }))
    ).rejects.toThrow("reserved for the lead");
    expect(db.rows("agentRoles")).toHaveLength(before);
  });

  test("a specialist takes one; the lead keeps its own", async () => {
    const { id } = await call<{ id: string }>(orchestrators.create, ctx, {
      name: "AppSec",
      icon: "shield",
      mark: { kind: "library", id: "security" },
      charter: "",
      scope: [],
      copyRoleIds: [],
    });
    const row = db.rows("orchestrators").find((doc) => doc._id === id);
    expect(row?.mark).toEqual({ kind: "library", id: "security" });
    const lead = db.rows("orchestrators").find((doc) => doc.isLead);
    await expect(
      call(orchestrators.update, ctx, {
        id: leadId,
        expectedRevision: lead?.revision,
        patch: { mark: { kind: "library", id: "data" } },
      })
    ).rejects.toThrow("lead keeps");
  });

  test("needs agent:manage", async () => {
    permissions = { thread: ["create"] };
    await expect(
      call(agentRoles.create, ctx, roleArgs({ kind: "library", id: "data" }))
    ).rejects.toThrow("permission");
  });
});

describe("agentMarks.generate", () => {
  test("a good answer comes back as is and is booked to the lead", async () => {
    answering(JSON.stringify(LIGHTHOUSE));
    const result = await generate();
    expect(result).toMatchObject({ from: "model", rounds: 1 });
    expect(sent[0]?.response_format.type).toBe("json_schema");
    const [spend] = db.rows("orchestratorSpend");
    expect(spend).toMatchObject({ orchestratorId: leadId, spentUsd: 0.01 });
  });

  test("a bad answer is repaired", async () => {
    answering(JSON.stringify(OBSCENE), JSON.stringify(LIGHTHOUSE));
    expect(await generate()).toMatchObject({ from: "model", rounds: 2 });
    expect(sent).toHaveLength(2);
  });

  test("always bad: three answers, then the composer, new on every try", async () => {
    answering();
    const first = await generate();
    expect(first).toMatchObject({ from: "composer", rounds: 3 });
    expect(sent).toHaveLength(3);
    expect(validate(first.spec, MARKS).ok).toBe(true);
    const second = await generate(1, [first.spec]);
    expect(second.spec).not.toEqual(first.spec);
  });

  test("an answer with small shapes comes back without them", async () => {
    const small = MARKS.find((mark) => mark.small)?.small;
    expect(small).toBeDefined();
    answering(JSON.stringify({ ...LIGHTHOUSE, small }));
    const { from, spec } = await generate();
    expect(from).toBe("model");
    // Convex refuses to return a field that isn't in the validator.
    const allowed = Object.keys(markSpecValidator.fields);
    expect(allowed).toEqual(
      expect.arrayContaining(Object.keys(spec as object))
    );
  });

  test("earlier tries that aren't real marks never reach the prompt", async () => {
    answering(JSON.stringify(LIGHTHOUSE));
    const long = { ...LIGHTHOUSE, name: "LONGNAME".repeat(100_000) };
    const empty = { ...LIGHTHOUSE, name: "NOPARTS", parts: [] };
    const real = { ...LIGHTHOUSE, name: "Earlier try", verb: "beams" };
    const { rounds } = await generate(1, [long, empty, real]);
    expect(rounds).toBeGreaterThan(0);
    const prompt = JSON.stringify(sent[0]?.messages);
    expect(prompt).not.toContain("LONGNAME");
    expect(prompt).not.toContain("NOPARTS");
    expect(prompt).toContain("Earlier try beams");
  });

  test("an error or no key still gives a mark", async () => {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response("no", { status: 500 })
      )) as unknown as typeof fetch;
    expect(await generate()).toMatchObject({ from: "composer", rounds: 0 });
    process.env.OPENROUTER_API_KEY = "";
    expect(await generate()).toMatchObject({ from: "composer", rounds: 0 });
  });

  test("desktop: drawn by the local gateway with the lead's model", async () => {
    process.env.LLM_GATEWAY_URL = "http://127.0.0.1:14337/llm/v1/";
    process.env.SERVICE_SECRET = "local-secret";
    const urls: string[] = [];
    const auth: string[] = [];
    globalThis.fetch = ((url: string, init: RequestInit) => {
      urls.push(url);
      auth.push(String((init.headers as Record<string, string>).Authorization));
      sent.push(JSON.parse(String(init.body)));
      return Promise.resolve(
        Response.json({
          choices: [
            {
              message: {
                role: "assistant",
                content: JSON.stringify(LIGHTHOUSE),
              },
            },
          ],
        })
      );
    }) as unknown as typeof fetch;
    try {
      expect(await generate()).toMatchObject({ from: "model", rounds: 1 });
      expect(urls).toEqual(["http://127.0.0.1:14337/llm/v1/chat/completions"]);
      expect(auth).toEqual(["Bearer local-secret"]);
      expect(sent[0]?.model).toBe("anthropic/claude-sonnet-5-6");
    } finally {
      process.env.LLM_GATEWAY_URL = "";
      process.env.SERVICE_SECRET = "";
    }
  });

  test("desktop with no login: a clear error, not a spinner or a silent stand-in", async () => {
    process.env.LLM_GATEWAY_URL = "http://127.0.0.1:14337/llm/v1";
    globalThis.fetch = (() =>
      Promise.resolve(
        Response.json(
          { error: { message: "No AI subscription", code: 401 } },
          { status: 401 }
        )
      )) as unknown as typeof fetch;
    try {
      await expect(generate()).rejects.toThrow(ConvexError);
      await expect(generate()).rejects.toMatchObject({
        data: { code: "no_login", message: agentMarks.NO_LOGIN_MESSAGE },
      });
    } finally {
      process.env.LLM_GATEWAY_URL = "";
    }
  });

  test("a model that never answers: the composer answers by the deadline", async () => {
    let started = 0;
    globalThis.fetch = ((_url: string, init: RequestInit) => {
      started += 1;
      // Ignores the abort, like a runtime whose fetch can't be cancelled.
      expect(init.signal).toBeInstanceOf(AbortSignal);
      return new Promise(() => undefined);
    }) as unknown as typeof fetch;
    const realSetTimeout = globalThis.setTimeout;
    // Every deadline fires at once.
    globalThis.setTimeout = ((fn: () => void) =>
      realSetTimeout(fn, 0)) as unknown as typeof setTimeout;
    try {
      expect(await generate()).toMatchObject({ from: "composer", rounds: 0 });
      expect(started).toBe(1);
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
  });

  test("needs agent:manage and is rate limited, before any model call", async () => {
    answering(JSON.stringify(LIGHTHOUSE));
    permissions = { thread: ["create"] };
    await expect(generate()).rejects.toThrow("permission");
    permissions = { agent: ["manage"] };
    isLimited = true;
    await expect(generate()).rejects.toThrow("Too many avatars");
    expect(sent).toHaveLength(0);
  });
});
