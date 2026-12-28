import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// First-run onboarding (onboarding.ts): needed until the person finishes it
// (or the workspace already has threads), and finishing saves the name on
// the account, the email on the row and the favourite agent on every role.

const ORG = "org_1";
const OWNER = "user_owner";
const MEMBER = "user_member";

interface Viewer {
  permissions: Record<string, string[]>;
  userId: string;
}

const OWNER_VIEWER: Viewer = {
  userId: OWNER,
  permissions: {
    agent: ["manage"],
    thread: ["create"],
    workspace: ["update"],
  },
};
const MEMBER_VIEWER: Viewer = {
  userId: MEMBER,
  permissions: { thread: ["create"] },
};

let viewer: Viewer | null = OWNER_VIEWER;
/** The active workspace, as workspaces.resolveActive reads it. */
let workspace = { id: ORG, name: "Friend's workspace", personal: true };
/** The account's name before onboarding (the computer's user name). */
let accountName = "Friend";

mock.module("../convex/workspaces", () => ({
  resolveActive: () =>
    Promise.resolve(
      viewer
        ? {
            userId: viewer.userId,
            access: { organization: workspace },
            permissions: viewer.permissions,
            isFallback: false,
          }
        : null
    ),
  // Pulled in by teamTemplates.ts (teamAccess); onboarding never calls them.
  requireActive: () => {
    throw new ConvexError("not used here");
  },
  requirePermission: () => {
    throw new ConvexError("not used here");
  },
}));

const onboarding = await import("../convex/onboarding");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let accountUpdates: {
  input: { model: string; update: { name?: string } };
}[];
const env = { ...process.env };

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(
    {
      db,
      runQuery: () => Promise.resolve({ name: accountName }),
      runMutation: (_ref: unknown, input: unknown) => {
        accountUpdates.push(input as (typeof accountUpdates)[number]);
        return Promise.resolve(null);
      },
    },
    args
  )) as T;

const rows = (table: string) => db.rows(table) as Row[];

const errorText = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    return error instanceof ConvexError
      ? String(error.data)
      : (error as Error).message;
  }
  throw new Error("expected an error");
};

const insertRole = (harnessId: string, modelId: string, name: string) =>
  db.insert("agentRoles", {
    organizationId: ORG,
    name,
    slug: name.toLowerCase(),
    harnessId,
    modelId,
    revision: 1,
    archivedAt: undefined,
  });

beforeEach(() => {
  db = new FakeDb();
  accountUpdates = [];
  viewer = OWNER_VIEWER;
  workspace = { id: ORG, name: "Friend's workspace", personal: true };
  accountName = "Friend";
  process.env.HANDOFF_DESKTOP = "1";
  process.env.LLM_GATEWAY_URL = "http://127.0.0.1:14337/llm/v1";
});

afterEach(() => {
  process.env.HANDOFF_DESKTOP = env.HANDOFF_DESKTOP;
  process.env.LLM_GATEWAY_URL = env.LLM_GATEWAY_URL ?? "";
});

test("a fresh install needs onboarding; signed out never does", async () => {
  expect(await run(onboarding.status)).toEqual({ needed: true });
  viewer = null;
  expect(await run(onboarding.status)).toEqual({ needed: false });
});

test("a workspace that already has threads counts as onboarded", async () => {
  await db.insert("threads", {
    organizationId: ORG,
    updatedAt: 1,
    createdBy: OWNER,
  });
  expect(await run(onboarding.status)).toEqual({ needed: false });
});

test("complete saves the name, the email and marks it done", async () => {
  await run(onboarding.complete, {
    name: "  Dana   Lee ",
    email: " dana@example.com ",
  });
  const userUpdates = accountUpdates.filter(
    (update) => update.input.model === "user"
  );
  expect(userUpdates).toHaveLength(1);
  expect(userUpdates[0]?.input.update.name).toBe("Dana Lee");
  const [row] = rows("userOnboarding");
  expect(row?.userId).toBe(OWNER);
  expect(row?.email).toBe("dana@example.com");
  expect(await run(onboarding.status)).toEqual({ needed: false });
  expect(await run(onboarding.saved)).toEqual({ email: "dana@example.com" });

  // Again (from Settings, say): the same row, no duplicate.
  await run(onboarding.complete, { name: "Dana" });
  expect(rows("userOnboarding")).toHaveLength(1);
  expect(rows("userOnboarding")[0]?.email).toBeUndefined();
});

const workspaceRenames = () =>
  accountUpdates
    .filter((update) => update.input.model === "organization")
    .map((update) => update.input.update.name);

test("the personal workspace follows the name the person gives", async () => {
  await run(onboarding.complete, { name: "Dana Lee" });
  expect(workspaceRenames()).toEqual(["Dana's workspace"]);
});

test("a workspace the person named, or a shared one, keeps its name", async () => {
  workspace = { id: ORG, name: "Acme", personal: true };
  await run(onboarding.complete, { name: "Dana" });
  workspace = { id: ORG, name: "Friend's workspace", personal: false };
  await run(onboarding.complete, { name: "Dana" });
  // A member who can't rename the workspace leaves it alone.
  workspace = { id: ORG, name: "Friend's workspace", personal: true };
  viewer = MEMBER_VIEWER;
  await run(onboarding.complete, { name: "Dana" });
  // Same first name: nothing to change.
  viewer = OWNER_VIEWER;
  accountName = "Dana Smith";
  workspace = { id: ORG, name: "Dana's workspace", personal: true };
  await run(onboarding.complete, { name: "Dana Lee" });
  expect(workspaceRenames()).toEqual([]);
});

test("complete refuses an empty name or a malformed email", async () => {
  expect(await errorText(run(onboarding.complete, { name: "   " }))).toContain(
    "what to call you"
  );
  expect(
    await errorText(
      run(onboarding.complete, { name: "Dana", email: "not-an-email" })
    )
  ).toContain("doesn't look right");
  expect(rows("userOnboarding")).toHaveLength(0);
  expect(accountUpdates).toHaveLength(0);
});

test("the favourite agent becomes every role's harness and the lead's model", async () => {
  const fixer = await insertRole("claude-code", "claude-sonnet-5-5", "Fixer");
  const reviewer = await insertRole("claude-code", "default", "Reviewer");
  const lead = await db.insert("orchestrators", {
    organizationId: ORG,
    isLead: true,
    modelId: "anthropic/claude-sonnet-5-6",
    revision: 3,
  });
  await run(onboarding.complete, { name: "Dana", harness: "codex" });
  const roles = rows("agentRoles");
  for (const id of [fixer, reviewer]) {
    const role = roles.find((row) => row._id === id);
    expect(role?.harnessId).toBe("codex");
    // A Claude model doesn't run on Codex: its default model instead.
    expect(role?.modelId).toBe("default");
    expect(role?.revision).toBe(2);
  }
  const leadRow = rows("orchestrators").find((row) => row._id === lead);
  expect(leadRow?.modelId).toBe("openai-codex/gpt-6.2-sol");
  expect(leadRow?.revision).toBe(4);
  expect(rows("userOnboarding")[0]?.harnessId).toBe("codex");
});

test("Claude Code keeps roles already on it and the lead's Claude model", async () => {
  const fixer = await insertRole("claude-code", "claude-opus-5-5", "Fixer");
  await db.insert("orchestrators", {
    organizationId: ORG,
    isLead: true,
    modelId: "anthropic/claude-opus-5-6",
    revision: 1,
  });
  await run(onboarding.complete, { name: "Dana", harness: "claude-code" });
  const role = rows("agentRoles").find((row) => row._id === fixer);
  expect(role?.modelId).toBe("claude-opus-5-5");
  expect(role?.revision).toBe(1);
  expect(rows("orchestrators")[0]?.modelId).toBe("anthropic/claude-opus-5-6");
});

test("a member without agent:manage finishes without changing the team", async () => {
  viewer = MEMBER_VIEWER;
  const fixer = await insertRole("claude-code", "claude-sonnet-5-5", "Fixer");
  await run(onboarding.complete, { name: "Sam", harness: "github-copilot" });
  expect(rows("agentRoles").find((row) => row._id === fixer)?.harnessId).toBe(
    "claude-code"
  );
  expect(rows("userOnboarding")[0]?.harnessId).toBe("github-copilot");
});

test("the kind of work swaps the untouched coding agents for its starter team", async () => {
  const { ensureTeam } = await import("../convex/teamSeed");
  const { TEAM_TEMPLATES } = await import("../convex/teamTemplateModel");
  await ensureTeam({ db } as never, ORG, OWNER);
  // A person's own role stays, edited or not.
  await insertRole("claude-code", "claude-sonnet-5-5", "Mine");
  await run(onboarding.complete, {
    name: "Dana",
    work: "support",
    harness: "codex",
  });
  const active = rows("agentRoles").filter((role) => !role.archivedAt);
  expect(active.map((role) => role.slug).sort()).toEqual(
    ["help-writer", "mine", "reply-writer", "triage"].sort()
  );
  // The starter roles run on the favourite agent too.
  for (const role of active) {
    expect(role.harnessId).toBe("codex");
  }
  const [lead] = rows("orchestrators");
  expect(lead?.charter).toBe(TEAM_TEMPLATES.support.lead.charter);
  expect(rows("userOnboarding")[0]?.work).toBe("support");
  expect(await run(onboarding.saved)).toMatchObject({ work: "support" });
});

test("software keeps the coding team; an edited role or charter is never replaced", async () => {
  const { ensureTeam } = await import("../convex/teamSeed");
  await ensureTeam({ db } as never, ORG, OWNER);
  const fixer = rows("agentRoles").find((role) => role.slug === "fixer");
  await db.patch("agentRoles", fixer?._id as never, {
    instructions: "My own way of fixing.",
  });
  const [lead] = rows("orchestrators");
  await db.patch("orchestrators", lead?._id as never, {
    charter: "Our own charter.",
  });
  await run(onboarding.complete, { name: "Dana", work: "marketing" });
  const active = rows("agentRoles")
    .filter((role) => !role.archivedAt)
    .map((role) => role.slug)
    .sort();
  expect(active).toEqual(
    ["content-researcher", "copywriter", "editor", "fixer"].sort()
  );
  expect(rows("orchestrators")[0]?.charter).toBe("Our own charter.");

  db = new FakeDb();
  await ensureTeam({ db } as never, ORG, OWNER);
  await run(onboarding.complete, { name: "Dana", work: "software" });
  expect(
    rows("agentRoles")
      .filter((role) => !role.archivedAt)
      .map((role) => role.slug)
      .sort()
  ).toEqual(["fixer", "investigator", "reviewer"]);
});

test("a member who can't manage agents keeps the team as it is", async () => {
  const { ensureTeam } = await import("../convex/teamSeed");
  await ensureTeam({ db } as never, ORG, OWNER);
  viewer = MEMBER_VIEWER;
  await run(onboarding.complete, { name: "Sam", work: "finance" });
  expect(
    rows("agentRoles")
      .filter((role) => !role.archivedAt)
      .map((role) => role.slug)
      .sort()
  ).toEqual(["fixer", "investigator", "reviewer"]);
});

test("more kinds of work each become a team of their own", async () => {
  const { ensureTeam } = await import("../convex/teamSeed");
  await ensureTeam({ db } as never, ORG, OWNER);
  await run(onboarding.complete, {
    name: "Dana",
    work: "support",
    moreWork: ["marketing", "support", "marketing"],
  });
  const teams = rows("orchestrators");
  expect(teams.map((team) => team.name)).toEqual([
    "Handoff",
    "Marketing content",
  ]);
  const [, marketing] = teams;
  const onMarketing = rows("agentRoles")
    .filter((role) => role.orchestratorId === marketing?._id)
    .map((role) => role.slug)
    .sort();
  expect(onMarketing).toEqual(["content-researcher", "copywriter", "editor"]);
  expect(await run(onboarding.saved)).toMatchObject({
    work: "support",
    moreWork: ["marketing"],
  });
});
