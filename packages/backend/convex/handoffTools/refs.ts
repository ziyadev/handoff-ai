import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { MAX_SOURCES } from "../signalModel";
import {
  activeOrchestrators,
  activeRoles,
  findLead,
  orchestratorRules,
} from "../teamModel";
import { parseThreadKey } from "../threadModel";
import { handoffError } from "./actor";

// Readable references for tool inputs: role and orchestrator slugs,
// "owner/repo", "HND-12", source names, MCP provider ids. Every resolver also
// accepts the row id and only ever returns rows of the actor's workspace.

type Ctx = QueryCtx | MutationCtx;

const MAX_REPOSITORIES = 500;
const MAX_CONNECTIONS = 100;
/** Rule refs: "<orchestrator slug>#<1-based position>". */
const RULE_REF = /^(?<slug>[a-z0-9-]+)#(?<position>\d+)$/u;
const MENTION = /^@/u;

/** A row id of `table` when `ref` is one, else null. */
const idOf = <T extends TableNames>(
  ctx: Ctx,
  table: T,
  ref: string
): Id<T> | null => ctx.db.normalizeId(table, ref);

const notFound = (what: string, ref: string, hint: string) =>
  handoffError("not_found", `No ${what} "${ref}". ${hint}`);

const owned = <T extends { organizationId: string }>(
  doc: T | null,
  organizationId: string
): T | null => (doc && doc.organizationId === organizationId ? doc : null);

export const resolveRole = async (
  ctx: Ctx,
  organizationId: string,
  ref: string
): Promise<Doc<"agentRoles">> => {
  const wanted = ref.trim().replace(MENTION, "").toLowerCase();
  const roles = await activeRoles(ctx, organizationId);
  const id = idOf(ctx, "agentRoles", ref.trim());
  const role =
    roles.find((row) => row.slug === wanted || row._id === id) ??
    roles.find((row) => row.name.toLowerCase() === wanted);
  if (!role) {
    throw notFound(
      "role",
      ref,
      `Roles: ${roles.map((row) => row.slug).join(", ") || "none"}.`
    );
  }
  return role;
};

export const resolveRoles = async (
  ctx: Ctx,
  organizationId: string,
  refs: readonly string[]
): Promise<Doc<"agentRoles">[]> => {
  const roles = await Promise.all(
    refs.map((ref) => resolveRole(ctx, organizationId, ref))
  );
  return [...new Map(roles.map((role) => [role._id, role])).values()];
};

export const resolveOrchestrator = async (
  ctx: Ctx,
  organizationId: string,
  ref: string
): Promise<Doc<"orchestrators">> => {
  const wanted = ref.trim().replace(MENTION, "").toLowerCase();
  if (wanted === "lead") {
    const lead = await findLead(ctx, organizationId);
    if (lead) {
      return lead;
    }
  }
  const docs = await activeOrchestrators(ctx, organizationId);
  const id = idOf(ctx, "orchestrators", ref.trim());
  const doc =
    docs.find((row) => row.slug === wanted || row._id === id) ??
    docs.find((row) => row.name.toLowerCase() === wanted);
  if (!doc) {
    throw notFound(
      "orchestrator",
      ref,
      `Orchestrators: ${docs.map((row) => row.slug).join(", ")}.`
    );
  }
  return doc;
};

export const workspaceRepos = async (
  ctx: Ctx,
  organizationId: string
): Promise<Doc<"repositories">[]> =>
  await ctx.db
    .query("repositories")
    .withIndex("by_organizationId_and_githubRepoId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_REPOSITORIES);

/** "owner/repo", the bare repo name when unique, or the id. */
export const resolveRepository = async (
  ctx: Ctx,
  organizationId: string,
  ref: string
): Promise<Doc<"repositories">> => {
  const id = idOf(ctx, "repositories", ref.trim());
  if (id) {
    const doc = owned(await ctx.db.get("repositories", id), organizationId);
    if (doc) {
      return doc;
    }
  }
  const wanted = ref.trim().toLowerCase();
  const repos = await workspaceRepos(ctx, organizationId);
  const exact = repos.find((row) => row.fullName.toLowerCase() === wanted);
  const byName = repos.filter((row) => row.name.toLowerCase() === wanted);
  const repo = exact ?? (byName.length === 1 ? byName[0] : undefined);
  if (!repo) {
    throw notFound(
      "repository",
      ref,
      `Repositories: ${repos.map((row) => row.fullName).join(", ") || "none"}.`
    );
  }
  return repo;
};

/** A rule by id, or "<orchestrator slug>#<position>" (1-based). */
export const resolveRule = async (
  ctx: Ctx,
  organizationId: string,
  ref: string
): Promise<{
  orchestrator: Doc<"orchestrators">;
  rule: Doc<"orchestratorRules">;
}> => {
  const match = RULE_REF.exec(ref.trim());
  if (match) {
    const orchestrator = await resolveOrchestrator(
      ctx,
      organizationId,
      match.groups?.slug ?? ""
    );
    const rules = await orchestratorRules(ctx, orchestrator._id);
    const rule = rules[Number(match.groups?.position) - 1];
    if (rule) {
      return { orchestrator, rule };
    }
  }
  const id = idOf(ctx, "orchestratorRules", ref.trim());
  const rule = id
    ? owned(await ctx.db.get("orchestratorRules", id), organizationId)
    : null;
  const orchestrator = rule
    ? owned(
        await ctx.db.get("orchestrators", rule.orchestratorId),
        organizationId
      )
    : null;
  if (!(rule && orchestrator) || orchestrator.archivedAt !== undefined) {
    throw notFound(
      "rule",
      ref,
      'Use the id from rules_list, or "<orchestrator>#<position>".'
    );
  }
  return { orchestrator, rule };
};

export const workspaceSources = async (
  ctx: Ctx,
  organizationId: string
): Promise<Doc<"signalSources">[]> =>
  await ctx.db
    .query("signalSources")
    .withIndex("by_organizationId_and_kind", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_SOURCES);

/** A signal source by id or name (case-insensitive). */
export const resolveSource = async (
  ctx: Ctx,
  organizationId: string,
  ref: string
): Promise<Doc<"signalSources">> => {
  const sources = await workspaceSources(ctx, organizationId);
  const id = idOf(ctx, "signalSources", ref.trim());
  const wanted = ref.trim().toLowerCase();
  const source =
    sources.find((row) => row._id === id) ??
    sources.find((row) => row.name.toLowerCase() === wanted);
  if (!source) {
    throw notFound(
      "signal source",
      ref,
      `Sources: ${sources.map((row) => row.name).join(", ") || "none"}.`
    );
  }
  return source;
};

export const resolveSignal = async (
  ctx: Ctx,
  organizationId: string,
  ref: string
): Promise<Doc<"signals">> => {
  const id = idOf(ctx, "signals", ref.trim());
  const doc = id
    ? owned(await ctx.db.get("signals", id), organizationId)
    : null;
  if (!doc) {
    throw notFound("signal", ref, "Use an id from signals_list.");
  }
  return doc;
};

/** A thread by key ("HND-12") or id. */
export const resolveThread = async (
  ctx: Ctx,
  organizationId: string,
  ref: string
): Promise<Doc<"threads">> => {
  const number = parseThreadKey(ref.trim());
  if (number !== null) {
    const doc = await ctx.db
      .query("threads")
      .withIndex("by_organizationId_and_number", (q) =>
        q.eq("organizationId", organizationId).eq("number", number)
      )
      .first();
    if (doc) {
      return doc;
    }
  }
  const id = idOf(ctx, "threads", ref.trim());
  const doc = id
    ? owned(await ctx.db.get("threads", id), organizationId)
    : null;
  if (!doc) {
    throw notFound("thread", ref, 'Use a key like "HND-12".');
  }
  return doc;
};

/** A workspace-shared MCP connection by provider id ("github") or id. */
export const resolveConnection = async (
  ctx: Ctx,
  organizationId: string,
  ref: string
): Promise<Doc<"integrationConnections">> => {
  const rows = await ctx.db
    .query("integrationConnections")
    .withIndex("by_organizationId_and_scope_and_integrationId", (q) =>
      q.eq("organizationId", organizationId).eq("scope", "workspace")
    )
    .take(MAX_CONNECTIONS);
  const id = idOf(ctx, "integrationConnections", ref.trim());
  const wanted = ref.trim().toLowerCase();
  const row =
    rows.find((item) => item._id === id) ??
    rows.find((item) => item.integrationId.toLowerCase() === wanted);
  if (!row) {
    throw notFound(
      "workspace MCP",
      ref,
      `Connected: ${rows.map((item) => item.integrationId).join(", ") || "none"}.`
    );
  }
  return row;
};
