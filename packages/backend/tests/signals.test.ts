import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Signals core (docs/signals-design.md): generic webhook verification,
// ingestion (dedupe, rate limits, paused sources), grouping, the rule
// matcher, decisions, access and cleanup. Handlers run against an in-memory
// db; the workspace guards read `viewer`, scheduled functions are queued and
// drained by hand, and the rate limiter component is answered by
// `limitedNames`.

interface Viewer {
  organizationId: string;
  permissions: Record<string, string[]>;
  userId: string;
}

const ORG = "org_1";
const OTHER_ORG = "org_2";
const ADMIN: Viewer = {
  userId: "user_admin",
  organizationId: ORG,
  permissions: { signal: ["manage"], thread: ["create"], agent: ["manage"] },
};
const MEMBER: Viewer = {
  userId: "user_member",
  organizationId: ORG,
  permissions: { thread: ["create"] },
};
const GUEST: Viewer = {
  userId: "user_guest",
  organizationId: ORG,
  permissions: {},
};
const OUTSIDER: Viewer = {
  userId: "user_outsider",
  organizationId: OTHER_ORG,
  permissions: { signal: ["manage"], thread: ["create"] },
};

let viewer: Viewer | null = ADMIN;

const active = () =>
  viewer
    ? {
        userId: viewer.userId,
        access: { organization: { id: viewer.organizationId } },
        permissions: viewer.permissions,
        isFallback: false,
      }
    : null;

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    return Promise.resolve(current);
  },
  requirePermission: (_ctx: unknown, wanted: Record<string, string[]>) => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    const allowed = Object.entries(wanted).every(([resource, actions]) =>
      actions.every((item) => current.permissions[resource]?.includes(item))
    );
    if (!allowed) {
      throw new ConvexError("You don't have permission to do that.");
    }
    return Promise.resolve(current);
  },
}));

process.env.INTEGRATIONS_ENC_KEY = btoa(
  String.fromCharCode(...new Uint8Array(32).fill(7))
);
process.env.CONVEX_SITE_URL = "http://127.0.0.1:3211";

const signalIngest = await import("../convex/signalIngest");
const signals = await import("../convex/signals");
const signalSources = await import("../convex/signalSources");
const signalCleanup = await import("../convex/signalCleanup");
const { decideWithRules, matchesClause, checkMatch } = await import(
  "../convex/signalMatch"
);
const { seedFullTeam } = await import("./fixtures/full-team");
const { encryptSecret } = await import("../convex/integrationCrypto");
const { signWebhookBody, verifyWebhookSignature, normalizeWebhook } =
  await import("../convex/signalVendors/webhook");
const { NormalizeError } = await import("../convex/signalVendors/types");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  signalIngest,
  signals,
  signalSources,
  signalCleanup,
};

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { args: unknown; name: string }[];
let limitedNames: Set<string>;

const handlerOf = (name: string): Handler => {
  const [module = "", fn = ""] = name.split(":");
  const registered = MODULES[module]?.[fn] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No handler for ${name}`);
  }
  return registered._handler;
};

const isRateLimitCall = (args: unknown): args is { name: string } => {
  const record = args as
    | { config?: { rate?: unknown }; name?: unknown }
    | undefined;
  return typeof record?.name === "string" && record.config?.rate !== undefined;
};

const callRef = (ref: unknown, args: unknown) => {
  // Rate limiter component calls carry the limit's `name` and `config`.
  if (isRateLimitCall(args)) {
    return Promise.resolve(
      limitedNames.has(args.name)
        ? { ok: false, retryAfter: 5000 }
        : { ok: true, retryAfter: undefined }
    );
  }
  return handlerOf(getFunctionName(ref as never))(ctx, args);
};

const makeCtx = (fakeDb: FakeDb) => ({
  db: fakeDb,
  runQuery: callRef,
  runMutation: callRef,
  scheduler: {
    runAfter: (_ms: number, ref: unknown, args: unknown) => {
      scheduled.push({ name: getFunctionName(ref as never), args });
      return Promise.resolve("job");
    },
  },
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

/** Runs queued scheduled functions (and whatever they schedule), in order. */
const drain = async (only?: string): Promise<void> => {
  const index = scheduled.findIndex(
    (queued) => only === undefined || queued.name === only
  );
  const [job] = index === -1 ? [] : scheduled.splice(index, 1);
  if (!job) {
    return;
  }
  await handlerOf(job.name)(ctx, job.args);
  await drain(only);
};

const errorText = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      const data = error.data as { code?: string } | string;
      return typeof data === "string" ? data : (data.code ?? "unknown");
    }
    throw error;
  }
  throw new Error("expected an error");
};

const SIGNATURE_FORMAT = /^t=\d+,v1=[0-9a-f]{64}$/u;
const HASHED_FINGERPRINT = /^h:[0-9a-f]+$/u;
const WEBHOOK_URL = /\/signals\/in\/pub_webhook_/u;
const GENERATED_SECRET = /^whsec_/u;
const SECRET = "whsec_test_secret_value";
let sourceCounter = 0;

const addSource = async (
  kind: string,
  {
    organizationId = ORG,
    status = "active",
  }: { organizationId?: string; status?: string } = {}
) => {
  sourceCounter += 1;
  const publicId = `pub_${kind}_${sourceCounter}_abcdef`;
  const id = await db.insert("signalSources", {
    organizationId,
    kind,
    name: `${kind} source`,
    publicId,
    status,
    setup: { mode: "manual" },
    config: {},
    createdBy: ADMIN.userId,
  });
  await db.insert("signalSourceSecrets", {
    organizationId,
    sourceId: id,
    signingSecretEnc: await encryptSecret(SECRET),
    keyVersion: 1,
  });
  return { id, publicId };
};

const event = (overrides: Record<string, unknown> = {}) => ({
  kind: "error",
  title: "TypeError: x is undefined",
  severity: "high",
  fingerprint: "fp-1",
  occurredAt: 1000,
  attributes: {},
  ...overrides,
});

let deliveryCounter = 0;
const ingest = async (
  sourceId: string,
  events: Record<string, unknown>[],
  deliveryId?: string
) => {
  deliveryCounter += 1;
  const result = await run<{ status: string }>(signalIngest.ingest, {
    sourceId,
    deliveryId: deliveryId ?? `d-${deliveryCounter}`,
    events,
    payloadExcerpt: "{}",
  });
  await drain("signalIngest:process");
  return result;
};

const rowsOf = (table: string) => db.rows(table);
type SignalRow = Record<string, unknown> & {
  decision: Record<string, unknown>;
  occurrenceCount: number;
  status: string;
};
const signalRows = () => rowsOf("signals") as SignalRow[];

const post = async (
  publicId: string,
  body: string,
  headers: Record<string, string> = {}
) => {
  const response = await signalIngest.handleSignalDelivery(
    ctx as never,
    new Request(`http://127.0.0.1:3211/signals/in/${publicId}`, {
      method: "POST",
      body,
      headers: { "content-type": "application/json", ...headers },
    })
  );
  await drain("signalIngest:process");
  return response;
};

beforeEach(() => {
  db = new FakeDb();
  ctx = makeCtx(db);
  scheduled = [];
  limitedNames = new Set();
  viewer = ADMIN;
});

describe("generic webhook verification", () => {
  const request = (body: string, headers: Record<string, string>) => ({
    body,
    headers: new Headers(headers),
    url: new URL("http://localhost/signals/in/x"),
  });
  const NOW = 1_700_000_000_000;

  test("bearer secret", async () => {
    const ok = await verifyWebhookSignature(
      request("{}", { authorization: `Bearer ${SECRET}` }),
      SECRET,
      NOW
    );
    expect(ok.ok).toBe(true);
    const bad = await verifyWebhookSignature(
      request("{}", { authorization: "Bearer nope" }),
      SECRET,
      NOW
    );
    expect(bad.ok).toBe(false);
    const missing = await verifyWebhookSignature(
      request("{}", {}),
      SECRET,
      NOW
    );
    expect(missing.ok).toBe(false);
  });

  test("HMAC signature with 5 minute tolerance", async () => {
    const body = '{"title":"hi"}';
    const signature = await signWebhookBody(SECRET, body, NOW);
    expect(signature).toMatch(SIGNATURE_FORMAT);
    const headers = { "x-handoff-signature": signature };
    expect(
      (await verifyWebhookSignature(request(body, headers), SECRET, NOW)).ok
    ).toBe(true);
    expect(
      (
        await verifyWebhookSignature(
          request(body, headers),
          SECRET,
          NOW + 4 * 60_000
        )
      ).ok
    ).toBe(true);
    expect(
      (
        await verifyWebhookSignature(
          request(body, headers),
          SECRET,
          NOW + 6 * 60_000
        )
      ).ok
    ).toBe(false);
    expect(
      (
        await verifyWebhookSignature(
          request('{"title":"tampered"}', headers),
          SECRET,
          NOW
        )
      ).ok
    ).toBe(false);
    expect(
      (await verifyWebhookSignature(request(body, headers), "other", NOW)).ok
    ).toBe(false);
  });

  test("normalizes one event, arrays and { events }", () => {
    const req = request("", {});
    const [single] = normalizeWebhook({ title: "Disk full" }, req, 5);
    expect(single?.kind).toBe("event");
    expect(single?.severity).toBe("medium");
    expect(single?.occurredAt).toBe(5);
    expect(single?.fingerprint).toMatch(HASHED_FINGERPRINT);
    const [again] = normalizeWebhook({ title: "Disk full" }, req, 9);
    expect(again?.fingerprint).toBe(single?.fingerprint);
    expect(
      normalizeWebhook([{ title: "a" }, { title: "b" }], req, 1)
    ).toHaveLength(2);
    expect(
      normalizeWebhook(
        { events: [{ title: "a", fingerprint: "x", severity: "critical" }] },
        req,
        1
      )[0]
    ).toMatchObject({ fingerprint: "x", severity: "critical" });
    expect(() => normalizeWebhook({ kind: "x" }, req, 1)).toThrow(
      NormalizeError
    );
  });
});

describe("HTTP ingest", () => {
  test("202 accepted, 200 duplicate on the same Idempotency-Key", async () => {
    const { publicId } = await addSource("webhook");
    const body = JSON.stringify({ title: "Disk full", severity: "high" });
    const headers = {
      authorization: `Bearer ${SECRET}`,
      "idempotency-key": "delivery-1",
    };
    const first = await post(publicId, body, headers);
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ status: "accepted", events: 1 });
    const second = await post(publicId, body, headers);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ status: "duplicate" });
    expect(rowsOf("signalEvents")).toHaveLength(1);
    expect(signalRows()).toHaveLength(1);
  });

  test("404 unknown source, 401 bad secret, 400 bad body, 413 too large", async () => {
    const { publicId } = await addSource("webhook");
    const auth = { authorization: `Bearer ${SECRET}` };
    expect((await post("pub_missing_123456", "{}", auth)).status).toBe(404);
    expect(
      (await post(publicId, "{}", { authorization: "Bearer wrong" })).status
    ).toBe(401);
    expect((await post(publicId, "not json", auth)).status).toBe(400);
    expect((await post(publicId, '{"kind":"x"}', auth)).status).toBe(400);
    const huge = JSON.stringify({ title: "x".repeat(300 * 1024) });
    expect((await post(publicId, huge, auth)).status).toBe(413);
    expect(rowsOf("signalEvents")).toHaveLength(0);
  });

  test("signed test events reach any kind with a secret", async () => {
    const { publicId } = await addSource("sentry");
    const body = JSON.stringify({
      kind: "test",
      title: "Test",
      severity: "info",
    });
    const response = await post(publicId, body, {
      "x-handoff-signature": await signWebhookBody(SECRET, body, Date.now()),
      "x-handoff-test": "1",
    });
    expect(response.status).toBe(202);
    expect(signalRows()[0]?.kind).toBe("test");
  });

  test("paused sources answer 202 and drop", async () => {
    const { publicId } = await addSource("webhook", { status: "paused" });
    const response = await post(publicId, '{"title":"x"}', {
      authorization: `Bearer ${SECRET}`,
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: "dropped" });
    expect(rowsOf("signalEvents")).toHaveLength(0);
  });

  test("429 with Retry-After when the source is over its rate", async () => {
    const { publicId } = await addSource("webhook");
    limitedNames.add("signalIngest");
    const response = await post(publicId, '{"title":"x"}', {
      authorization: `Bearer ${SECRET}`,
    });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("5");
    limitedNames = new Set(["signalIngestWorkspace"]);
    expect(
      (
        await post(publicId, '{"title":"y"}', {
          authorization: `Bearer ${SECRET}`,
        })
      ).status
    ).toBe(429);
    expect(rowsOf("signalEvents")).toHaveLength(0);
  });

  test("caps events per delivery at 20", async () => {
    const { publicId } = await addSource("webhook");
    const body = JSON.stringify(
      Array.from({ length: 25 }, (_, index) => ({ title: `e${index}` }))
    );
    const response = await post(publicId, body, {
      authorization: `Bearer ${SECRET}`,
    });
    expect(await response.json()).toEqual({ status: "accepted", events: 20 });
  });
});

describe("grouping", () => {
  test("same fingerprint increments; new fingerprint opens a signal", async () => {
    const { id } = await addSource("webhook");
    await ingest(id, [event({ severity: "low" })]);
    await ingest(id, [event({ severity: "critical", title: "Newer title" })]);
    await ingest(id, [event({ fingerprint: "fp-2" })]);
    const rows = signalRows();
    expect(rows).toHaveLength(2);
    const grouped = rows.find((row) => row.fingerprint === "fp-1");
    expect(grouped?.occurrenceCount).toBe(2);
    expect(grouped?.severity).toBe("critical");
    expect(grouped?.title).toBe("Newer title");
    const states = rowsOf("signalEvents").map((row) => row.state);
    expect(states.sort()).toEqual(["created", "created", "grouped"]);
  });

  test("ignored stays ignored; resolved and stale start a new signal", async () => {
    const { id } = await addSource("webhook");
    await ingest(id, [event()]);
    const [first] = signalRows();
    await db.patch("signals", first?._id as string, { status: "ignored" });
    await ingest(id, [event()]);
    expect(signalRows()).toHaveLength(1);
    expect(signalRows()[0]?.status).toBe("ignored");
    expect(signalRows()[0]?.occurrenceCount).toBe(2);

    await db.patch("signals", first?._id as string, { status: "resolved" });
    await ingest(id, [event()]);
    expect(signalRows()).toHaveLength(2);

    const latest = signalRows().find((row) => row._id !== first?._id);
    await db.patch("signals", latest?._id as string, {
      lastSeenAt: Date.now() - 25 * 60 * 60 * 1000,
    });
    await ingest(id, [event()]);
    expect(signalRows()).toHaveLength(3);
  });

  test("events of one delivery with the same fingerprint group in order", async () => {
    const { id } = await addSource("webhook");
    await ingest(id, [event(), event(), event()]);
    expect(signalRows()).toHaveLength(1);
    expect(signalRows()[0]?.occurrenceCount).toBe(3);
  });

  test("groupAction transitions", () => {
    const { groupAction } = signalIngest;
    const now = 100 * 60 * 60 * 1000;
    expect(groupAction(null, now)).toBe("new");
    expect(groupAction({ status: "open", lastSeenAt: now - 1000 }, now)).toBe(
      "increment"
    );
    expect(
      groupAction({ status: "acknowledged", lastSeenAt: now - 1000 }, now)
    ).toBe("increment");
    expect(
      groupAction(
        { status: "open", lastSeenAt: now - 25 * 60 * 60 * 1000 },
        now
      )
    ).toBe("new");
    expect(groupAction({ status: "resolved", lastSeenAt: now }, now)).toBe(
      "new"
    );
    expect(groupAction({ status: "ignored", lastSeenAt: 0 }, now)).toBe(
      "increment"
    );
  });
});

describe("matcher", () => {
  const subject = {
    event: {
      ...event({
        environment: "production",
        repo: "acme/web",
        subject: "checkout-service",
        attributes: { branch: "main", count: 12, flaky: false },
      }),
      severity: "high" as const,
    },
    occurrences: 3,
  };
  const holds = (clause: Record<string, unknown>) =>
    matchesClause(clause as never, subject as never);

  test("ops", () => {
    expect(holds({ field: "kind", op: "eq", value: "ERROR" })).toBe(true);
    expect(holds({ field: "kind", op: "neq", value: "error" })).toBe(false);
    expect(
      holds({
        field: "environment",
        op: "in",
        value: ["staging", "production"],
      })
    ).toBe(true);
    expect(holds({ field: "title", op: "contains", value: "typeerror" })).toBe(
      true
    );
    expect(holds({ field: "occurrences", op: "gte", value: 3 })).toBe(true);
    expect(holds({ field: "occurrences", op: "gte", value: 4 })).toBe(false);
    expect(holds({ field: "occurrences", op: "lte", value: 3 })).toBe(true);
    expect(holds({ field: "repo", op: "exists" })).toBe(true);
    expect(holds({ field: "summary" as never, op: "exists" })).toBe(false);
    expect(
      holds({ field: "attr", key: "branch", op: "eq", value: "main" })
    ).toBe(true);
    expect(holds({ field: "attr", key: "count", op: "gte", value: "10" })).toBe(
      true
    );
    expect(holds({ field: "attr", key: "flaky", op: "eq", value: false })).toBe(
      true
    );
    expect(
      holds({ field: "attr", key: "missing", op: "neq", value: "x" })
    ).toBe(true);
    expect(holds({ field: "attr", key: "missing", op: "eq", value: "x" })).toBe(
      false
    );
  });

  test("severity compares by rank", () => {
    expect(holds({ field: "severity", op: "gte", value: "medium" })).toBe(true);
    expect(holds({ field: "severity", op: "gte", value: "critical" })).toBe(
      false
    );
    expect(holds({ field: "severity", op: "lte", value: "high" })).toBe(true);
  });

  test("checkMatch validates clauses", async () => {
    expect(
      await errorText(
        Promise.resolve().then(() =>
          checkMatch({
            all: Array.from({ length: 9 }, () => ({
              field: "kind" as const,
              op: "exists" as const,
            })),
          })
        )
      )
    ).toBe("limit");
    expect(
      await errorText(
        Promise.resolve().then(() =>
          checkMatch({ all: [{ field: "attr", op: "exists" }] })
        )
      )
    ).toBe("invalid");
    expect(
      await errorText(
        Promise.resolve().then(() =>
          checkMatch({ all: [{ field: "kind", op: "in", value: "x" }] })
        )
      )
    ).toBe("invalid");
    expect(
      checkMatch({
        all: [{ field: "kind", key: "ignored", op: "eq", value: 1 }],
      })
    ).toEqual({ all: [{ field: "kind", key: undefined, op: "eq", value: 1 }] });
  });

  test("first match by position wins; rules without match are candidates", () => {
    const rule = (
      id: string,
      position: number,
      fields: Record<string, unknown>
    ) => ({
      _id: id,
      position,
      orchestratorId: "lead",
      enabled: true,
      source: "any",
      condition: id,
      action: "notify",
      ...fields,
    });
    const rules = [
      rule("r3", 3, { match: { all: [] }, action: "open-thread" }),
      rule("r1", 1, {
        match: { all: [{ field: "severity", op: "eq", value: "low" }] },
      }),
      rule("r2", 2, {
        match: { all: [{ field: "kind", op: "eq", value: "error" }] },
        action: "ignore",
      }),
      rule("r0", 0, {}),
      rule("off", -1, { match: { all: [] }, enabled: false }),
      rule("other", -2, { match: { all: [] }, source: "sentry" }),
    ];
    const decision = decideWithRules(
      rules as never,
      "webhook",
      subject as never,
      7
    );
    expect(decision).toMatchObject({
      kind: "matched",
      ruleId: "r2",
      action: "ignore",
      decidedAt: 7,
    });
    const none = decideWithRules(
      rules.filter((item) => item._id !== "r2" && item._id !== "r3") as never,
      "webhook",
      subject as never,
      7
    );
    expect(none).toEqual({
      kind: "unmatched",
      candidateRuleIds: ["r0"],
      decidedAt: 7,
    } as never);
  });
});

describe("decisions on the seeded team", () => {
  beforeEach(async () => {
    await seedFullTeam(ctx as never, ORG, ADMIN.userId);
  });

  const leadRule = (condition: string) =>
    rowsOf("orchestratorRules").find((row) => row.condition === condition);

  test("staging events are ignored and not dispatched", async () => {
    const { id } = await addSource("webhook");
    await ingest(id, [event({ environment: "Staging" })]);
    const [row] = signalRows();
    expect(row?.status).toBe("ignored");
    expect(row?.dispatch).toBe("none");
    expect(row?.decision.ruleId).toBe(
      leadRule("Environment is staging or preview")?._id
    );
  });

  test("unmatched signals list the lead's candidate rules for the source", async () => {
    const { id } = await addSource("sentry");
    await ingest(id, [event({ environment: "production" })]);
    const [row] = signalRows();
    expect(row?.decision.kind).toBe("unmatched");
    expect(row?.dispatch).toBe("pending");
    expect(row?.status).toBe("open");
    const candidates = row?.decision.candidateRuleIds as string[];
    // Lead sentry rules without match (regression notify); not other orchestrators' rules.
    expect(candidates).toContain(
      leadRule("Regression of an issue resolved in the last 14 days")?._id
    );
    expect(candidates).toHaveLength(1);
  });

  test("CI failing on main twice re-matches the group and assigns the fixer", async () => {
    const { id } = await addSource("github");
    const ci = event({
      kind: "ci.failed",
      fingerprint: "acme/web:ci:main",
      attributes: { branch: "main" },
    });
    await ingest(id, [ci]);
    expect(signalRows()[0]?.decision.kind).toBe("unmatched");
    await ingest(id, [ci]);
    const [row] = signalRows();
    expect(row?.occurrenceCount).toBe(2);
    expect(row?.decision.kind).toBe("matched");
    expect(row?.decision.action).toBe("open-thread");
    const fixer = rowsOf("agentRoles").find((role) => role.slug === "fixer");
    expect(row?.decision.assignRoleId).toBe(fixer?._id);
    expect(row?.decision.ruleSnapshot).toMatchObject({
      condition: "CI fails on main twice in a row",
    });
  });

  test("get resolves decision names", async () => {
    const { id } = await addSource("github");
    const ci = event({
      kind: "ci.failed",
      fingerprint: "f",
      attributes: { branch: "main" },
    });
    await ingest(id, [ci, ci]);
    const detail = await run<{
      decisionNames: Record<string, string>;
      recentEvents: unknown[];
    }>(signals.get, { id: signalRows()[0]?._id });
    expect(detail.decisionNames).toEqual({
      orchestrator: "Handoff",
      assignRole: "Builder",
    });
    expect(detail.recentEvents).toHaveLength(2);
  });
});

describe("access", () => {
  test("members read signals and sources but can't manage sources", async () => {
    const { id } = await addSource("webhook");
    await ingest(id, [event()]);
    viewer = MEMBER;
    const page = await run<{ page: { sourceName: string }[] }>(signals.list, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(page.page).toHaveLength(1);
    expect(page.page[0]?.sourceName).toBe("webhook source");
    expect(page.page[0]).not.toHaveProperty("payloadExcerpt");
    const sources = await run<Record<string, unknown>[]>(signalSources.list);
    expect(sources).toHaveLength(1);
    expect(JSON.stringify(sources)).not.toContain("signingSecretEnc");
    expect(sources[0]?.url).toMatch(WEBHOOK_URL);
    expect(
      await errorText(run(signalSources.setStatus, { id, status: "paused" }))
    ).toContain("permission");
    expect(await errorText(run(signalSources.remove, { id }))).toContain(
      "permission"
    );
    // Triage needs thread:create, which members have.
    await run(signals.setStatus, {
      id: signalRows()[0]?._id,
      status: "acknowledged",
    });
    expect(signalRows()[0]?.status).toBe("acknowledged");
    expect(signalRows()[0]?.statusChangedBy).toBe(MEMBER.userId);
    viewer = GUEST;
    expect(
      await errorText(
        run(signals.setStatus, { id: signalRows()[0]?._id, status: "open" })
      )
    ).toContain("permission");
  });

  test("other workspaces see nothing and can't change anything", async () => {
    const { id } = await addSource("webhook");
    await ingest(id, [event()]);
    const signalId = signalRows()[0]?._id;
    viewer = OUTSIDER;
    const page = await run<{ page: unknown[] }>(signals.list, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(page.page).toHaveLength(0);
    expect(await run(signals.get, { id: signalId })).toBeNull();
    expect(await run<unknown[]>(signalSources.list)).toHaveLength(0);
    expect(
      await errorText(
        run(signals.setStatus, { id: signalId, status: "resolved" })
      )
    ).toBe("not_found");
    expect(
      await errorText(run(signalSources.setStatus, { id, status: "paused" }))
    ).toBe("not_found");
    expect(await errorText(run(signalSources.remove, { id }))).toBe(
      "not_found"
    );
  });

  test("list filters by status, source and severity", async () => {
    const webhook = await addSource("webhook");
    const sentry = await addSource("sentry");
    await ingest(webhook.id, [event({ severity: "low", fingerprint: "a" })]);
    await ingest(sentry.id, [
      event({ severity: "critical", fingerprint: "b" }),
    ]);
    const list = async (args: Record<string, unknown>) =>
      (
        await run<{ page: { source: string }[] }>(signals.list, {
          ...args,
          paginationOpts: { numItems: 10, cursor: null },
        })
      ).page;
    expect(await list({})).toHaveLength(2);
    expect(await list({ source: "sentry" })).toHaveLength(1);
    expect(await list({ severity: "low" })).toHaveLength(1);
    expect(await list({ status: "open", source: "webhook" })).toHaveLength(1);
    expect(await list({ status: "resolved" })).toHaveLength(0);
    const stats = await run<{ open: number; openBySeverity: object }>(
      signals.stats
    );
    expect(stats).toMatchObject({
      open: 2,
      openBySeverity: { low: 1, critical: 1, high: 0, medium: 0, info: 0 },
      sources: { total: 2, active: 2, failing: 0 },
      capped: false,
    });
  });

  test("create returns the secret once and stores it encrypted", async () => {
    const created = await run<{ id: string; secret: string; url: string }>(
      signalSources.create,
      { kind: "webhook", name: "Alerts", config: {} }
    );
    expect(created.secret).toMatch(GENERATED_SECRET);
    expect(created.url).toContain("/signals/in/");
    const [secretRow] = rowsOf("signalSourceSecrets");
    expect(String(secretRow?.signingSecretEnc)).not.toContain(created.secret);
    const [source] = rowsOf("signalSources");
    expect(source?.status).toBe("active");
    expect(source?.secretHint).toBe(created.secret.slice(-4));

    const sentry = await run<{ secret: string | null }>(signalSources.create, {
      kind: "sentry",
      name: "Sentry",
      config: {},
    });
    expect(sentry.secret).toBeNull();
    expect(
      rowsOf("signalSources").find((row) => row.kind === "sentry")?.status
    ).toBe("needs-setup");

    viewer = MEMBER;
    expect(
      await errorText(
        run(signalSources.create, { kind: "webhook", name: "x", config: {} })
      )
    ).toContain("permission");
  });

  test("rotateSecret replaces the secret; old one stops verifying", async () => {
    const created = await run<{ id: string; secret: string; url: string }>(
      signalSources.create,
      { kind: "webhook", name: "Alerts", config: {} }
    );
    const publicId = created.url.split("/").at(-1) as string;
    const rotated = await run<{ secret: string }>(signalSources.rotateSecret, {
      id: created.id,
    });
    expect(rotated.secret).not.toBe(created.secret);
    const body = '{"title":"x"}';
    expect(
      (
        await post(publicId, body, {
          authorization: `Bearer ${created.secret}`,
        })
      ).status
    ).toBe(401);
    expect(
      (
        await post(publicId, body, {
          authorization: `Bearer ${rotated.secret}`,
        })
      ).status
    ).toBe(202);
  });
});

describe("cleanup", () => {
  test("removing a source deletes its secrets, events and signals", async () => {
    const { id } = await addSource("webhook");
    const other = await addSource("webhook");
    await ingest(id, [event(), event({ fingerprint: "fp-2" })]);
    await ingest(other.id, [event()]);
    await run(signalSources.remove, { id });
    await drain();
    expect(rowsOf("signalSources").map((row) => row._id)).toEqual([other.id]);
    expect(rowsOf("signalSourceSecrets")).toHaveLength(1);
    expect(
      rowsOf("signalEvents").every((row) => row.sourceId === other.id)
    ).toBe(true);
    expect(signalRows().every((row) => row.sourceId === other.id)).toBe(true);
  });

  test("workspace deletion removes only that workspace's signals", async () => {
    const mine = await addSource("webhook");
    const theirs = await addSource("webhook", { organizationId: OTHER_ORG });
    await ingest(mine.id, [event()]);
    await ingest(theirs.id, [event()]);
    await signalCleanup.deleteWorkspaceSignals(ctx as never, ORG);
    await drain();
    expect(rowsOf("signalSources").map((row) => row.organizationId)).toEqual([
      OTHER_ORG,
    ]);
    expect(rowsOf("signalEvents")).toHaveLength(1);
    expect(signalRows().map((row) => row.organizationId)).toEqual([OTHER_ORG]);
  });

  test("retention sweep drops old events and old closed signals", async () => {
    const { id } = await addSource("webhook");
    await ingest(id, [
      event({ fingerprint: "open" }),
      event({ fingerprint: "resolved" }),
      event({ fingerprint: "recent" }),
    ]);
    const old = Date.now() - 91 * 24 * 60 * 60 * 1000;
    await Promise.all(
      rowsOf("signalEvents").map((row) =>
        db.patch("signalEvents", row._id, { receivedAt: old })
      )
    );
    await Promise.all(
      signalRows().map((row) =>
        db.patch("signals", row._id, {
          lastSeenAt: row.fingerprint === "recent" ? Date.now() : old,
          status: row.fingerprint === "open" ? "open" : "resolved",
        })
      )
    );
    const result = await run<{ events: number; signals: number }>(
      signalCleanup.sweep
    );
    expect(result).toEqual({ events: 3, signals: 1 });
    expect(rowsOf("signalEvents")).toHaveLength(0);
    expect(
      signalRows()
        .map((row) => row.fingerprint)
        .sort()
    ).toEqual(["open", "recent"]);
  });
});
