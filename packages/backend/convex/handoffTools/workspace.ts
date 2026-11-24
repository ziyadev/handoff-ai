import { z } from "zod";
import { components } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { getIntegrationProvider } from "../integrationProviders";
import { setConnectionTools } from "../integrations";
import {
  capabilitiesFromPermissions,
  effectivePermissions,
} from "../permissions";
import { activeOrchestrators, activeRoles } from "../teamModel";
import { threadKey, WORKSPACE_RUN_AS } from "../threadModel";
import { readTool, writeTool } from "./define";
import {
  resolveConnection,
  resolveThread,
  workspaceRepos,
  workspaceSources,
} from "./refs";
import { mcpRef, threadRef } from "./schemas";

// Workspace-wide reads (the workspace, members, sessions, harness
// connections, MCPs) and the one MCP write: the workspace tool ceiling.

const MAX_SESSIONS = 50;
const DEFAULT_SESSIONS = 20;
const MAX_HARNESS_ROWS = 500;
const MAX_CONNECTIONS = 100;
const ERROR_PREVIEW = 200;

export const workspaceGet = readTool({
  name: "workspace_get",
  area: "workspace",
  title: "Get the workspace",
  description:
    "The workspace's name, your capabilities in it, and how many roles, orchestrators, repositories and signal sources it has.",
  capability: "member",
  input: z.object({}),
  read: async (ctx, scope) => {
    const { memberId } = scope;
    const access = memberId
      ? await ctx.runQuery(components.betterAuth.workspace.memberAccess, {
          organizationId: scope.organizationId,
          userId: memberId,
        })
      : null;
    const permissions = access
      ? effectivePermissions(access.role, access.dynamicRoles)
      : null;
    const [roles, orchestrators, repos, sources] = await Promise.all([
      activeRoles(ctx, scope.organizationId),
      activeOrchestrators(ctx, scope.organizationId),
      workspaceRepos(ctx, scope.organizationId),
      workspaceSources(ctx, scope.organizationId),
    ]);
    return {
      name: access?.organization.name ?? null,
      yourCapabilities: permissions
        ? capabilitiesFromPermissions(permissions)
        : null,
      counts: {
        roles: roles.length,
        orchestrators: orchestrators.length,
        repositories: repos.length,
        signalSources: sources.length,
      },
    };
  },
});

export const membersList = readTool({
  name: "members_list",
  area: "members",
  title: "List workspace members",
  description: "Members of the workspace: name, email and role (read-only).",
  capability: "member",
  input: z.object({}),
  read: async (ctx, scope) => {
    const rows = await ctx.runQuery(
      components.betterAuth.workspace.listMembers,
      { organizationId: scope.organizationId }
    );
    return {
      members: rows.map((row) => ({
        name: row.name,
        email: row.email,
        role: row.role,
      })),
    };
  },
});

const sessionRow = (session: Doc<"sessions">) => ({
  id: session._id,
  agent: session.agentKey,
  harness: session.harnessId,
  model: session.modelId,
  state: session.state,
  driver: session.driver.kind,
  branch: session.branch ?? null,
  prUrl: session.prUrl ?? null,
  costUsd: session.costUsd,
  startedAt: session.startedAt,
  endedAt: session.endedAt ?? null,
  error: session.error?.slice(0, ERROR_PREVIEW) ?? null,
});

export const sessionsList = readTool({
  name: "sessions_list",
  area: "sessions",
  title: "List worker sessions",
  description:
    "Harness runs of workers, for one thread or the whole workspace (latest first): agent, harness, model, state, branch, PR. No transcripts.",
  capability: "member",
  input: z.object({
    thread: threadRef.optional(),
    limit: z.number().int().min(1).max(MAX_SESSIONS).optional(),
  }),
  read: async (ctx, scope, input) => {
    const limit = input.limit ?? DEFAULT_SESSIONS;
    if (input.thread) {
      const thread = await resolveThread(
        ctx,
        scope.organizationId,
        input.thread
      );
      const rows = await ctx.db
        .query("sessions")
        .withIndex("by_threadId_and_agentKey", (q) =>
          q.eq("threadId", thread._id)
        )
        .take(MAX_SESSIONS);
      return {
        thread: threadKey(thread.number),
        sessions: rows
          .sort((a, b) => b.startedAt - a.startedAt)
          .slice(0, limit)
          .map(sessionRow),
      };
    }
    const rows = await ctx.db
      .query("sessions")
      .withIndex("by_organizationId_and_updatedAt", (q) =>
        q.eq("organizationId", scope.organizationId)
      )
      .order("desc")
      .take(limit);
    return {
      sessions: await Promise.all(
        rows.map(async (row) => {
          const thread = await ctx.db.get("threads", row.threadId);
          return {
            thread: thread ? threadKey(thread.number) : null,
            ...sessionRow(row),
          };
        })
      ),
    };
  },
});

export const harnessesList = readTool({
  name: "harnesses_list",
  area: "harnesses",
  title: "List harness connections",
  description:
    "The workspace's coding harness connections (Claude Agent, Copilot, Cursor; one per harness, used by every run), their status and who connected each. No tokens.",
  capability: "member",
  input: z.object({}),
  read: async (ctx, scope) => {
    const [rows, members] = await Promise.all([
      ctx.db
        .query("harnessConnections")
        .withIndex("by_organizationId_and_userId_and_harnessId", (q) =>
          q
            .eq("organizationId", scope.organizationId)
            .eq("userId", WORKSPACE_RUN_AS)
        )
        .take(MAX_HARNESS_ROWS),
      ctx.runQuery(components.betterAuth.workspace.listMembers, {
        organizationId: scope.organizationId,
      }),
    ]);
    const names = new Map(members.map((row) => [row.userId, row.name]));
    return {
      connections: rows.map((row) => ({
        harness: row.harnessId,
        status: row.status,
        health: row.health,
        ...(row.needsReconnect ? { needsReconnect: true } : {}),
        connectedBy: row.addedByUserId
          ? (names.get(row.addedByUserId) ?? "A former member")
          : null,
      })),
    };
  },
});

export const mcpsList = readTool({
  name: "mcps_list",
  area: "mcps",
  title: "List workspace MCPs",
  description:
    "MCP servers shared with the workspace: provider, account, health, tool counts and how many tools are turned off.",
  capability: "member",
  input: z.object({}),
  read: async (ctx, scope) => {
    const rows = await ctx.db
      .query("integrationConnections")
      .withIndex("by_organizationId_and_scope_and_integrationId", (q) =>
        q.eq("organizationId", scope.organizationId).eq("scope", "workspace")
      )
      .take(MAX_CONNECTIONS);
    return {
      mcps: rows.map((row) => ({
        mcp: row.integrationId,
        name:
          getIntegrationProvider(row.integrationId)?.name ?? row.integrationId,
        account: row.account.name,
        health: row.health,
        toolCount: row.toolCount ?? null,
        readOnlyCount: row.readOnlyCount ?? null,
        disabledTools: row.disabledTools.length,
        toolsError: row.toolsError ?? null,
      })),
    };
  },
});

export const mcpsTools = readTool({
  name: "mcps_tools",
  area: "mcps",
  title: "List an MCP's tools",
  description:
    "The tools a workspace MCP server offers: read-only or write, and whether the workspace has them turned on.",
  capability: "member",
  input: z.object({ mcp: mcpRef }),
  read: async (ctx, scope, input) => {
    const connection = await resolveConnection(
      ctx,
      scope.organizationId,
      input.mcp
    );
    const cache = await ctx.db
      .query("integrationToolCache")
      .withIndex("by_connectionId", (q) => q.eq("connectionId", connection._id))
      .first();
    const disabled = new Set(connection.disabledTools);
    return {
      mcp: connection.integrationId,
      fetchedAt: cache?.fetchedAt ?? null,
      tools: (cache?.tools ?? []).map((tool) => ({
        name: tool.name,
        readOnly: tool.readOnly ?? null,
        enabled: !disabled.has(tool.name),
      })),
    };
  },
});

const setToolsInput = z.object({
  mcp: mcpRef,
  tools: z.array(z.string().min(1)).min(1).max(200),
  enabled: z.boolean(),
});

export const mcpsSetToolsEnabled = writeTool({
  name: "mcps_set_tools_enabled",
  area: "mcps",
  title: "Turn MCP tools on or off for the workspace",
  description:
    "Turn tools of a workspace MCP on or off. Off is a ceiling: no orchestrator or role can use them.",
  capability: "integration:manage",
  backs: ["integrations:setToolsEnabled"],
  idempotent: true,
  input: setToolsInput,
  preview: async (ctx, scope, input) => {
    const connection = await resolveConnection(
      ctx,
      scope.organizationId,
      input.mcp
    );
    const changed = new Set(input.tools);
    const others = connection.disabledTools.filter(
      (name) => !changed.has(name)
    );
    const next = input.enabled ? others : [...others, ...changed];
    return {
      target: {
        kind: "mcp",
        ref: connection.integrationId,
        label: connection.integrationId,
      },
      summary: `Turn ${input.enabled ? "on" : "off"} ${input.tools.length} ${connection.integrationId} tool(s) for the workspace`,
      before: { disabledTools: connection.disabledTools },
      after: { disabledTools: [...new Set(next)] },
    };
  },
  apply: async (ctx, scope, input) => {
    const connection = await resolveConnection(
      ctx,
      scope.organizationId,
      input.mcp
    );
    await setConnectionTools(ctx, connection, input.tools, input.enabled);
    return { mcp: connection.integrationId, enabled: input.enabled };
  },
});

export const WORKSPACE_TOOLS = [workspaceGet, membersList];
export const SESSION_TOOLS = [sessionsList];
export const HARNESS_TOOLS = [harnessesList];
export const MCP_TOOLS = [mcpsList, mcpsTools, mcpsSetToolsEnabled];
