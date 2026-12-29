import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// The Handoff MCP endpoint and API tokens (docs/handoff-mcp-design.md, WP4):
// real Fetch Requests through handleMcpRequest (SDK server + stateless
// transport), token auth, tools/list filtering, tools/call through the
// registry, against an in-memory db. Members come from a stubbed Better Auth
// `memberAccess`, so capability checks are real; the rate limiter allows.

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => {
    throw new ConvexError("No active workspace.");
  },
  requirePermission: () => {
    throw new ConvexError("No active workspace.");
  },
}));

process.env.INTEGRATIONS_ENC_KEY = btoa(
  String.fromCharCode(...new Uint8Array(32).fill(7))
);
process.env.CONVEX_SITE_URL = "http://127.0.0.1:3211";
process.env.SITE_URL = "http://localhost:4000";

const internals = await import("../convex/handoffTools/internals");
const apiTokens = await import("../convex/apiTokens");
const workerReports = await import("../convex/workerReports");
const mcpServer = await import("../convex/mcpServer");
const tokenModel = await import("../convex/apiTokenModel");
const auditLog = await import("../convex/auditLog");
const signalSources = await import("../convex/signalSources");
const { seedFullTeam } = await import("./fixtures/full-team");
const { permissionsFromCapabilities, CAPABILITY_IDS } = await import(
  "../convex/permissions"
);

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  "handoffTools/internals": internals,
  auditLog,
  signalSources,
  apiTokens,
  workerReports,
};

const ORG = "org_1";
const ADMIN = "user_admin";
const MEMBER = "user_member";

const ROLE_PERMISSIONS: Record<string, string> = {
  admin: JSON.stringify(permissionsFromCapabilities(CAPABILITY_IDS)),
  member: JSON.stringify(
    permissionsFromCapabilities(["thread:create", "thread:handoff"])
  ),
};
const MEMBERS: Record<string, { name: string; role: string }> = {
  [ADMIN]: { name: "Ada", role: "admin" },
  [MEMBER]: { name: "Max", role: "member" },
};

let db: FakeDb;
let inner: Record<string, unknown>;
let scheduled: string[];

const handlerOf = (name: string): Handler => {
  const cut = name.lastIndexOf(":");
  const registered = MODULES[name.slice(0, cut)]?.[name.slice(cut + 1)] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No handler for ${name}`);
  }
  return registered._handler;
};

/** Better Auth component and rate limiter stubs, by argument shape. */
const componentCall = (args: Record<string, unknown>): unknown => {
  if ("config" in args) {
    return { ok: true, retryAfter: 0 };
  }
  if (typeof args.userId === "string") {
    const member = MEMBERS[args.userId];
    if (!member || args.organizationId !== ORG) {
      return null;
    }
    return {
      memberId: `m_${args.userId}`,
      role: member.role,
      organization: { id: ORG, name: "Acme", slug: "acme", logo: null },
      dynamicRoles: [
        { role: member.role, permission: ROLE_PERMISSIONS[member.role] },
      ],
    };
  }
  return Object.entries(MEMBERS).map(([userId, member], index) => ({
    memberId: `m_${userId}`,
    userId,
    role: member.role,
    createdAt: index,
    name: member.name,
    email: `${userId}@acme.test`,
    image: null,
  }));
};

const route = (ref: unknown, args: Record<string, unknown>) => {
  let name: string | null = null;
  try {
    name = getFunctionName(ref as never);
  } catch {
    name = null;
  }
  if (name && Object.keys(MODULES).some((key) => name?.startsWith(`${key}:`))) {
    return handlerOf(name)(inner, args);
  }
  return Promise.resolve(componentCall(args));
};

const actionCtx = () => ({
  runQuery: route,
  runMutation: route,
  scheduler: inner.scheduler,
});

/** Snapshots (the fake db patches its row objects in place). */
const rows = (table: string) => structuredClone(db.rows(table));

beforeEach(async () => {
  db = new FakeDb();
  scheduled = [];
  inner = {
    db,
    runQuery: route,
    runMutation: route,
    scheduler: {
      runAfter: (_delay: number, ref: unknown) => {
        scheduled.push(getFunctionName(ref as never));
        return Promise.resolve("scheduled");
      },
    },
  };
  await seedFullTeam(inner as never, ORG, ADMIN);
});

const USER_TOKEN = /^hnd_[0-9A-Za-z]{32}$/u;
const SESSION_TOKEN = /^hnds_[0-9A-Za-z]{32}$/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;
const URL_MCP = "http://127.0.0.1:3211/mcp";
const ACCEPT = "application/json, text/event-stream";

const mintToken = async (
  userId: string,
  access: "read" | "write",
  token = tokenModel.generateToken("user")
) => {
  const id = await handlerOf("apiTokens:insertTokenFor")(inner, {
    organizationId: ORG,
    userId,
    name: "test",
    access,
    expiresInDays: 30,
    hash: await tokenModel.hashToken(token),
    prefix: tokenModel.displayPrefix(token),
  });
  return { id: id as string, token };
};

let rpcId = 0;
const post = async (
  token: string | null,
  method: string,
  params?: unknown,
  headers: Record<string, string> = {}
) => {
  rpcId += 1;
  const response = await mcpServer.handleMcpRequest(
    actionCtx() as never,
    new Request(URL_MCP, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: ACCEPT,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId,
        method,
        ...(params === undefined ? {} : { params }),
      }),
    })
  );
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    body: (text ? JSON.parse(text) : null) as {
      error?: { code: number; message: string };
      result?: Record<string, unknown>;
    } | null,
  };
};

const listNames = async (token: string) => {
  const { body } = await post(token, "tools/list");
  const tools = (body?.result?.tools ?? []) as { name: string }[];
  return tools.map((tool) => tool.name);
};

const callTool = async (token: string, name: string, args: unknown) => {
  const { body } = await post(token, "tools/call", { name, arguments: args });
  return body;
};

const ROLE_INPUT = {
  name: "Docs Writer",
  purpose: "Writes docs",
  firstJob: "Write the docs",
  harness: "claude-code",
  model: "claude-sonnet-5-5",
};

describe("api tokens", () => {
  test("tokens have a fixed shape, are stored hashed and show a short prefix", async () => {
    const token = tokenModel.generateToken("user");
    expect(token).toMatch(USER_TOKEN);
    expect(tokenModel.generateToken("session")).toMatch(SESSION_TOKEN);
    expect(tokenModel.generateToken("user")).not.toBe(token);
    const hash = await tokenModel.hashToken(token);
    expect(hash).toMatch(SHA256_HEX);
    expect(await tokenModel.hashToken(token)).toBe(hash);
    expect(tokenModel.displayPrefix(token)).toBe(token.slice(0, 8));
    await mintToken(ADMIN, "write", token);
    const [row] = rows("apiTokens");
    expect(row).toMatchObject({
      hash,
      kind: "user",
      scopes: ["read", "write"],
    });
    expect(JSON.stringify(rows("apiTokens"))).not.toContain(token);
  });

  test("write scope maps to capability scopes; read stays read", () => {
    expect(tokenModel.actorScopes(["read"])).toEqual(["read"]);
    expect(tokenModel.actorScopes(["read", "write"])).toContain("agent:manage");
  });

  test("revoked and expired tokens get 401", async () => {
    const revoked = await mintToken(ADMIN, "read");
    await handlerOf("apiTokens:revokeById")(inner, { id: revoked.id });
    expect((await post(revoked.token, "tools/list")).status).toBe(401);
    const expired = await mintToken(ADMIN, "read");
    await db.patch("apiTokens", expired.id, { expiresAt: Date.now() - 1 });
    expect((await post(expired.token, "tools/list")).status).toBe(401);
    const live = await mintToken(ADMIN, "read");
    expect((await post(live.token, "tools/list")).status).toBe(200);
    expect(
      rows("apiTokens").find((row) => row._id === live.id)?.lastUsedAt
    ).toBeNumber();
  });
});

describe("/mcp endpoint", () => {
  test("initialize answers with the server info, statelessly", async () => {
    const { token } = await mintToken(MEMBER, "read");
    const { status, headers, body } = await post(token, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(status).toBe(200);
    expect(headers.get("mcp-session-id")).toBeNull();
    expect(body?.result).toMatchObject({
      serverInfo: { name: "handoff" },
      capabilities: { tools: {} },
    });
  });

  test("auth failures: 401 with WWW-Authenticate, 405 for GET/DELETE, 403 for foreign origins", async () => {
    const missing = await post(null, "tools/list");
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toContain("Bearer");
    const unknown = await post(`hnd_${"x".repeat(32)}`, "tools/list");
    expect(unknown.status).toBe(401);
    const get = await mcpServer.handleMcpRequest(
      actionCtx() as never,
      new Request(URL_MCP, { method: "GET" })
    );
    expect(get.status).toBe(405);
    expect(mcpServer.methodNotAllowed().headers.get("allow")).toBe("POST");
    const { token } = await mintToken(ADMIN, "read");
    const foreign = await post(token, "tools/list", undefined, {
      Origin: "https://evil.example",
    });
    expect(foreign.status).toBe(403);
    const ours = await post(token, "tools/list", undefined, {
      Origin: "http://localhost:4000",
    });
    expect(ours.status).toBe(200);
  });

  test("tools/list: read tokens see reads; write tokens add the writes the member may do, never always-ask", async () => {
    const adminRead = await listNames((await mintToken(ADMIN, "read")).token);
    expect(adminRead).toContain("roles_list");
    expect(adminRead).not.toContain("roles_create");
    const adminWrite = await listNames((await mintToken(ADMIN, "write")).token);
    expect(adminWrite).toContain("roles_create");
    expect(adminWrite).toContain("repos_set_role_access");
    expect(adminWrite).not.toContain("roles_archive");
    expect(adminWrite).not.toContain("report_result");
    const memberWrite = await listNames(
      (await mintToken(MEMBER, "write")).token
    );
    expect(memberWrite).toContain("threads_create");
    expect(memberWrite).not.toContain("roles_create");
    const { body } = await post(
      (await mintToken(ADMIN, "write")).token,
      "tools/list"
    );
    const create = (
      (body?.result?.tools ?? []) as {
        annotations: Record<string, unknown>;
        inputSchema: Record<string, unknown>;
        name: string;
      }[]
    ).find((tool) => tool.name === "roles_create");
    expect(create?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(create?.inputSchema.type).toBe("object");
    expect(create?.inputSchema.$schema).toBeUndefined();
  });

  test("tools/call: a read runs, a write applies and is audited with the token", async () => {
    const { id, token } = await mintToken(ADMIN, "write");
    const read = await callTool(token, "roles_list", {});
    expect(read?.result?.isError).toBeUndefined();
    const content = read?.result?.content as { text: string }[];
    expect(content[0]?.text).toContain("fixer");
    const write = await callTool(token, "roles_create", ROLE_INPUT);
    expect(write?.result?.isError).toBeUndefined();
    expect(rows("agentRoles").some((row) => row.name === "Docs Writer")).toBe(
      true
    );
    expect(rows("auditLog").at(-1)).toMatchObject({
      tool: "roles_create",
      outcome: "ok",
      actor: { kind: "user", userId: ADMIN, tokenId: id },
    });
  });

  test("tools/call: scope-denied writes are refused and audited; always-ask tools need the UI", async () => {
    const reader = await mintToken(ADMIN, "read");
    const denied = await callTool(reader.token, "roles_create", ROLE_INPUT);
    expect(denied?.result?.isError).toBe(true);
    expect(rows("agentRoles").some((row) => row.name === "Docs Writer")).toBe(
      false
    );
    expect(rows("auditLog").at(-1)).toMatchObject({
      tool: "roles_create",
      outcome: "denied",
      actor: { tokenId: reader.id },
    });
    const writer = await mintToken(ADMIN, "write");
    const archive = await callTool(writer.token, "roles_archive", {
      role: "fixer",
    });
    expect(archive?.result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: mcpServer.ALWAYS_ASK_MESSAGE }],
    });
    expect(rows("auditLog").at(-1)).toMatchObject({
      tool: "roles_archive",
      outcome: "denied",
    });
    const unknown = await callTool(writer.token, "nope_tool", {});
    expect(unknown?.error?.code).toBe(-32_602);
  });

  test("a session token sees only worker and thread memory tools", async () => {
    const lead = rows("orchestrators").find((row) => row.isLead);
    const threadId = await db.insert("threads", {
      organizationId: ORG,
      number: 3,
      title: "Fix login",
      status: "progress",
      attention: "none",
      source: { kind: "manual", label: "Manual" },
      leadOrchestratorId: lead?._id,
      costUsd: 0,
      orchestrator: { running: false, pendingWakes: 0 },
      humanUserIds: [],
      createdAt: 1,
      updatedAt: 1,
    });
    const sessionId = await db.insert("sessions", {
      organizationId: ORG,
      threadId,
      agentKey: "fixer",
      roleId: "agentRoles:x",
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      task: "Fix it",
      state: "running",
      driver: { kind: "agent" },
      costUsd: 0,
      startedAt: 1,
      updatedAt: 1,
    });
    const token = tokenModel.generateToken("session");
    await handlerOf("apiTokens:storeSessionToken")(inner, {
      sessionId,
      hash: await tokenModel.hashToken(token),
      prefix: tokenModel.displayPrefix(token),
    });
    expect(await listNames(token)).toEqual([
      "report_result",
      "post_progress",
      "ask_orchestrator",
      "request_approval",
      "get_pr_feedback",
      "get_ci_failures",
      "submit_review",
      "notify_user",
      "read_agent_file",
      "write_agent_file",
      "edit_agent_file",
      "delete_agent_file",
      "find_skills",
      "install_skill",
      "remember",
      "forget",
      "create_artifact",
      "update_artifact",
      "read_artifact",
      "query_artifact_rows",
      "create_app",
      "list_app_templates",
      "update_app",
      "write_app_records",
      "show_ui",
      "list_databases",
      "read_database_schema",
      "query_database",
      "threads_search",
      "threads_read",
    ]);
    const admin = await callTool(token, "roles_list", {});
    expect(admin?.error?.code).toBe(-32_602);
    // Thread memory: a worker reads threads but can't list or change them.
    const read = await callTool(token, "threads_read", { thread: "HND-3" });
    expect(read?.result?.isError).toBeUndefined();
    expect(read?.result?.content?.[0]?.text).toContain('"key":"HND-3"');
    const searched = await callTool(token, "threads_search", {
      query: "login",
    });
    expect(searched?.result?.isError).toBeUndefined();
    // Its own thread is left out of its search.
    expect(searched?.result?.content?.[0]?.text).not.toContain("HND-3");
    expect((await callTool(token, "threads_list", {}))?.error?.code).toBe(
      -32_602
    );
    const tooLong = await callTool(token, "report_result", {
      status: "done",
      summary: "A long sentence. ".repeat(20),
    });
    expect(JSON.stringify(tooLong)).toContain("at most 200 characters");
    expect(rows("workerReports")).toHaveLength(0);
    const unstated = await callTool(token, "report_result", {
      status: "done",
      summary: "Fixed the login redirect.",
    });
    expect(JSON.stringify(unstated)).toContain("forPerson");
    expect(rows("workerReports")).toHaveLength(0);
    const reported = await callTool(token, "report_result", {
      status: "done",
      summary: "Fixed the login redirect.",
      forPerson: "The login page works again.",
      kind: "done",
      ready: true,
    });
    expect(reported?.result?.isError).toBeUndefined();
    expect(rows("workerReports")).toMatchObject([
      {
        sessionId,
        status: "done",
        summary: "Fixed the login redirect.",
        says: { forPerson: "The login page works again.", ready: true },
      },
    ]);
    // A member token never reaches worker tools.
    const member = await mintToken(ADMIN, "write");
    expect(
      (await callTool(member.token, "report_result", {}))?.error?.code
    ).toBe(-32_602);
  });
});
