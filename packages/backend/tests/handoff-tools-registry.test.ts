import { describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ConvexError } from "convex/values";

// Keeps the Handoff tool registry from going stale
// (docs/handoff-mcp-design.md, "Keeping it from going stale"): every public
// mutation/action of an admin module is backed by a tool or excluded with a
// reason, every module with public writes is classified, the tools follow
// the naming/annotation rules, and the doc's table is the generated one.

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => {
    throw new ConvexError("No active workspace.");
  },
  requirePermission: () => {
    throw new ConvexError("No active workspace.");
  },
}));

const { HANDOFF_TOOLS, EXCLUDED } = await import(
  "../convex/handoffTools/index"
);
const { withToolTable } = await import("../convex/handoffTools/table");

const CONVEX_DIR = fileURLToPath(new URL("../convex/", import.meta.url));
const DOC = fileURLToPath(
  new URL("../../../docs/handoff-mcp-design.md", import.meta.url)
);

/** Modules that hold workspace administration (their public writes need a tool or a reason). */
const ADMIN_MODULES = [
  "agentFiles",
  "agentMemories",
  "askFirstLists",
  "agentRoles",
  "orchestrators",
  "orgChart",
  "orchestratorMemory",
  "repositories",
  "repoPrep",
  "signalSources",
  "signals",
  "integrations",
  "integrationTools",
  "harnesses",
  "threads",
  "sessions",
  "sessionQueue",
  "workspaces",
  "githubApp",
  "inbox",
  "threadAssign",
  "memberProfiles",
  "routines",
  "orchestratorMemory",
  "skills",
  "teamTemplates",
  "teamDraft",
] as const;

/** Modules with public writes that aren't workspace administration. */
const NON_ADMIN_MODULES: Record<string, string> = {
  approvalRestart:
    "A person's Try again on an approval the app closed on; only a person answers approvals, never an agent.",
  activity:
    "A person's Undo on the Activity timeline of what agents changed; never something an agent may trigger.",
  routineWhen:
    'Reads a person\'s "When…" sentence into a preview while they write a routine; saves nothing (agents use create_routine).',
  routineFiles:
    "Undo of a file an agent moved in a folder routine: a person's click in the routine's Activity, on their own computer.",
  apiTokens:
    "The signed-in member's own MCP API tokens; create returns a secret (shown once).",
  artifacts:
    "People's own entries in agent-made forms and edits to agent-made tables; agents use create_artifact and friends.",
  appGallery:
    "A person picking a starter app under Apps (Start from a template); agents use create_app with template.",
  appIntegrations:
    "An open app reading its live integration sources with the viewer's own connection (read-only tools only); agents call integrations directly.",
  databases:
    "A person connecting a database on their own computer (its password goes to that computer only) and choosing how often an app reads it; agents read through list_databases, read_database_schema and query_database, never connect.",
  appLifecycle:
    "A person managing an app from the Apps grid or its menu: rename, change icon, duplicate, archive, restore and delete (with confirmation and Undo). Agents have no tool that deletes or archives an app.",
  apps: "A person using an agent-made app: removing records and pressing its agent buttons (people's clicks); agents use create_app and friends.",
  attachments:
    "Uploading files the member then sends with their own thread messages.",
  agentMarks:
    "Draws an avatar for the picker and stores nothing; saving it goes through roles and orchestrators.",
  askForms:
    "A person answers an agent's form of questions as their own reply (like typing it in the thread).",
  avatars: "The signed-in user's own profile picture.",
  customerInbox:
    "The person's own view of customer conversations (read state, drafting on or off, check now, disconnect); agents use the customer inbox tools, never these.",
  customerInboxSync:
    "Connecting a customer inbox account (pasted tokens, Gmail sign-in); credentials never go through MCP or an agent.",
  browser:
    "The desktop app's web browser window on this computer (open it to log in); agents browse through their own browser MCP server, not Handoff tools.",
  desktopApps:
    "Stop, turn back on and the computer's permission settings for agents using apps on this computer: a person's clicks, never an agent's.",
  computerActions:
    "A person's click on an agent's \"do this on my computer\" button, run on their own computer after their yes; never something an agent may trigger.",
  chats:
    "The signed-in member's own Home chats with the orchestrator; tasks go through the thread tools.",
  workspaceLogo: "Looks up the workspace's own logo on the web.",
  llmGateway:
    "Signing the desktop app's local runtime in to an AI subscription (browser OAuth, API keys); secrets never go through MCP.",
  aiAccounts:
    'A person\'s "Use for Handoff" choice in Settings > AI accounts on the desktop app: which signed-in AI account the orchestrators think with; a setting of this computer, not something agents do.',
  preferences: "The signed-in user's own UI preferences.",
  phone:
    "Pairing and removing the signed-in user's own phones (Handoff on your phone, desktop only); never an agent's to do.",
  desktopNotify:
    "Claims the signed-in user's own queued desktop notifications (a browser tab).",
  nav: "The signed-in user's own read marks and sidebar pins.",
  onboarding:
    "The desktop app's first run: the signed-in user's own name, email, kind of work (its starter team) and favourite agent.",
  orchestratorStop:
    "The composer's Stop button: a person ends the orchestrator's reply in progress (an agent stops its own turn by ending it).",
  threadPresence: "Typing indicator heartbeats (ephemeral UI state).",
  usage:
    "A person's click on the usage meter's limit alert: moves the leads off a login that hit its plan limit to another one they signed in to.",
  threadNumbers:
    "Reserves the number of the task the member is about to start (threads.create takes it).",
};

const PUBLIC_WRITE = /export const \w+ = (?:mutation|action)\(/u;
const PUBLIC_WRITE_NAMES =
  /export const (?<name>\w+) = (?:mutation|action)\(/gu;
const TOOL_NAME = /^[a-z]+_[a-z_]+$/u;
const DESCRIPTION_MAX = 200;

interface Registered {
  isAction?: boolean;
  isMutation?: boolean;
  isPublic?: boolean;
}

const publicWrites = async (module: string): Promise<string[]> => {
  const exports = (await import(`../convex/${module}`)) as Record<
    string,
    unknown
  >;
  return Object.entries(exports)
    .filter(([, value]) => {
      const fn = value as Registered | null;
      return (
        typeof fn === "function" &&
        fn.isPublic === true &&
        (fn.isMutation === true || fn.isAction === true)
      );
    })
    .map(([name]) => `${module}:${name}`);
};

/**
 * Public writes of a module: registered functions with the Convex flags,
 * plus a source scan (workspaces.ts is mocked in bun tests, so its imported
 * exports aren't the registered functions).
 */
const publicWritesOf = async (module: string): Promise<string[]> => {
  const source = readFileSync(`${CONVEX_DIR}${module}.ts`, "utf8");
  const scanned = [...source.matchAll(PUBLIC_WRITE_NAMES)].map(
    (match) => `${module}:${match.groups?.name}`
  );
  return [...new Set([...(await publicWrites(module)), ...scanned])];
};

const backed = new Set(HANDOFF_TOOLS.flatMap((tool) => tool.backs));

describe("handoff tool registry", () => {
  test("every admin public write has a tool or an exclusion reason", async () => {
    const missing: string[] = [];
    const all: string[] = [];
    for (const module of ADMIN_MODULES) {
      // biome-ignore lint/performance/noAwaitInLoops: a handful of imports.
      const names = await publicWritesOf(module);
      all.push(...names);
      missing.push(
        ...names.filter((name) => !(backed.has(name) || name in EXCLUDED))
      );
    }
    expect(missing).toEqual([]);
    // No stale entries: everything backed or excluded still exists.
    const known = new Set(all);
    const stale = [...backed, ...Object.keys(EXCLUDED)].filter(
      (name) => !known.has(name)
    );
    expect(stale).toEqual([]);
    for (const [name, reason] of Object.entries(EXCLUDED)) {
      expect({ name, reason: reason.length > 10 }).toEqual({
        name,
        reason: true,
      });
    }
  });

  test("every module with public writes is classified", () => {
    const unclassified = readdirSync(CONVEX_DIR)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
      .map((file) => file.slice(0, -".ts".length))
      .filter((module) =>
        PUBLIC_WRITE.test(readFileSync(`${CONVEX_DIR}${module}.ts`, "utf8"))
      )
      .filter(
        (module) =>
          !(
            (ADMIN_MODULES as readonly string[]).includes(module) ||
            module in NON_ADMIN_MODULES
          )
      );
    expect(unclassified).toEqual([]);
  });

  test("names, annotations, approvals and descriptions follow the rules", () => {
    const names = HANDOFF_TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const tool of HANDOFF_TOOLS) {
      const problems: string[] = [];
      if (!TOOL_NAME.test(tool.name)) {
        problems.push("name");
      }
      if (!tool.name.startsWith(`${tool.area}_`)) {
        problems.push("area prefix");
      }
      if (tool.description.length > DESCRIPTION_MAX) {
        problems.push("description length");
      }
      const isWrite = tool.kind !== "read";
      if (isWrite === tool.annotations.readOnlyHint) {
        problems.push("readOnlyHint");
      }
      if (isWrite && !tool.preview) {
        problems.push("preview");
      }
      if (!isWrite && tool.backs.length > 0) {
        problems.push("a read backs a write");
      }
      if (tool.annotations.destructiveHint && tool.approval !== "always-ask") {
        problems.push("destructive without always-ask");
      }
      expect({ tool: tool.name, problems }).toEqual({
        tool: tool.name,
        problems: [],
      });
    }
  });

  test("the design doc's tool table is the generated one", () => {
    const doc = readFileSync(DOC, "utf8");
    expect(withToolTable(doc, HANDOFF_TOOLS)).toBe(doc);
  });
});
