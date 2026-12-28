import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { ConvexError } from "convex/values";
import {
  fallbackInstructions,
  genericDraft,
  matchTemplate,
  parseDraft,
} from "../convex/teamDraftModel";
import { FakeDb } from "./fake-db";

// "Create a team by describing the job" (teamDraft.ts): the model's JSON
// becomes an editable draft, a missing or bad answer falls back to the
// closest starter team, and `create` / `addAgent` make the team and agents.

const ORG = "org_1";
const permissions: Record<string, string[]> = { agent: ["manage"] };

const active = () => ({
  userId: "user_1",
  access: { organization: { id: ORG } },
  permissions,
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const orchestrators = await import("../convex/orchestrators");
const teamDraft = await import("../convex/teamDraft");
const teamTemplates = await import("../convex/teamTemplates");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const call = async <T = unknown>(
  fn: unknown,
  callCtx: unknown,
  args: unknown = {}
) => (await (fn as { _handler: Handler })._handler(callCtx, args)) as T;

let db: FakeDb;
let ctx: unknown;

const actionCtx = {
  runMutation: (_ref: unknown, args: object) =>
    "costUsd" in args
      ? call(teamDraft.recordCost, ctx, args)
      : call(teamDraft.begin, ctx, args),
};

const realFetch = globalThis.fetch;
/** OpenRouter answering `content`. */
const answering = (content: string) => {
  globalThis.fetch = (() =>
    Promise.resolve(
      Response.json({
        choices: [{ message: { role: "assistant", content } }],
        usage: { cost: 0.001 },
      })
    )) as unknown as typeof fetch;
};

const MODEL_DRAFT = JSON.stringify({
  name: "Podcast crew",
  charter: "Turns interviews into weekly episodes.",
  agents: [
    {
      name: "Show notes writer",
      purpose: "Writes the show notes.",
      instructions: "Listen to the episode. Write the notes.",
      makesFiles: true,
    },
    {
      name: "Guest researcher",
      purpose: "Researches each guest.",
      instructions: "Find the guest's background with sources.",
      makesFiles: false,
    },
  ],
});

beforeEach(async () => {
  process.env.OPENROUTER_API_KEY = "fake";
  db = new FakeDb();
  ctx = {
    db,
    scheduler: { runAfter: () => Promise.resolve("job") },
    runQuery: () => Promise.resolve(null),
    // The rate limiter component.
    runMutation: () => Promise.resolve({ ok: true }),
  };
  await call(orchestrators.ensureDefaults, ctx);
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the draft", () => {
  test("parses the model's JSON, fenced or not, and drops empty agents", () => {
    const draft = parseDraft(`\`\`\`json\n${MODEL_DRAFT}\n\`\`\``);
    expect(draft?.name).toBe("Podcast crew");
    expect(draft?.agents.map((agent) => agent.makesFiles)).toEqual([
      true,
      false,
    ]);
    expect(
      parseDraft(
        JSON.stringify({ name: "X", agents: [{ name: "No instructions" }] })
      )
    ).toBeNull();
    expect(parseDraft("Sure! Here is a team.")).toBeNull();
  });

  test("a description picks the closest starter team", () => {
    expect(matchTemplate("Answer customer support tickets and refunds")).toBe(
      "support"
    );
    expect(matchTemplate("Edit our YouTube videos")).toBe("video");
    expect(matchTemplate("Monthly invoices and expenses")).toBe("finance");
    expect(matchTemplate("Plan the birthday party")).toBeUndefined();
    const generic = genericDraft("plan the birthday party.");
    expect(generic.name).toBe("Plan the birthday party");
    expect(generic.agents).toHaveLength(3);
  });

  test("the model writes it; an unusable answer falls back to a starter", async () => {
    answering(MODEL_DRAFT);
    const written = await call<{ from: string; draft: { name: string } }>(
      teamDraft.draft,
      actionCtx,
      { description: "Make a weekly podcast from our interviews" }
    );
    expect(written.from).toBe("model");
    expect(written.draft.name).toBe("Podcast crew");

    answering("I can't help with that.");
    const starter = await call<{
      from: string;
      draft: { name: string; template?: string };
    }>(teamDraft.draft, actionCtx, {
      description: "Reply to customer support tickets",
    });
    expect(starter.from).toBe("starter");
    expect(starter.draft.template).toBe("support");
  });

  test("Write it for me expands a sentence, with or without a model", async () => {
    answering("You write show notes for each episode. Keep them short.");
    const written = await call<{ instructions: string; from: string }>(
      teamDraft.writeInstructions,
      actionCtx,
      { name: "Show notes writer", sentence: "write show notes" }
    );
    expect(written).toMatchObject({ from: "model" });
    answering("");
    const plain = await call<{ instructions: string; from: string }>(
      teamDraft.writeInstructions,
      actionCtx,
      { name: "Show notes writer", sentence: "write show notes." }
    );
    expect(plain.from).toBe("starter");
    expect(plain.instructions).toBe(
      fallbackInstructions("Show notes writer", "write show notes.")
    );
    expect(plain.instructions).toContain("Your job: write show notes.");
  });
});

describe("creating", () => {
  test("a drafted team gets its lead and agents in one go", async () => {
    const draft = parseDraft(MODEL_DRAFT);
    const made = await call<{ id: string; slug: string }>(
      teamDraft.create,
      ctx,
      { name: draft?.name, charter: draft?.charter, agents: draft?.agents }
    );
    expect(made.slug).toBe("podcast-crew");
    const agents = db
      .rows("agentRoles")
      .filter((role) => role.orchestratorId === made.id);
    expect(
      agents.map((role) => [role.slug, role.permission, role.harnessId])
    ).toEqual([
      ["show-notes-writer", "edit-code", "claude-code"],
      ["guest-researcher", "read-only", "claude-code"],
    ]);
    expect(agents[0]?.askFirst).toContain("spending money");
  });

  test("a draft with no agents or no name is refused", async () => {
    await expect(
      call(teamDraft.create, ctx, { name: "Empty", charter: "x", agents: [] })
    ).rejects.toThrow(ConvexError);
    await expect(
      call(teamDraft.create, ctx, {
        name: " ",
        charter: "x",
        agents: parseDraft(MODEL_DRAFT)?.agents,
      })
    ).rejects.toThrow("can't be empty");
  });

  test("a gallery team is its own team, beside the others", async () => {
    const made = await call<{ id: string }>(
      teamTemplates.createFromTemplate,
      ctx,
      { template: "research" }
    );
    const team = db.rows("orchestrators").find((row) => row._id === made.id);
    expect(team?.name).toBe("Research");
    expect(team?.isLead).toBe(false);
    expect(
      db
        .rows("agentRoles")
        .filter((role) => role.orchestratorId === made.id)
        .map((role) => role.name)
    ).toEqual(["Researcher", "Analyst", "Fact checker"]);
  });

  test("New agent: a team, a name and what it should do", async () => {
    const lead = db.rows("orchestrators").find((row) => row.isLead);
    const made = await call<{ slug: string }>(teamDraft.addAgent, ctx, {
      orchestratorId: lead?._id,
      name: "Newsletter writer",
      instructions:
        "Writes our weekly newsletter from the week's news. Keep it under 400 words.",
    });
    const role = db.rows("agentRoles").find((row) => row.slug === made.slug);
    expect(role).toMatchObject({
      name: "Newsletter writer",
      purpose: "Writes our weekly newsletter from the week's news.",
      permission: "edit-code",
      orchestratorId: lead?._id,
    });
    expect(teamDraft.purposeFrom("No full stop")).toBe("No full stop");
  });
});
