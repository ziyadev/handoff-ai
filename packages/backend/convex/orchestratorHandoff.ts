import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { internalAction, internalQuery, query } from "./_generated/server";
import { describeApproval } from "./approvalPlain";
import { clipSnapshot } from "./auditLog";
import { errorMessage } from "./handoffTools/actor";
import { callHandoffTool } from "./handoffTools/call";
import {
  compactSchema,
  effectiveApproval,
  parseToolInput,
} from "./handoffTools/define";
import { HANDOFF_TOOLS, toolByName } from "./handoffTools/index";
import type {
  AnyHandoffTool,
  ChangePreview,
  OrchestratorActor,
} from "./handoffTools/types";
import { HANDOFF_AREAS } from "./handoffTools/types";
import type { HandoffGrant } from "./mcpGrants";
import { handoffToolAllowed } from "./mcpGrants";
import { teamReader } from "./teamAccess";
import { clipLine } from "./threadModel";
import { planModeRefusal } from "./threadPermissions";

// The orchestrator's door to the Handoff workspace tools
// (docs/handoff-mcp-design.md section 4): two meta-tools instead of ~45
// schemas on every step.
// - handoff_search_tools({ query?, area? }) returns a few compact matches
//   (name, one line, read/write, approval, compact input schema).
// - handoff_call({ tool, input }) runs one tool through callHandoffTool with
//   an orchestrator actor. Reads run at once. Writes are previewed on the
//   server; unless the policy lets them run (none, or `approval` while the
//   thread's permission mode is Never ask mode with a `write` grant)
//   they file a
//   `workspace_change` approval carrying the tool, input and diff. When a
//   member who holds the tool's capability approves, `applyApproved` applies
//   it as them (stale revision -> conflict), posts one event and wakes the
//   asker (threads.ts answerApproval schedules it).
// The `handoff` grant (mcpGrants.ts) decides which tools an orchestrator
// may search and call.

/** Matches one search returns (each carries a compact schema). */
export const HANDOFF_SEARCH_MAX = 5;
/** An area listing (no query) may show the whole area. */
const AREA_LIST_MAX = 8;
/** Characters of a tool result the model reads. */
export const HANDOFF_RESULT_MAX = 6000;
const QUESTION_MAX = 280;
const RESULT_NOTE_MAX = 200;
const WORD = /[a-z0-9]+/gu;
const USER_KEY_PREFIX = "user:";

/** The orchestrator's own notes (memory, skills): no approval, any grant but off, plan mode too. */
const OWN_NOTE_AREAS: ReadonlySet<string> = new Set(["memory", "skill"]);

/** A tool error the model should read and act on (not logged as a failure). */
export class HandoffRefusal extends Error {}

const refuse = (message: string): never => {
  throw new HandoffRefusal(message);
};

/** Registry tools the orchestrator surface can call, in registry order. */
export const orchestratorHandoffTools = (): AnyHandoffTool[] =>
  HANDOFF_TOOLS.filter((tool) => tool.surfaces.includes("orchestrator"));

/** The tools a grant lets the orchestrator call. */
export const allowedHandoffTools = (grant: HandoffGrant): AnyHandoffTool[] =>
  orchestratorHandoffTools().filter((tool) => handoffToolAllowed(grant, tool));

/**
 * One line per area naming the tools the grant allows, for the (cached)
 * system prompt; empty when the grant is off or allows nothing.
 */
export const handoffCatalog = (grant: HandoffGrant): string => {
  const tools = allowedHandoffTools(grant);
  if (tools.length === 0) {
    return "";
  }
  const lines = HANDOFF_AREAS.flatMap((area) => {
    const names = tools
      .filter((tool) => tool.area === area)
      .map((tool) => tool.name);
    return names.length > 0 ? [`- ${area}: ${names.join(", ")}`] : [];
  });
  const writes = tools.some(
    (tool) => tool.kind !== "read" && !OWN_NOTE_AREAS.has(tool.area)
  );
  return [
    "Workspace tools (call them with handoff_call; handoff_search_tools shows a tool's input schema):",
    ...lines,
    writes
      ? "Reads run at once. A change is previewed on the server and, unless the thread's permission mode (Never ask mode) and your grant let it run, files an approval with a before/after diff; it is applied automatically when someone approves and you're woken with the outcome."
      : "Your Handoff grant is read-only: you can look things up but not change the workspace.",
  ].join("\n");
};

const toolKindLabel = (tool: AnyHandoffTool): "read" | "write" =>
  tool.kind === "read" ? "read" : "write";

const scoreTool = (tool: AnyHandoffTool, words: readonly string[]): number => {
  let score = 0;
  const name = tool.name.toLowerCase();
  const title = tool.title.toLowerCase();
  const description = tool.description.toLowerCase();
  for (const word of words) {
    if (name.includes(word)) {
      score += 3;
    }
    if (title.includes(word)) {
      score += 2;
    }
    if (description.includes(word)) {
      score += 1;
    }
  }
  return score;
};

export interface HandoffMatch {
  approval: string;
  description: string;
  input: string;
  kind: "read" | "write";
  name: string;
}

/** The best matches for a query (and/or an area) among `tools`. */
export const searchHandoffTools = (
  tools: readonly AnyHandoffTool[],
  input: { area?: string; query?: string }
): HandoffMatch[] => {
  const area = input.area?.trim().toLowerCase();
  const inArea = area ? tools.filter((tool) => tool.area === area) : tools;
  const words = (input.query ?? "").toLowerCase().match(WORD) ?? [];
  const ranked =
    words.length === 0
      ? inArea.slice(0, area ? AREA_LIST_MAX : HANDOFF_SEARCH_MAX)
      : inArea
          .map((tool, index) => ({
            tool,
            index,
            score: scoreTool(tool, words),
          }))
          .filter((row) => row.score > 0)
          .sort((a, b) => b.score - a.score || a.index - b.index)
          .slice(0, HANDOFF_SEARCH_MAX)
          .map((row) => row.tool);
  return ranked.map((tool) => ({
    name: tool.name,
    description: tool.description,
    kind: toolKindLabel(tool),
    approval: tool.kind === "read" ? "none" : tool.approval,
    input: compactSchema(tool.input),
  }));
};

/** JSON with object keys sorted at every level (stable hashes). */
export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};

/** SHA-256 (hex) of the tool name + canonical JSON input. */
export const inputHashOf = async (
  tool: string,
  input: unknown
): Promise<string> => {
  const bytes = new TextEncoder().encode(`${tool}\n${canonicalJson(input)}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

/** A tool result as the model reads it: JSON, clipped. */
export const clipResult = (result: unknown, max = HANDOFF_RESULT_MAX) => {
  const text = JSON.stringify(result ?? null);
  return text.length > max
    ? { clipped: true, json: `${text.slice(0, max - 1)}…` }
    : result;
};

/** Whether a preview changes nothing (same before and after). */
export const isNoopPreview = (preview: ChangePreview): boolean =>
  canonicalJson(preview.before) === canonicalJson(preview.after);

/** Per-turn access to the Handoff tools (from the turn context). */
export interface HandoffAccess {
  /** The thread's permission mode runs workspace writes without approval. */
  autonomous: boolean;
  grant: HandoffGrant;
  organizationId: string;
  /** Plan only mode: every workspace write is refused. */
  planMode?: boolean;
  /** The current thread's key ("HND-12"), for thread-scoped tools. */
  threadKey: string;
}

/** What the meta-tools need from the turn (orchestratorTools.ts ToolScope). */
export interface HandoffCallScope {
  /** The acting orchestrator's agent key (lead or specialist). */
  actorKey: string;
  /** Specialist key; absent = the lead. */
  agentKey?: string;
  handoff: HandoffAccess;
  threadId: Id<"threads">;
  turn: { actions: string[]; approvalRequested?: boolean };
}

const actorFor = (scope: HandoffCallScope): OrchestratorActor => ({
  kind: "orchestrator",
  organizationId: scope.handoff.organizationId,
  threadId: scope.threadId,
  agentKey: scope.actorKey,
});

/** handoff_search_tools. */
export const runHandoffSearch = (
  scope: HandoffCallScope,
  input: { area?: string; query?: string }
): Record<string, unknown> => {
  const tools = allowedHandoffTools(scope.handoff.grant);
  if (tools.length === 0) {
    return refuse(
      "Your Handoff grant is off: you can't use workspace tools. Ask a person to change it on your orchestrator page."
    );
  }
  const matches = searchHandoffTools(tools, input);
  if (matches.length === 0) {
    return {
      matches: [],
      hint: `No tool matched. Areas: ${HANDOFF_AREAS.join(", ")}; or pick a name from the workspace tools list.`,
    };
  }
  return { matches };
};

const grantRefusal = (scope: HandoffCallScope, tool: AnyHandoffTool) =>
  scope.handoff.grant.mode === "read"
    ? `Your Handoff grant is read-only, so you can't call ${tool.name}. Tell the team what to change instead.`
    : `Your Handoff grant doesn't include ${tool.name}. Tell the team what to change instead.`;

/** The tool's parsed input as plain JSON (storable), or a refusal. */
const parseInput = (tool: AnyHandoffTool, rawInput: unknown): unknown => {
  try {
    return JSON.parse(JSON.stringify(parseToolInput(tool, rawInput)));
  } catch (error) {
    return refuse(errorMessage(error));
  }
};

/** Tools that add roles: a team card after, one folded approval before. */
const ROLE_TOOLS_TO_FOLD = new Set(["roles_create", "roles_create_many"]);

interface ChangeGate {
  approvalId: string | null;
  approvedBy: string | null;
  pending: boolean;
}

/** Applies a previewed write now (no approval needed, or one already given). */
const applyNow = async (
  ctx: ActionCtx,
  scope: HandoffCallScope,
  tool: AnyHandoffTool,
  input: unknown,
  preview: ChangePreview,
  grantedBy: { approvalId: string; approvedBy: string } | "autonomous" | "none"
): Promise<Record<string, unknown>> => {
  let actor: OrchestratorActor = actorFor(scope);
  if (grantedBy === "autonomous") {
    actor = { ...actor, autonomousWrite: true };
  } else if (grantedBy !== "none") {
    actor = { ...actor, ...grantedBy };
  }
  const applied = await callHandoffTool(ctx, actor, tool.name, input, {
    mode: "apply",
    expectedRevision: preview.revision,
  });
  if (!applied.ok) {
    return refuse(applied.error);
  }
  if (typeof grantedBy === "object") {
    await ctx.runMutation(internal.threadOps.consumeApproval, {
      activityId: grantedBy.approvalId as Id<"threadActivities">,
    });
  } else if (ROLE_TOOLS_TO_FOLD.has(tool.name)) {
    await ctx.runMutation(internal.threadOps.postTeamCreated, {
      threadId: scope.threadId,
      authorKey: scope.agentKey,
      tool: tool.name,
      input,
    });
  }
  scope.turn.actions.push(`${clipLine(preview.summary, 160)}.`);
  return {
    applied: true,
    summary: preview.summary,
    result: "result" in applied ? clipResult(applied.result) : null,
  };
};

/** Files the `workspace_change` approval for a previewed write. */
const fileApproval = async (
  ctx: ActionCtx,
  scope: HandoffCallScope,
  tool: AnyHandoffTool,
  input: unknown,
  preview: ChangePreview,
  inputHash: string
): Promise<Record<string, unknown>> => {
  if (scope.turn.approvalRequested) {
    return refuse(
      "You already asked for an approval this turn. Call wait for the answer."
    );
  }
  const { target } = preview;
  const purpose = {
    kind: "workspace_change" as const,
    tool: tool.name,
    summary: clipLine(preview.summary, QUESTION_MAX),
    inputHash,
    input,
    ...(preview.revision === undefined ? {} : { revision: preview.revision }),
    capability: tool.capability,
  };
  const change = {
    target: { kind: target.kind, ref: target.ref, label: target.label },
    before: clipSnapshot(preview.before) ?? {},
    after: clipSnapshot(preview.after) ?? {},
  };
  // People read the plain question (inbox rows, Home, notifications); the
  // technical summary stays in `purpose.summary` for the agent and the log.
  const plain = describeApproval({ question: "", detail: "", purpose, change });
  await ctx.runMutation(internal.threadOps.requestApproval, {
    threadId: scope.threadId,
    question: clipLine(plain.headline, QUESTION_MAX),
    detail: plain.sentence ?? "",
    authorKey: scope.agentKey,
    purpose,
    change,
  });
  scope.turn.approvalRequested = true;
  return {
    approvalRequested: true,
    summary: preview.summary,
    next: "Approval requested; call wait. It is applied automatically when someone approves, and you'll be woken with the outcome. Don't call it again or say it's done.",
  };
};

type RoleInput = Record<string, unknown> & { name?: unknown };

/** The roles a roles_create / roles_create_many input adds (no team field). */
const rolesOfInput = (tool: string, input: unknown): RoleInput[] => {
  const record = (input ?? {}) as Record<string, unknown>;
  if (tool === "roles_create") {
    const { orchestrator: _team, ...role } = record;
    return [role];
  }
  return Array.isArray(record.roles) ? (record.roles as RoleInput[]) : [];
};

/** The team a previewed role write lands on (its display name). */
const previewTeam = (tool: string, preview: ChangePreview): string | null => {
  const team =
    tool === "roles_create_many"
      ? preview.target.label
      : (preview.after as Record<string, unknown> | undefined)?.team;
  return typeof team === "string" ? team : null;
};

/**
 * A role for a team the asker already has a pending role proposal for joins
 * that proposal: one approval card for the whole team ("Create your
 * Marketing team (3 agents)?") instead of one per role. Null when there is
 * nothing to fold into.
 */
const foldIntoRoleProposal = async (
  ctx: ActionCtx,
  scope: HandoffCallScope,
  tool: AnyHandoffTool,
  input: unknown,
  preview: ChangePreview
): Promise<Record<string, unknown> | null> => {
  if (!ROLE_TOOLS_TO_FOLD.has(tool.name)) {
    return null;
  }
  const pending = await ctx.runQuery(internal.threadOps.pendingRoleProposal, {
    threadId: scope.threadId,
    authorKey: scope.agentKey,
  });
  const team = previewTeam(tool.name, preview);
  if (!pending || team === null || pending.teamName !== team) {
    return null;
  }
  const added = rolesOfInput(tool.name, input);
  const names = new Set(added.map((role) => String(role.name).toLowerCase()));
  const kept = rolesOfInput(pending.tool, pending.input).filter(
    (role) => !names.has(String(role.name).toLowerCase())
  );
  const orchestrator =
    (input as Record<string, unknown>).orchestrator ??
    (pending.input as Record<string, unknown> | null)?.orchestrator;
  const merged = {
    ...(orchestrator === undefined ? {} : { orchestrator }),
    roles: [...kept, ...added],
  };
  const many = toolByName("roles_create_many");
  if (
    !many ||
    merged.roles.length < 2 ||
    !handoffToolAllowed(scope.handoff.grant, many)
  ) {
    return null;
  }
  const mergedInput = parseInput(many, merged);
  const previewed = await callHandoffTool(
    ctx,
    actorFor(scope),
    many.name,
    mergedInput,
    { mode: "preview" }
  );
  if (!(previewed.ok && "preview" in previewed)) {
    return previewed.ok ? null : refuse(previewed.error);
  }
  const next = previewed.preview;
  const purpose = {
    kind: "workspace_change" as const,
    tool: many.name,
    summary: clipLine(next.summary, QUESTION_MAX),
    inputHash: await inputHashOf(many.name, mergedInput),
    input: mergedInput,
    capability: many.capability,
  };
  const change = {
    target: {
      kind: next.target.kind,
      ref: next.target.ref,
      label: next.target.label,
    },
    before: clipSnapshot(next.before) ?? {},
    after: clipSnapshot(next.after) ?? {},
  };
  const plain = describeApproval({ question: "", detail: "", purpose, change });
  const replaced = await ctx.runMutation(
    internal.threadOps.replacePendingApproval,
    {
      activityId: pending.activityId,
      question: clipLine(plain.headline, QUESTION_MAX),
      detail: plain.sentence ?? "",
      purpose,
      change,
    }
  );
  if (!replaced) {
    return null;
  }
  scope.turn.approvalRequested = true;
  return {
    approvalRequested: true,
    merged: true,
    summary: next.summary,
    next: `Added to the pending approval for ${team}'s team (${merged.roles.length} roles, one card). Add any other role for that team the same way, then call wait. It is applied automatically when someone approves.`,
  };
};

/**
 * Previews a write and either runs it (no approval needed) or files a
 * `workspace_change` approval. `legacyRole` also accepts an approved
 * `update_role` request for that role (the old update_role purpose).
 */
export const runHandoffWrite = async (
  ctx: ActionCtx,
  scope: HandoffCallScope,
  tool: AnyHandoffTool,
  rawInput: unknown,
  options: { autonomous: boolean; legacyRole?: string }
): Promise<Record<string, unknown>> => {
  // Plan mode stops workspace changes; the orchestrator's own memory notes
  // (handoffTools/memory.ts) aren't one.
  if (scope.handoff.planMode && !OWN_NOTE_AREAS.has(tool.area)) {
    return refuse(planModeRefusal("changing the workspace"));
  }
  const input = parseInput(tool, rawInput);
  const previewed = await callHandoffTool(
    ctx,
    actorFor(scope),
    tool.name,
    input,
    {
      mode: "preview",
    }
  );
  if (!previewed.ok) {
    return refuse(previewed.error);
  }
  if (!("preview" in previewed)) {
    return refuse(`${tool.name} returned no preview.`);
  }
  const { preview } = previewed;
  if (tool.kind === "write" && isNoopPreview(preview)) {
    return {
      unchanged: true,
      summary: preview.summary,
      note: "Nothing to change: it's already like that.",
    };
  }
  const policy = effectiveApproval(tool, preview);
  if (policy === "none") {
    return await applyNow(ctx, scope, tool, input, preview, "none");
  }
  if (policy === "approval" && options.autonomous) {
    return await applyNow(ctx, scope, tool, input, preview, "autonomous");
  }
  const inputHash = await inputHashOf(tool.name, input);
  const gate: ChangeGate = await ctx.runQuery(
    internal.orchestratorContext.workspaceChangeGate,
    {
      threadId: scope.threadId,
      tool: tool.name,
      inputHash,
      legacyRole: options.legacyRole,
    }
  );
  if (gate.approvalId && gate.approvedBy) {
    return await applyNow(ctx, scope, tool, input, preview, {
      approvalId: gate.approvalId,
      approvedBy: gate.approvedBy,
    });
  }
  if (gate.pending) {
    return refuse(
      "This exact change is already waiting for approval. Call wait until someone answers."
    );
  }
  const folded = await foldIntoRoleProposal(ctx, scope, tool, input, preview);
  if (folded) {
    return folded;
  }
  return await fileApproval(ctx, scope, tool, input, preview, inputHash);
};

const orchestratorTool = (name: string): AnyHandoffTool => {
  const tool = toolByName(name);
  if (!tool?.surfaces.includes("orchestrator")) {
    return refuse(
      `No workspace tool "${name}". Use handoff_search_tools to find the right one.`
    );
  }
  return tool;
};

/**
 * Runs one registry read tool for the orchestrator (handoff_call reads, and
 * first-class tools such as search_threads): grant check, call, clipped result.
 */
export const runHandoffRead = async (
  ctx: ActionCtx,
  scope: HandoffCallScope,
  toolName: string,
  input: unknown
): Promise<Record<string, unknown>> => {
  const tool = orchestratorTool(toolName);
  if (tool.kind !== "read") {
    return refuse(`${tool.name} isn't a read tool.`);
  }
  if (!handoffToolAllowed(scope.handoff.grant, tool)) {
    return refuse(grantRefusal(scope, tool));
  }
  const read = await callHandoffTool(ctx, actorFor(scope), tool.name, input, {
    mode: "apply",
  });
  if (!read.ok) {
    return refuse(read.error);
  }
  return { result: "result" in read ? clipResult(read.result) : null };
};

/** handoff_call. */
export const runHandoffCall = async (
  ctx: ActionCtx,
  scope: HandoffCallScope,
  input: { input?: unknown; tool: string }
): Promise<Record<string, unknown>> => {
  const tool = orchestratorTool(input.tool.trim());
  if (tool.kind === "read") {
    return await runHandoffRead(ctx, scope, tool.name, input.input ?? {});
  }
  if (!handoffToolAllowed(scope.handoff.grant, tool)) {
    return refuse(grantRefusal(scope, tool));
  }
  return await runHandoffWrite(ctx, scope, tool, input.input ?? {}, {
    // Autonomous runs `approval` tools only with a `write` grant.
    autonomous:
      scope.handoff.autonomous && scope.handoff.grant.mode === "write",
  });
};

// ---- Approved changes ---------------------------------------------------------------------

const toApplyValidator = v.union(
  v.null(),
  v.object({
    organizationId: v.string(),
    threadId: v.id("threads"),
    agentKey: v.string(),
    approvedBy: v.string(),
    tool: v.string(),
    input: v.any(),
    revision: v.optional(v.number()),
  })
);

/** An approved, unused `workspace_change` approval, ready to apply. */
export const approvalToApply = internalQuery({
  args: { activityId: v.id("threadActivities") },
  returns: toApplyValidator,
  handler: async (ctx, { activityId }) => {
    const row = await ctx.db.get("threadActivities", activityId);
    if (
      row?.type !== "approval" ||
      row.state !== "approved" ||
      row.consumedAt !== undefined ||
      row.purpose?.kind !== "workspace_change" ||
      !row.resolvedBy?.startsWith(USER_KEY_PREFIX)
    ) {
      return null;
    }
    return {
      organizationId: row.organizationId,
      threadId: row.threadId,
      agentKey: row.authorId,
      approvedBy: row.resolvedBy.slice(USER_KEY_PREFIX.length),
      tool: row.purpose.tool,
      input: row.purpose.input,
      ...(row.purpose.revision === undefined
        ? {}
        : { revision: row.purpose.revision }),
    };
  },
});

const OUTCOME_OF: Record<string, "conflict" | "refused" | "failed"> = {
  conflict: "conflict",
  forbidden: "refused",
  rate_limited: "refused",
};

/** One short sentence about what the applied tool returned. */
const resultNote = (result: unknown): string => {
  const text = JSON.stringify(result ?? null);
  return text.length > 0 && text !== "null"
    ? `Result: ${clipLine(text, RESULT_NOTE_MAX)}`
    : "";
};

/**
 * Applies an approved `workspace_change` as the approver (scheduled by
 * threads.ts answerApproval), then records the outcome once.
 */
export const applyApproved = internalAction({
  args: { activityId: v.id("threadActivities"), approverName: v.string() },
  returns: v.null(),
  handler: async (ctx, { activityId, approverName }) => {
    const change = await ctx.runQuery(
      internal.orchestratorHandoff.approvalToApply,
      { activityId }
    );
    if (!change) {
      return null;
    }
    const actor: OrchestratorActor = {
      kind: "orchestrator",
      organizationId: change.organizationId,
      threadId: change.threadId,
      agentKey: change.agentKey,
      approvedBy: change.approvedBy,
      approvalId: activityId,
    };
    let outcome: "applied" | "conflict" | "refused" | "failed" = "failed";
    let message = "";
    try {
      const result = await callHandoffTool(
        ctx,
        actor,
        change.tool,
        change.input,
        { mode: "apply", expectedRevision: change.revision }
      );
      if (result.ok) {
        outcome = "applied";
        message = "result" in result ? resultNote(result.result) : "";
      } else {
        outcome = OUTCOME_OF[result.code] ?? "failed";
        message = result.error;
      }
    } catch (error) {
      console.error("orchestratorHandoff: apply failed", change.tool, error);
      message = "The change hit an unexpected error.";
    }
    await ctx.runMutation(internal.threadOps.finishWorkspaceChange, {
      activityId,
      outcome,
      message,
      approverName,
    });
    return null;
  },
});

// ---- Web --------------------------------------------------------------------------------

/**
 * The Handoff workspace tools an orchestrator can be granted (Orchestrator >
 * Tools & MCPs, Custom). Any member can read it.
 */
export const catalog = query({
  args: {},
  returns: v.array(
    v.object({
      name: v.string(),
      title: v.string(),
      area: v.string(),
      kind: v.union(v.literal("read"), v.literal("write")),
      approval: v.string(),
    })
  ),
  handler: async (ctx) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    return orchestratorHandoffTools().map((tool) => ({
      name: tool.name,
      title: tool.title,
      area: tool.area,
      kind: toolKindLabel(tool),
      approval: tool.kind === "read" ? "none" : tool.approval,
    }));
  },
});
