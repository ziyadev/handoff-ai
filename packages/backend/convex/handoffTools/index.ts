import { handoffError } from "./actor";
import { DEPARTMENT_TOOLS } from "./departments";
import { MARKETPLACE_SKILL_TOOLS } from "./marketplaceSkills";
import { MEMORY_TOOLS, SKILL_TOOLS } from "./memory";
import { ORCHESTRATOR_TOOLS } from "./orchestrators";
import { REPO_TOOLS } from "./repositories";
import { ROLE_TOOLS } from "./roles";
import { RULE_TOOLS } from "./rules";
import { SOURCE_TOOLS } from "./signalSources";
import { SIGNAL_TOOLS } from "./signals";
import { THREAD_PLANNING_TOOLS } from "./threadPlanning";
import { THREAD_TOOLS } from "./threads";
import type { AnyHandoffTool } from "./types";
import { WORKER_TOOLS } from "./worker";
import {
  HARNESS_TOOLS,
  MCP_TOOLS,
  SESSION_TOOLS,
  WORKSPACE_TOOLS,
} from "./workspace";

// The Handoff tool registry (docs/handoff-mcp-design.md). Order is fixed
// (areas, then reads before writes) so tools/list output is stable for
// prompt caching. tests/handoff-tools-registry.test.ts checks that every
// public mutation/action of the admin modules is backed by a tool here or
// listed in EXCLUDED with a reason; `bun run tools:list` regenerates the
// design doc's table from this list.

export const HANDOFF_TOOLS: readonly AnyHandoffTool[] = [
  ...WORKSPACE_TOOLS,
  ...ROLE_TOOLS,
  ...REPO_TOOLS,
  ...ORCHESTRATOR_TOOLS,
  ...DEPARTMENT_TOOLS,
  ...RULE_TOOLS,
  ...SOURCE_TOOLS,
  ...SIGNAL_TOOLS,
  ...THREAD_TOOLS,
  ...THREAD_PLANNING_TOOLS,
  ...SESSION_TOOLS,
  ...HARNESS_TOOLS,
  ...MCP_TOOLS,
  ...MEMORY_TOOLS,
  ...SKILL_TOOLS,
  ...MARKETPLACE_SKILL_TOOLS,
];

/**
 * Registry reads a worker's session token may call too (surface "worker"):
 * searching and reading past threads. Listed after WORKER_TOOLS.
 */
export const WORKER_READ_TOOLS: readonly AnyHandoffTool[] =
  HANDOFF_TOOLS.filter((tool) => tool.surfaces.includes("worker"));
export const WORKER_READ_TOOL_NAMES = WORKER_READ_TOOLS.map(
  (tool) => tool.name
);

// Worker tools (worker.ts) resolve by name too, but aren't in HANDOFF_TOOLS:
// they're a harness run's own reporting, not workspace administration.
const BY_NAME = new Map(
  [...HANDOFF_TOOLS, ...WORKER_TOOLS].map((tool) => [tool.name, tool])
);

export const toolByName = (name: string): AnyHandoffTool | undefined =>
  BY_NAME.get(name);

/** How a member token reaches a tool over MCP (null: not an MCP tool). */
export type McpToolAccess = "read" | "write" | "app";

/**
 * `read`: any member token. `write`: a read-and-write token. `app`: never
 * over MCP (always-ask tools need a person in the Handoff UI).
 */
export const mcpAccessOf = (tool: AnyHandoffTool): McpToolAccess | null => {
  if (!tool.surfaces.includes("mcp")) {
    return null;
  }
  if (tool.kind === "read") {
    return "read";
  }
  return tool.approval === "always-ask" ? "app" : "write";
};

export const requireTool = (name: string): AnyHandoffTool => {
  const tool = BY_NAME.get(name);
  if (!tool) {
    throw handoffError("not_found", `Unknown Handoff tool "${name}".`);
  }
  return tool;
};

const SECRET =
  "Takes or returns a secret in plain text: values would pass through model context and logs (and several flows need a browser).";
const IDENTITY =
  "Workspace identity or irreversible change with no agent use case.";
const PRIVILEGE =
  "Member or permission change: privilege escalation, the top prompt-injection target; a model can't judge it.";
const HUMAN_LOOP =
  "Human-in-the-loop by definition: an agent must not answer approvals or drive sessions as a person.";
const CASCADE =
  "Destructive disconnect or removal that cascades; candidate for a v2 always-ask tool.";
const GITHUB_UI = "GitHub App install flow: runs in the GitHub UI.";
const PER_USER = "Per-user UI state, not workspace configuration.";
const ROUTINES_UI =
  "Routines run on their owner's Claude subscription: people create and drive them from the Routines page (UI-only in v1).";

/**
 * Admin public mutations/actions that deliberately have no tool, with the
 * reason (`module:function` -> reason). The registry test fails on any
 * other public write without a tool.
 */
const SKILLS_UI =
  "The Skills marketplace page: browsing and installing third-party skills from skills.sh is a person's choice in the app.";

const BRAIN_UI =
  "An agent's own files (AGENT.md, MEMORY.md, USER.md, skills): agents change theirs with the read/write/edit/delete_agent_file tools; these are the Brain tab's, for people.";

const MEMORY_UI =
  "What an agent remembers, on its page: agents keep theirs with the remember and forget tools; these are for people.";

export const EXCLUDED: Readonly<Record<string, string>> = {
  "agentMemories:add": MEMORY_UI,
  "agentMemories:edit": MEMORY_UI,
  "agentMemories:forget": MEMORY_UI,
  "agentFiles:write": BRAIN_UI,
  "agentFiles:remove": BRAIN_UI,
  "agentFiles:undo": BRAIN_UI,
  "agentFiles:addSkill": BRAIN_UI,
  "agentFiles:teach": BRAIN_UI,
  "agentRoles:setDesktopApps":
    "Only a person may let an agent use the apps on their computer (docs/desktop.md); no agent may turn it on for itself or another.",
  "teamTemplates:apply":
    "A person's one-click starter team on the Agents page; agents add or change roles one at a time with the role tools.",
  "teamTemplates:createFromTemplate":
    "A person's one-click team from the gallery; agents create orchestrators and roles with the workspace tools.",
  "teamDraft:create":
    "Creates the team a person drafted and edited in the New team dialog; agents create orchestrators and roles with the workspace tools.",
  "teamDraft:addAgent":
    "The New agent dialog's three-field shortcut; agents add roles with roles_create.",
  "teamDraft:draft":
    "Drafts a team for a person to edit in the New team dialog; stores nothing.",
  "teamDraft:writeInstructions":
    "Drafts an agent's instructions for a person to edit in the New agent dialog; stores nothing.",
  "skills:search": SKILLS_UI,
  "skills:browse": SKILLS_UI,
  "skills:preview": SKILLS_UI,
  "skills:describe": SKILLS_UI,
  "skills:setTargets": SKILLS_UI,
  "skills:uninstall": SKILLS_UI,
  "repositories:setSecret": SECRET,
  "repositories:removeSecret": SECRET,
  "signalSources:setSigningSecret": SECRET,
  "signalSources:rotateSecret": SECRET,
  "signalSources:revealSecret": SECRET,
  "signalSources:connectPosthog": SECRET,
  "signalSources:connectPosthogWithIntegration": SECRET,
  "signalSources:posthogProjectOptions": SECRET,
  "signalSources:connectVercel": SECRET,
  "signalSources:connectLinear": SECRET,
  "harnesses:connectWithToken": SECRET,
  "harnesses:startLogin": SECRET,
  "harnesses:submitClaudeCode": SECRET,
  "harnesses:cancelLogin": SECRET,
  "harnesses:testConnection":
    "Sends a real prompt on the workspace's harness plan; run it from Settings > Harnesses.",
  "harnesses:refreshConnections":
    "Re-checks the workspace's harness logins with the runtime; UI-driven.",
  "integrations:startAuthorization": SECRET,
  "integrations:cancelAuthRequest": SECRET,
  "integrationTools:refreshTools":
    "Re-discovers an MCP server's tools with stored credentials (personal ones too); UI-driven.",
  "workspaces:generateIconUploadUrl": IDENTITY,
  "workspaces:saveIcon": IDENTITY,
  "workspaces:removeIcon": IDENTITY,
  "workspaces:ensureDefault": IDENTITY,
  "orchestrators:ensureDefaults":
    "Seeds the default team on first visit; no agent use case.",
  "threads:resolveApproval": HUMAN_LOOP,
  "threads:sendMessage": HUMAN_LOOP,
  "threads:sendMessages": HUMAN_LOOP,
  "askFirstLists:set":
    "The Ask me first list is what people make agents ask them about; an agent must never change it.",
  "threads:setPermissionMode":
    "A thread's permission mode is what people allow its orchestrators; an agent must never change its own.",
  "threads:setPriority":
    "Priority is set by people (signals only seed it from severity); orchestrators must not reprioritise work.",
  "threads:addLink":
    "Per-thread edit made by people in the thread; orchestrators have their own `link` tool.",
  "threads:removeLink":
    "Per-thread edit made by people in the thread; orchestrators have their own `link` tool.",
  "threads:restoreLink":
    "Per-thread edit made by people in the thread; orchestrators have their own `link` tool.",
  "sessions:handBack": HUMAN_LOOP,
  "sessionQueue:send": HUMAN_LOOP,
  "sessionQueue:cancel": HUMAN_LOOP,
  "sessions:stop": HUMAN_LOOP,
  "sessions:suspend": HUMAN_LOOP,
  "sessions:resume": HUMAN_LOOP,
  "sessions:startRemoteControl": HUMAN_LOOP,
  "sessions:stopRemoteControl": HUMAN_LOOP,
  "repositories:remove": CASCADE,
  "repositories:disconnectInstallation": CASCADE,
  "integrations:disconnect": CASCADE,
  "signalSources:remove": CASCADE,
  "harnesses:disconnect": CASCADE,
  "harnesses:setDefaultModel":
    "Changes the workspace's default harness model (harness:manage); set from Settings > Harnesses.",
  "githubApp:startInstall": GITHUB_UI,
  "repositories:addLocal":
    "Desktop app only: adds a folder on the person's computer (a path they pick, maybe running git init there); people add folders from Settings > Connections.",
  "repositories:pickLocalFolder":
    "Desktop app only: opens the native folder dialog for Add a folder's Browse button; the lead's own add_folder tool covers threads.",
  "repositories:openLocalFolder":
    "Desktop app only: shows a folder in the person's file manager (Open folder on a task or session); a window on their screen, nothing for an agent to do.",
  "githubApp:addRepositories": GITHUB_UI,
  "githubApp:listAvailable": GITHUB_UI,
  "githubApp:refreshRepositories":
    "Background refresh of GitHub metadata the Repositories page runs on open; nothing for an agent to decide.",
  "memberProfiles:upsert":
    "A member's ownership, capacity and availability: edited by that member (or a member:manage holder) in Settings; routing input agents read, never write.",
  "memberProfiles:noteTimezone":
    "The app reports the zone it runs in, kept on the member's own profile when they never set one; nothing for an agent to decide.",
  "inbox:markRead": PER_USER,
  "inbox:markUnread": PER_USER,
  "inbox:markAllRead": PER_USER,
  "inbox:markThreadRead": PER_USER,
  "inbox:archive": PER_USER,
  "inbox:unarchive": PER_USER,
  "routines:create": ROUTINES_UI,
  "routines:update": ROUTINES_UI,
  "routines:setEnabled": ROUTINES_UI,
  "routines:takeOver": ROUTINES_UI,
  "routines:remove": ROUTINES_UI,
  "orchestratorMemory:improveNow":
    "Runs a paid model call over recent threads from the Memory tab; in a thread the orchestrator improves itself with the memory tools.",
  "routines:runNow": ROUTINES_UI,
};

/** Member and permission writes go through Better Auth's own endpoints (no Convex function). */
export const EXCLUDED_AREAS: Readonly<Record<string, string>> = {
  "member roles, removal, invites, permission matrix": PRIVILEGE,
};
