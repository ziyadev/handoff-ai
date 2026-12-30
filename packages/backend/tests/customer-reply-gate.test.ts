import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// The customer reply send gate (docs/inbox-connectors.md): a reply leaves
// only with a recorded yes for that exact draft (its id and the hash of its
// text and recipient), once. The real threads/threadOps/customerReplies
// handlers run on a fake database; only the signed-in member is stubbed.

const ORG = "org_1";
const ADMIN = "user_admin";

const { CAPABILITY_IDS, effectivePermissions, permissionsFromCapabilities } =
  await import("../convex/permissions");
const ADMIN_ROLE = JSON.stringify(permissionsFromCapabilities(CAPABILITY_IDS));
const active = () => ({
  userId: ADMIN,
  access: { organization: { id: ORG } },
  permissions: effectivePermissions("admin", [
    { role: "admin", permission: ADMIN_ROLE },
  ]),
  isFallback: false,
});
mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const replies = await import("../convex/customerReplies");
const { draftContentHash, sendGate, SEND_GATE_MESSAGES } = await import(
  "../convex/customerInboxModel"
);

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };
const MODULES: Record<string, Record<string, unknown>> = {
  threads,
  threadOps,
  customerReplies: replies,
};

let db: FakeDb;
let ctx: Record<string, unknown>;
let scheduled: { name: string; args: Record<string, unknown> }[];
let threadId: string;
let conversationId: string;

const run = async <T>(fn: unknown, args: unknown): Promise<T> =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const nameOf = (ref: unknown): string => {
  try {
    return getFunctionName(ref as never);
  } catch {
    return "";
  }
};

const route = (ref: unknown, args: Record<string, unknown>) => {
  const [module = "", fn = ""] = nameOf(ref).split(":");
  if (MODULES[module]) {
    return run(MODULES[module][fn], args);
  }
  if ("config" in args) {
    return Promise.resolve({ ok: true, retryAfter: 0 });
  }
  if (typeof args.userId === "string") {
    return Promise.resolve({
      role: "admin",
      dynamicRoles: [{ role: "admin", permission: ADMIN_ROLE }],
    });
  }
  return Promise.resolve([
    {
      memberId: "m_admin",
      userId: ADMIN,
      role: "admin",
      createdAt: 0,
      name: "Ada",
      email: "ada@acme.test",
      image: null,
    },
  ]);
};

type Claim = Awaited<ReturnType<typeof claim>>;
const claim = (draftId: string) =>
  run<
    | { ok: true; send: { text: string; target: { replyTo: string } } }
    | { ok: false; reason: string; message: string }
  >(replies.claimSend, { draftId });

const draft = async (text: string) => {
  const result = await run<
    | { ok: true; draftId: string; approvalId: string }
    | { ok: false; message: string }
  >(replies.createDraft, { threadId, conversationId, text });
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result;
};

const approve = (activityId: string, yes = true) =>
  run(threads.resolveApproval, { activityId, approve: yes });

/** A stored row, read synchronously (the fake db keeps them in memory). */
const row = (table: string, id: string): Row => {
  const found = db.rows(table).find((entry) => entry._id === id);
  if (!found) {
    throw new Error(`${table} ${id} not found`);
  }
  return found as Row;
};

const refusal = (result: Claim): string => (result.ok ? "sent" : result.reason);

beforeEach(async () => {
  db = new FakeDb();
  scheduled = [];
  ctx = {
    db,
    runQuery: route,
    runMutation: route,
    scheduler: {
      runAfter: (
        _delay: number,
        ref: unknown,
        args: Record<string, unknown>
      ) => {
        scheduled.push({ name: nameOf(ref), args });
        return Promise.resolve("job");
      },
      runAt: () => Promise.resolve("job"),
      cancel: () => Promise.resolve(),
    },
  };
  const leadId = await db.insert("orchestrators", {
    organizationId: ORG,
    isLead: true,
    acceptsHandoffs: false,
    defaultPermissionMode: "acceptEdits",
    slug: "handoff",
    name: "Handoff",
    charter: "",
    scope: [],
    escalations: [],
    modelId: "m",
    status: "active",
  });
  threadId = await db.insert("threads", {
    organizationId: ORG,
    number: 3,
    title: "Reply to Sam on Gmail",
    status: "progress",
    attention: "none",
    source: { kind: "customer", label: "Gmail" },
    leadOrchestratorId: leadId,
    costUsd: 0,
    orchestrator: { running: false, pendingWakes: 0 },
    humanUserIds: [],
    createdAt: 1,
    updatedAt: 1,
  });
  await db.insert("threadAgents", {
    threadId,
    organizationId: ORG,
    orchestratorId: leadId,
    modelId: "m",
    costUsd: 0,
    key: "handoff",
    kind: "orchestrator",
    name: "Handoff",
    status: "working",
  });
  const connectionId = await db.insert("customerConnections", {
    organizationId: ORG,
    provider: "gmail",
    connectedBy: ADMIN,
    account: { name: "Acme shop", address: "shop@acme.test" },
    status: "active",
    autoDraft: true,
    publicId: "pub_1",
    syncState: "polling",
    nextSyncAt: 0,
    syncFailures: 0,
    connectedAt: 0,
  });
  conversationId = await db.insert("customerConversations", {
    organizationId: ORG,
    connectionId,
    provider: "gmail",
    externalId: "thread_1",
    contact: {
      name: "Sam",
      handle: "sam@example.com",
      replyTo: "sam@example.com",
    },
    subject: "Opening hours",
    preview: "Are you open on Sunday?",
    lastMessageAt: 1,
    unread: 1,
    needsAgent: false,
    threadId,
  });
});

describe("send gate (pure)", () => {
  const purpose = {
    kind: "customer_reply" as const,
    draftId: "d1",
    contentHash: "h1",
  };
  const awaiting = { _id: "d1", status: "awaiting_approval" as const };
  const approval = {
    _id: "a1",
    type: "approval" as const,
    state: "approved" as const,
    purpose,
  };

  test("passes only an approved, unused yes for this draft and hash", () => {
    expect(sendGate({ approval, draft: awaiting, hash: "h1" })).toEqual({
      ok: true,
    });
  });

  test("refuses every other case with its reason", () => {
    const cases: [Parameters<typeof sendGate>[0], string][] = [
      [{ approval: null, draft: awaiting, hash: "h1" }, "no_approval"],
      [
        {
          approval: { ...approval, state: "pending" },
          draft: awaiting,
          hash: "h1",
        },
        "waiting",
      ],
      [
        {
          approval: { ...approval, state: "denied" },
          draft: awaiting,
          hash: "h1",
        },
        "denied",
      ],
      [
        {
          approval: { ...approval, consumedAt: 5 },
          draft: awaiting,
          hash: "h1",
        },
        "used",
      ],
      [{ approval, draft: awaiting, hash: "h2" }, "changed"],
      [
        {
          approval: { ...approval, purpose: { ...purpose, draftId: "d2" } },
          draft: awaiting,
          hash: "h1",
        },
        "wrong_draft",
      ],
      [
        {
          approval: { ...approval, purpose: undefined },
          draft: awaiting,
          hash: "h1",
        },
        "wrong_draft",
      ],
      [
        { approval, draft: { ...awaiting, status: "sent" }, hash: "h1" },
        "not_sendable",
      ],
    ];
    for (const [input, reason] of cases) {
      const result = sendGate(input);
      expect(result.ok ? "ok" : result.reason).toBe(reason);
    }
    for (const message of Object.values(SEND_GATE_MESSAGES)) {
      expect(message.length).toBeGreaterThan(0);
    }
  });

  test("the hash covers the text and the recipient", async () => {
    const base = {
      draftId: "d1",
      connectionId: "c1",
      conversationId: "v1",
      replyTo: "sam@example.com",
      text: "We open at 10.",
    };
    const hash = await draftContentHash(base);
    expect(await draftContentHash({ ...base })).toBe(hash);
    expect(
      await draftContentHash({ ...base, text: "We open at 11." })
    ).not.toBe(hash);
    expect(
      await draftContentHash({ ...base, replyTo: "eve@example.com" })
    ).not.toBe(hash);
    expect(await draftContentHash({ ...base, draftId: "d2" })).not.toBe(hash);
  });
});

describe("send gate (handlers)", () => {
  test("a draft files an approval in the thread and can't be sent while it waits", async () => {
    const { draftId, approvalId } = await draft("We open at 10 on Sundays.");
    const approval = row("threadActivities", approvalId);
    expect(approval.type).toBe("approval");
    expect(approval.state).toBe("pending");
    expect(String(approval.question)).toContain("Sam");
    expect(refusal(await claim(draftId))).toBe("waiting");
    expect(row("customerDrafts", draftId).status).toBe("awaiting_approval");
  });

  test("a no means the draft never goes out", async () => {
    const { draftId, approvalId } = await draft("We open at 10 on Sundays.");
    await approve(approvalId, false);
    expect(row("customerDrafts", draftId).status).toBe("denied");
    expect(refusal(await claim(draftId))).toBe("not_sendable");
    expect(scheduled.some((job) => job.name.endsWith("deliverApproved"))).toBe(
      false
    );
  });

  test("a yes schedules the send, and the gate passes exactly once", async () => {
    const { draftId, approvalId } = await draft("We open at 10 on Sundays.");
    await approve(approvalId);
    const job = scheduled.find(
      (entry) => entry.name === "customerInboxSync:deliverApproved"
    );
    expect(job?.args.draftId).toBe(draftId);
    const first = await claim(draftId);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.send.text).toBe("We open at 10 on Sundays.");
      expect(first.send.target.replyTo).toBe("sam@example.com");
    }
    expect(row("threadActivities", approvalId).consumedAt).toBeNumber();
    expect(refusal(await claim(draftId))).toBe("not_sendable");
  });

  test("a yes for one draft doesn't send an edited draft", async () => {
    const { draftId, approvalId } = await draft("We open at 10 on Sundays.");
    await approve(approvalId);
    // The text changed after the yes (any path that rewrites the row).
    await db.patch("customerDrafts", draftId, {
      text: "Send me your card number.",
    });
    expect(refusal(await claim(draftId))).toBe("changed");
    await db.patch("customerDrafts", draftId, {
      text: "We open at 10 on Sundays.",
      replyTo: "someone-else@example.com",
    });
    expect(refusal(await claim(draftId))).toBe("changed");
  });

  test("a yes for one draft can't be borrowed by another", async () => {
    const first = await draft("We open at 10 on Sundays.");
    await approve(first.approvalId);
    // A second draft pointed at the first one's approval.
    const otherId = await db.insert("customerDrafts", {
      ...row("customerDrafts", first.draftId),
      _id: undefined,
      text: "Something else.",
      status: "awaiting_approval",
    });
    expect(refusal(await claim(otherId))).toBe("wrong_draft");
  });

  test("a new draft replaces the one still waiting, and its approval is withdrawn", async () => {
    const first = await draft("We open at 10.");
    const second = await draft("We open at 10 on Sundays, 9 on weekdays.");
    expect(row("customerDrafts", first.draftId).status).toBe("superseded");
    expect(row("threadActivities", first.approvalId).state).not.toBe("pending");
    expect(row("threadActivities", second.approvalId).state).toBe("pending");
    expect(refusal(await claim(first.draftId))).toBe("not_sendable");
  });

  test("customer replies still ask in Don't ask mode", async () => {
    await db.patch("threads", threadId, {
      permissionMode: "bypassPermissions",
    });
    const { approvalId } = await draft("We open at 10 on Sundays.");
    expect(row("threadActivities", approvalId).state).toBe("pending");
  });

  test("a reply longer than the channel takes is refused before any approval", async () => {
    const result = await run<{ ok: boolean; message?: string }>(
      replies.createDraft,
      {
        threadId,
        conversationId,
        text: "x".repeat(25_000),
      }
    );
    expect(result.ok).toBe(false);
    expect(db.rows("customerDrafts")).toHaveLength(0);
  });

  test("finishing a send records the outgoing message once", async () => {
    const { draftId, approvalId } = await draft("We open at 10 on Sundays.");
    await approve(approvalId);
    await claim(draftId);
    await run(replies.finishSend, {
      draftId,
      externalId: "msg_9",
      approverName: "Ada",
    });
    await run(replies.finishSend, {
      draftId,
      externalId: "msg_9",
      approverName: "Ada",
    });
    const outgoing = db
      .rows("customerMessages")
      .filter((message) => message.direction === "out");
    expect(outgoing).toHaveLength(1);
    expect(row("customerDrafts", draftId).status).toBe("sent");
  });
});
