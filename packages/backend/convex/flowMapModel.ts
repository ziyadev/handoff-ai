import type { Infer } from "convex/values";
import { v } from "convex/values";
import { browserToolOf } from "./browserModel";
import { getIntegrationProvider } from "./integrationProviders";

// The flow map (flowMap.ts, web components/flow): who handed what to whom in
// a task, drawn left to right as You → Handoff → its helpers, each with the
// tools it really used, its status and what it handed back. Built only from
// records of what happened (thread agents, delegation / hand-off / report
// activities, approvals, sessions and their tool calls, finished and live
// turn steps), never from what an agent says it will do. For routines and
// teams the same map previews the planned flow from their saved setup.
// Pure module: the web app imports it to merge the live steps in.

// ---- Shape --------------------------------------------------------------------

export const FLOW_STATUSES = [
  "planned",
  "waiting",
  "working",
  "needs-you",
  "done",
  "failed",
  "paused",
] as const;
export type FlowStatus = (typeof FLOW_STATUSES)[number];
export const flowStatusValidator = v.union(
  v.literal("planned"),
  v.literal("waiting"),
  v.literal("working"),
  v.literal("needs-you"),
  v.literal("done"),
  v.literal("failed"),
  v.literal("paused")
);

/**
 * `person`: you. `start`: what starts a routine. `lead`: Handoff (the team
 * that got the task). `team`: a team it handed part of the work to.
 * `helper`: a helper agent. `tool`: a tool the lead used on its own (only on
 * a task with no helpers). `other-task`: a team that took work into its own
 * task, or the one this task came from.
 */
export const flowNodeKindValidator = v.union(
  v.literal("person"),
  v.literal("start"),
  v.literal("lead"),
  v.literal("team"),
  v.literal("helper"),
  v.literal("tool"),
  v.literal("other-task")
);
export type FlowNodeKind = Infer<typeof flowNodeKindValidator>;

export const flowToolKindValidator = v.union(
  v.literal("browser"),
  v.literal("files"),
  v.literal("app"),
  v.literal("service"),
  v.literal("code"),
  v.literal("commands"),
  v.literal("search"),
  v.literal("computer")
);
export type FlowToolKind = Infer<typeof flowToolKindValidator>;

export const flowToolValidator = v.object({
  kind: flowToolKindValidator,
  label: v.string(),
  /** Calls counted (live and finished runs); absent on planned tools. */
  uses: v.optional(v.number()),
  /** Sites opened, files touched...: a short line for the tooltip. */
  detail: v.optional(v.string()),
});
export type FlowTool = Infer<typeof flowToolValidator>;

export const flowNodeValidator = v.object({
  id: v.string(),
  kind: flowNodeKindValidator,
  name: v.string(),
  /** Its job in plain words ("Builds and fixes code"). */
  job: v.optional(v.string()),
  status: flowStatusValidator,
  /** What it is doing right now ("Opening the browser"). */
  activity: v.optional(v.string()),
  tools: v.array(flowToolValidator),
  /** What it handed back (its report or update), clipped. */
  handedBack: v.optional(v.string()),
  /** A question or approval waiting on you, clipped. */
  waitingOn: v.optional(v.string()),
  /** Thread agent key (lead, team, helper nodes). */
  agentKey: v.optional(v.string()),
  agentKind: v.optional(
    v.union(v.literal("orchestrator"), v.literal("worker"))
  ),
  /** A helper's latest run (its steps and messages open from the node). */
  sessionId: v.optional(v.id("sessions")),
  harnessId: v.optional(v.string()),
  /** `other-task`: the task it works in ("HND-12"). */
  threadKey: v.optional(v.string()),
  startedAt: v.optional(v.number()),
  endedAt: v.optional(v.number()),
});
export type FlowNode = Infer<typeof flowNodeValidator>;

export const flowEdgeValidator = v.object({
  id: v.string(),
  from: v.string(),
  to: v.string(),
  /** What was handed over, clipped ("Fix the checkout total"). */
  label: v.optional(v.string()),
  status: v.union(
    v.literal("planned"),
    v.literal("active"),
    v.literal("done"),
    v.literal("failed")
  ),
  at: v.optional(v.number()),
});
export type FlowEdge = Infer<typeof flowEdgeValidator>;

export const flowGraphValidator = v.object({
  /** `live`: what happened in a task. `plan`: a routine's or team's setup. */
  mode: v.union(v.literal("live"), v.literal("plan")),
  nodes: v.array(flowNodeValidator),
  edges: v.array(flowEdgeValidator),
});
export type FlowGraph = Infer<typeof flowGraphValidator>;

// ---- Limits ---------------------------------------------------------------------

/** Thread agents read per task (the lead, its teams and helpers). */
export const FLOW_AGENTS_MAX = 64;
/** Activities of each kind read per task (newest). */
export const FLOW_ACTIVITIES_MAX = 80;
/** Finished turns read for the tools the lead and its teams used (newest). */
export const FLOW_TURNS_MAX = 40;
/** A helper's newest transcript items read for its tools. */
export const FLOW_SESSION_ITEMS_MAX = 150;
/** Hand-offs into other tasks read per task. */
export const FLOW_HANDOFFS_MAX = 20;
/** Helpers shown for one team in a plan. */
export const FLOW_PLAN_ROLES_MAX = 12;
/** Sub-teams shown under a team in a plan. */
export const FLOW_PLAN_TEAMS_MAX = 8;
export const FLOW_LABEL_MAX = 90;
export const FLOW_SUMMARY_MAX = 220;
const TOOL_DETAIL_MAX = 120;
const TOOL_SITES_MAX = 3;

const WHITESPACE = /\s+/gu;
const ELLIPSIS = "…";

/** One line, at most `max` characters ("…" at the cut). */
/** A Markdown link, `[label](target)`: the card shows only its label. */
const MD_LINK = /\[(?<label>[^\]]*)\]\([^)]*(?:\)|$)/gu;

export const clipFlow = (text: string, max: number): string => {
  const flat = text
    .replace(MD_LINK, "$<label>")
    .replace(WHITESPACE, " ")
    .trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}${ELLIPSIS}`;
};

// ---- Tools ------------------------------------------------------------------------

const APP_TOOLS = new Set([
  "create_app",
  "update_app",
  "write_app_records",
  "list_app_templates",
  "create_artifact",
  "update_artifact",
  "read_artifact",
  "query_artifact_rows",
  "list_databases",
  "read_database_schema",
  "query_database",
]);
const FILE_TOOLS = new Set([
  "write_file",
  "edit_file",
  "delete_file",
  "move_file",
  "read_file",
  "find_folder",
  "add_folder",
  // Claude Code and other agent CLIs.
  "Read",
  "Write",
  "Edit",
  "MultiEdit",
  "Glob",
  "Grep",
  "LS",
  "NotebookEdit",
  "read_many_files",
  "write_to_file",
  "replace",
]);
const CODE_TOOLS = new Set([
  "open_pull_request",
  "merge_pull_request",
  "update_branch",
  "read_diff",
  "read_ci_failures",
  "read_pr_feedback",
  "continue_branch",
]);
const COMMAND_TOOLS = new Set([
  "Bash",
  "BashOutput",
  "run_shell_command",
  "shell",
  "terminal",
]);
const SEARCH_TOOLS = new Set([
  "WebFetch",
  "WebSearch",
  "web_fetch",
  "google_web_search",
]);
/** MCP servers that are Handoff's own (coordination, not a tool people see). */
const OWN_SERVERS = new Set(["handoff", "browser", "desktop"]);
const MCP_TOOL = /^mcp__(?<server>[^_][\w-]*?)__(?<tool>.+)$/u;
const SERVER_WORDS = /[-_]+/gu;

const LABEL: Record<Exclude<FlowToolKind, "service">, string> = {
  browser: "Browser",
  files: "Files",
  app: "Apps",
  code: "Code",
  commands: "Commands",
  search: "Web search",
  computer: "Apps on your computer",
};

const serviceName = (server: string): string => {
  const known = getIntegrationProvider(server.toLowerCase());
  if (known) {
    return known.name;
  }
  const words = server.replace(SERVER_WORDS, " ").trim();
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : server;
};

/**
 * The tool a call used, as people name it, or undefined for the agents' own
 * coordination (handing work out, waiting, writing to you, planning).
 */
export const classifyTool = (
  name: string
): Pick<FlowTool, "kind" | "label"> | undefined => {
  if (browserToolOf(name)) {
    return { kind: "browser", label: LABEL.browser };
  }
  const mcp = MCP_TOOL.exec(name)?.groups;
  if (mcp?.server && mcp.tool) {
    if (mcp.server === "desktop") {
      return { kind: "computer", label: LABEL.computer };
    }
    if (OWN_SERVERS.has(mcp.server)) {
      return classifyTool(mcp.tool);
    }
    return { kind: "service", label: serviceName(mcp.server) };
  }
  if (APP_TOOLS.has(name)) {
    return { kind: "app", label: LABEL.app };
  }
  if (FILE_TOOLS.has(name)) {
    return { kind: "files", label: LABEL.files };
  }
  if (CODE_TOOLS.has(name)) {
    return { kind: "code", label: LABEL.code };
  }
  if (COMMAND_TOOLS.has(name)) {
    return { kind: "commands", label: LABEL.commands };
  }
  if (SEARCH_TOOLS.has(name)) {
    return { kind: "search", label: LABEL.search };
  }
};

const TOOL_ORDER: readonly FlowToolKind[] = [
  "browser",
  "app",
  "service",
  "computer",
  "files",
  "code",
  "search",
  "commands",
];

/** Tools in a steady order (browser, apps, services, then the rest). */
const sortTools = (tools: FlowTool[]): FlowTool[] =>
  tools.sort(
    (a, b) =>
      TOOL_ORDER.indexOf(a.kind) - TOOL_ORDER.indexOf(b.kind) ||
      a.label.localeCompare(b.label)
  );

/** Collects tool uses into one chip per tool. */
export const createToolTally = () => {
  const byKey = new Map<string, FlowTool>();
  const add = (
    tool: Pick<FlowTool, "kind" | "label"> | undefined,
    uses = 1,
    detail?: string
  ) => {
    if (!tool) {
      return;
    }
    const key = `${tool.kind}:${tool.label}`;
    const current = byKey.get(key);
    const next: FlowTool = {
      kind: tool.kind,
      label: tool.label,
      uses: (current?.uses ?? 0) + uses,
      ...(detail || current?.detail
        ? { detail: clipFlow(detail ?? current?.detail ?? "", TOOL_DETAIL_MAX) }
        : {}),
    };
    byKey.set(key, next);
  };
  return {
    add,
    /** A tool call by its name. */
    call: (name: string, uses = 1) => add(classifyTool(name), uses),
    list: (): FlowTool[] => sortTools([...byKey.values()]),
  };
};

/** Adds `extra` to `tools` (counts add up), in the steady order. */
export const mergeTools = (
  tools: readonly FlowTool[],
  extra: readonly FlowTool[]
): FlowTool[] => {
  const tally = createToolTally();
  for (const tool of [...tools, ...extra]) {
    tally.add(tool, tool.uses ?? 0, tool.detail);
  }
  return tally
    .list()
    .map((tool) =>
      tool.uses
        ? tool
        : { kind: tool.kind, label: tool.label, ...detailOf(tool) }
    );
};

const detailOf = (tool: FlowTool) =>
  tool.detail ? { detail: tool.detail } : {};

/** "Opened shop.com, maps.google.com" for a run's browser sites. */
export const sitesLine = (sites: readonly string[]): string | undefined => {
  if (sites.length === 0) {
    return;
  }
  const shown = sites.slice(-TOOL_SITES_MAX);
  const more = sites.length - shown.length;
  return `Opened ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
};

// ---- Statuses -------------------------------------------------------------------

type AgentStatus = "working" | "needs-you" | "done" | "error" | "paused";
type SessionState =
  | "starting"
  | "running"
  | "waiting"
  | "paused"
  | "suspended"
  | "finished"
  | "failed";

const AGENT_STATUS: Record<AgentStatus, FlowStatus> = {
  working: "working",
  "needs-you": "needs-you",
  done: "done",
  error: "failed",
  paused: "paused",
};

/** A helper's status: its run's when it has one, else the agent's. */
export const helperStatus = (
  agent: AgentStatus,
  session?: { queuedAt?: number; state: SessionState }
): FlowStatus => {
  if (agent === "needs-you" || agent === "paused") {
    return AGENT_STATUS[agent];
  }
  if (!session) {
    return AGENT_STATUS[agent];
  }
  switch (session.state) {
    case "starting":
      return session.queuedAt === undefined ? "working" : "waiting";
    case "running":
      return "working";
    case "failed":
      return "failed";
    case "paused":
    case "suspended":
      return agent === "done" ? "done" : "paused";
    default:
      return agent === "working" ? "working" : AGENT_STATUS[agent];
  }
};

const edgeStatus = (status: FlowStatus): FlowEdge["status"] => {
  if (status === "done") {
    return "done";
  }
  if (status === "failed") {
    return "failed";
  }
  if (status === "planned") {
    return "planned";
  }
  return "active";
};

// ---- A task's flow ---------------------------------------------------------------

export const PERSON_NODE_ID = "you";
export const START_NODE_ID = "start";
export const agentNodeId = (key: string) => `agent:${key}`;
export const otherTaskNodeId = (id: string) => `task:${id}`;
export const toolNodeId = (kind: string, label: string) =>
  `tool:${kind}:${label}`;

export interface FlowAgentInput {
  activity?: string;
  activityStartedAt?: number;
  /** A team's own charter (specialist orchestrators). */
  charter?: string;
  delegatedByKey?: string;
  harnessId?: string;
  key: string;
  kind: "orchestrator" | "worker";
  lastActiveAt?: number;
  name: string;
  pendingAsk?: { question: string };
  roleLabel: string;
  sessionId?: string;
  status: AgentStatus;
}

export interface FlowSessionInput {
  _id: string;
  agentKey: string;
  browserSites?: string[];
  endedAt?: number;
  prUrl?: string;
  queuedAt?: number;
  startedAt: number;
  state: SessionState;
  /** Tool names of the run's newest calls (FLOW_SESSION_ITEMS_MAX). */
  toolCalls: string[];
}

/** Activities the flow reads (delegations, hand-offs, results, asks). */
export type FlowActivityInput =
  | {
      at: number;
      fromId: string;
      summary?: string;
      task: string;
      toId: string;
      type: "delegation" | "handoff";
    }
  | {
      at: number;
      authorId: string;
      summary: string;
      type: "report" | "update";
    }
  | {
      at: number;
      authorId: string;
      question: string;
      state: "pending" | "approved" | "denied" | "superseded";
      type: "approval";
    }
  | {
      ask?: { state: string };
      at: number;
      authorId: string;
      body: string;
      type: "message";
    };

export interface FlowHandoffInput {
  createdAt: number;
  finishedAt?: number;
  fromAgentKey: string;
  id: string;
  result?: string;
  status: "working" | "done" | "blocked" | "failed" | "cancelled";
  task: string;
  teamName: string;
  threadKey?: string;
}

export interface ThreadFlowInput {
  activities: readonly FlowActivityInput[];
  agents: readonly FlowAgentInput[];
  /** Agent keys that opened the browser in their turns (browserSessions). */
  browserAgents: readonly string[];
  /** The work this task came in with from another team, if any. */
  incoming?: Omit<FlowHandoffInput, "fromAgentKey" | "result" | "status">;
  /** Hand-offs from this task into other teams' tasks. */
  outgoing: readonly FlowHandoffInput[];
  /** The person's first message (what they asked for). */
  request?: { at: number; text: string };
  sessions: readonly FlowSessionInput[];
  /** Finished turns' tool names per agent (turnWork steps). */
  turns: readonly { agentKey: string; tools: readonly string[] }[];
}

const HANDOFF_STATUS: Record<FlowHandoffInput["status"], FlowStatus> = {
  working: "working",
  done: "done",
  blocked: "needs-you",
  failed: "failed",
  cancelled: "done",
};

const isPerson = (id: string) => id.startsWith("user:");

const JARGON = /orchestrat/iu;
const LEAD_JOB = "Plans the work and hands it to helpers";
const TEAM_JOB = "Runs its part with its own helpers";

/** "Lead orchestrator" and similar never reach people. */
const plainJob = (text: string | undefined): string | undefined => {
  const job = text?.trim();
  if (!job || JARGON.test(job) || job === "Lead") {
    return;
  }
  return clipFlow(job, FLOW_LABEL_MAX);
};

/** Activities by who did them, newest last. */
const indexActivities = (activities: readonly FlowActivityInput[]) => {
  const handedTo = new Map<
    string,
    { at: number; from: string; text: string }
  >();
  const handedBack = new Map<string, string>();
  const pending = new Map<string, string>();
  const sorted = [...activities].sort((a, b) => a.at - b.at);
  for (const item of sorted) {
    switch (item.type) {
      case "delegation":
      case "handoff":
        // The latest brief wins (a helper asked again keeps one arrow).
        handedTo.set(item.toId, {
          at: item.at,
          from: item.fromId,
          text: item.summary?.trim() || item.task,
        });
        break;
      case "report":
      case "update":
        handedBack.set(item.authorId, item.summary);
        break;
      case "approval":
        if (item.state === "pending") {
          pending.set(item.authorId, item.question);
        } else if (pending.get(item.authorId) === item.question) {
          pending.delete(item.authorId);
        }
        break;
      case "message":
        if (item.ask?.state === "open") {
          pending.set(item.authorId, item.body);
        } else if (item.ask && pending.get(item.authorId) === item.body) {
          pending.delete(item.authorId);
        }
        break;
      default:
        break;
    }
  }
  return { handedBack, handedTo, pending };
};

const findLead = (agents: readonly FlowAgentInput[]) =>
  agents.find(
    (agent) => agent.kind === "orchestrator" && !agent.delegatedByKey
  ) ?? agents.find((agent) => agent.kind === "orchestrator");

/** Tools of one orchestrator agent: its finished turns and its browser. */
const orchestratorTools = (key: string, input: ThreadFlowInput): FlowTool[] => {
  const tally = createToolTally();
  for (const turn of input.turns) {
    if (turn.agentKey === key) {
      for (const name of turn.tools) {
        tally.call(name);
      }
    }
  }
  const opened = input.browserAgents.some((agentKey) => agentKey === key);
  const tools = tally.list();
  if (opened && !tools.some((tool) => tool.kind === "browser")) {
    return mergeTools(tools, [{ kind: "browser", label: LABEL.browser }]);
  }
  return tools;
};

/** Tools of one helper: its run's calls, the sites it opened, its PR. */
const helperTools = (session: FlowSessionInput | undefined): FlowTool[] => {
  if (!session) {
    return [];
  }
  const tally = createToolTally();
  for (const name of session.toolCalls) {
    tally.call(name);
  }
  const sites = session.browserSites ?? [];
  if (sites.length > 0) {
    tally.add({ kind: "browser", label: LABEL.browser }, 0, sitesLine(sites));
  }
  if (session.prUrl) {
    tally.add({ kind: "code", label: LABEL.code }, 0, "Opened a pull request");
  }
  return tally.list();
};

const nodeTimes = (
  agent: FlowAgentInput,
  session: FlowSessionInput | undefined,
  handed: { at: number } | undefined
) => {
  const startedAt = session?.startedAt ?? handed?.at;
  const endedAt =
    session?.endedAt ??
    (agent.status === "done" ? agent.lastActiveAt : undefined);
  return {
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(endedAt === undefined ? {} : { endedAt }),
  };
};

/** The person or other team that started this task, and its edge to the lead. */
const startOf = (
  input: ThreadFlowInput,
  lead: FlowNode
): { edge: FlowEdge; node: FlowNode } => {
  const { incoming, request } = input;
  if (incoming) {
    const id = otherTaskNodeId(incoming.id);
    return {
      node: {
        id,
        kind: "other-task",
        name: incoming.teamName,
        job: "Handed this work over",
        status: "done",
        tools: [],
        ...(incoming.threadKey ? { threadKey: incoming.threadKey } : {}),
        startedAt: incoming.createdAt,
      },
      edge: {
        id: `${id}->${lead.id}`,
        from: id,
        to: lead.id,
        label: clipFlow(incoming.task, FLOW_LABEL_MAX),
        status: lead.status === "done" ? "done" : "active",
        at: incoming.createdAt,
      },
    };
  }
  return {
    node: {
      id: PERSON_NODE_ID,
      kind: "person",
      name: "You",
      job: "Gave the task",
      status: "done",
      tools: [],
      ...(request ? { startedAt: request.at } : {}),
    },
    edge: {
      id: `${PERSON_NODE_ID}->${lead.id}`,
      from: PERSON_NODE_ID,
      to: lead.id,
      ...(request ? { label: clipFlow(request.text, FLOW_LABEL_MAX) } : {}),
      status: lead.status === "done" ? "done" : "active",
      ...(request ? { at: request.at } : {}),
    },
  };
};

type ActivityIndex = ReturnType<typeof indexActivities>;

const OPTIONAL = <T>(key: string, value: T | undefined) =>
  value === undefined || value === "" ? {} : { [key]: value };

const kindOf = (agent: FlowAgentInput, isLead: boolean): FlowNodeKind => {
  if (isLead) {
    return "lead";
  }
  return agent.kind === "orchestrator" ? "team" : "helper";
};

const jobOf = (agent: FlowAgentInput, isLead: boolean): string | undefined => {
  if (isLead) {
    return LEAD_JOB;
  }
  if (agent.kind === "orchestrator") {
    return plainJob(agent.charter) ?? plainJob(agent.roleLabel) ?? TEAM_JOB;
  }
  return plainJob(agent.roleLabel);
};

/** One agent's node: status, job, tools, what it handed back or waits on. */
const agentNode = (
  agent: FlowAgentInput,
  context: {
    activity: ActivityIndex;
    input: ThreadFlowInput;
    isLead: boolean;
    session: FlowSessionInput | undefined;
  }
): FlowNode => {
  const { activity, input, isLead, session } = context;
  const status =
    agent.kind === "worker"
      ? helperStatus(agent.status, session)
      : AGENT_STATUS[agent.status];
  const waitingOn =
    activity.pending.get(agent.key) ?? agent.pendingAsk?.question;
  const back = activity.handedBack.get(agent.key);
  return {
    id: agentNodeId(agent.key),
    kind: kindOf(agent, isLead),
    name: agent.name,
    ...OPTIONAL("job", jobOf(agent, isLead)),
    status,
    tools:
      agent.kind === "worker"
        ? helperTools(session)
        : orchestratorTools(agent.key, input),
    agentKey: agent.key,
    agentKind: agent.kind,
    ...OPTIONAL("sessionId", session?._id),
    ...OPTIONAL("harnessId", agent.harnessId),
    ...OPTIONAL(
      "activity",
      status === "working" && agent.activity
        ? clipFlow(agent.activity, FLOW_LABEL_MAX)
        : undefined
    ),
    ...OPTIONAL(
      "handedBack",
      back ? clipFlow(back, FLOW_SUMMARY_MAX) : undefined
    ),
    ...OPTIONAL(
      "waitingOn",
      waitingOn && status !== "done"
        ? clipFlow(waitingOn, FLOW_LABEL_MAX)
        : undefined
    ),
    ...nodeTimes(agent, session, activity.handedTo.get(agent.key)),
  };
};

/** The arrow into an agent: from who handed it the work. */
const agentEdge = (
  agent: FlowAgentInput,
  node: FlowNode,
  context: { activity: ActivityIndex; keys: Set<string>; leadKey: string }
): FlowEdge => {
  const { activity, keys, leadKey } = context;
  const handed = activity.handedTo.get(agent.key);
  // Who handed it the work: the delegation's sender, else the agent row.
  const sender =
    handed && !isPerson(handed.from) && keys.has(handed.from)
      ? handed.from
      : agent.delegatedByKey;
  const fromKey = sender && keys.has(sender) ? sender : leadKey;
  return {
    id: `${agentNodeId(fromKey)}->${node.id}`,
    from: agentNodeId(fromKey),
    to: node.id,
    ...OPTIONAL(
      "label",
      handed ? clipFlow(handed.text, FLOW_LABEL_MAX) : undefined
    ),
    status: edgeStatus(node.status),
    ...OPTIONAL("at", handed?.at),
  };
};

/** A team that took work into its own task, and the arrow to it. */
const handoffPart = (
  handoff: FlowHandoffInput,
  fromKey: string
): { edge: FlowEdge; node: FlowNode } => {
  const id = otherTaskNodeId(handoff.id);
  const status = HANDOFF_STATUS[handoff.status];
  return {
    node: {
      id,
      kind: "other-task",
      name: handoff.teamName,
      job: "Took it on in its own task",
      status,
      tools: [],
      ...OPTIONAL("threadKey", handoff.threadKey),
      ...OPTIONAL(
        "handedBack",
        handoff.result ? clipFlow(handoff.result, FLOW_SUMMARY_MAX) : undefined
      ),
      startedAt: handoff.createdAt,
      ...OPTIONAL("endedAt", handoff.finishedAt),
    },
    edge: {
      id: `${agentNodeId(fromKey)}->${id}`,
      from: agentNodeId(fromKey),
      to: id,
      label: clipFlow(handoff.task, FLOW_LABEL_MAX),
      status: edgeStatus(status),
      at: handoff.createdAt,
    },
  };
};

/** Only the lead worked: the tools it used, each as its own node. */
const leadToolParts = (lead: FlowNode) => {
  const working = lead.status === "working";
  return lead.tools.map((tool) => {
    const id = toolNodeId(tool.kind, tool.label);
    const node: FlowNode = {
      id,
      kind: "tool",
      name: tool.label,
      ...OPTIONAL("job", tool.detail),
      status: working ? "working" : "done",
      tools: [],
    };
    const edge: FlowEdge = {
      id: `${lead.id}->${id}`,
      from: lead.id,
      to: id,
      ...OPTIONAL("label", tool.uses ? usesLabel(tool.uses) : undefined),
      status: working ? "active" : "done",
    };
    return { edge, node };
  });
};

/**
 * A task's flow from what really happened: the person (or the team that
 * handed it over) → the lead → each team and helper it handed work to,
 * with the tools each used, its status and what it handed back. A task
 * with no helpers shows the tools the lead used as their own nodes.
 */
const BUSY = new Set<FlowStatus>(["working", "waiting"]);

/**
 * A lead between turns while its helpers still work is waiting on them,
 * not done: "Waiting on Builder, Builder 2".
 */
const leadWaiting = (lead: FlowNode, nodes: readonly FlowNode[]): FlowNode => {
  if (lead.status !== "done") {
    return lead;
  }
  const busy = nodes.filter(
    (node) =>
      (node.kind === "helper" || node.kind === "team") && BUSY.has(node.status)
  );
  if (busy.length === 0) {
    return lead;
  }
  return {
    ...lead,
    status: "waiting",
    activity: clipFlow(
      `Waiting on ${busy.map((node) => node.name).join(", ")}`,
      FLOW_LABEL_MAX
    ),
  };
};

export const buildThreadFlow = (input: ThreadFlowInput): FlowGraph => {
  const leadAgent = findLead(input.agents);
  if (!leadAgent) {
    return { mode: "live", nodes: [], edges: [] };
  }
  const activity = indexActivities(input.activities);
  const sessionsById = new Map(input.sessions.map((row) => [row._id, row]));
  const latestSession = (agent: FlowAgentInput) => {
    if (agent.kind !== "worker") {
      return;
    }
    const linked = agent.sessionId
      ? sessionsById.get(agent.sessionId)
      : undefined;
    return (
      linked ??
      input.sessions
        .filter((row) => row.agentKey === agent.key)
        .sort((a, b) => a.startedAt - b.startedAt)
        .at(-1)
    );
  };
  const keys = new Set(input.agents.map((agent) => agent.key));
  const context = { activity, keys, leadKey: leadAgent.key };

  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  for (const agent of input.agents) {
    const isLead = agent === leadAgent;
    const node = agentNode(agent, {
      activity,
      input,
      isLead,
      session: latestSession(agent),
    });
    nodes.push(node);
    if (!isLead) {
      edges.push(agentEdge(agent, node, context));
    }
  }
  for (const handoff of input.outgoing) {
    const fromKey = keys.has(handoff.fromAgentKey)
      ? handoff.fromAgentKey
      : leadAgent.key;
    const part = handoffPart(handoff, fromKey);
    nodes.push(part.node);
    edges.push(part.edge);
  }

  const found = nodes.find((node) => node.kind === "lead");
  if (!found) {
    return { mode: "live", nodes, edges };
  }
  const lead = leadWaiting(found, nodes);
  nodes[nodes.indexOf(found)] = lead;
  const start = startOf(input, lead);
  nodes.unshift(start.node);
  edges.unshift(start.edge);
  if (nodes.length === 2) {
    for (const part of leadToolParts(lead)) {
      nodes.push(part.node);
      edges.push(part.edge);
    }
  }
  return { mode: "live", nodes, edges };
};

/** "Used once", "Used 3 times". */
export const usesLabel = (uses: number): string =>
  uses === 1 ? "Used once" : `Used ${uses} times`;

// ---- Live steps (merged on the client) ------------------------------------------

/** A live row as threads.liveFor returns it (the fields read here). */
export interface FlowLiveRow {
  agentKey: string;
  live: { label: string };
  work?: { steps: readonly { endedAt?: number; tool?: string }[] };
}

/**
 * The map with the turns running right now: their agents working, on their
 * current step, with the tools those steps use. Live rows change every
 * second, so the page merges them in rather than the query reading them.
 */
export const withLiveWork = (
  graph: FlowGraph,
  rows: readonly FlowLiveRow[]
): FlowGraph => {
  if (rows.length === 0 || graph.mode !== "live") {
    return graph;
  }
  const byKey = new Map(rows.map((row) => [row.agentKey, row]));
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    const row =
      node.agentKey === undefined ? undefined : byKey.get(node.agentKey);
    if (!row || node.agentKind !== "orchestrator") {
      return node;
    }
    changed = true;
    const tally = createToolTally();
    for (const step of row.work?.steps ?? []) {
      if (step.tool) {
        tally.call(step.tool);
      }
    }
    return {
      ...node,
      status: node.status === "needs-you" ? node.status : ("working" as const),
      activity: clipFlow(row.live.label, FLOW_LABEL_MAX),
      tools: mergeTools(node.tools, tally.list()),
    };
  });
  if (!changed) {
    return graph;
  }
  const status = new Map(nodes.map((node) => [node.id, node.status]));
  const edges = graph.edges.map((edge) =>
    status.get(edge.to) === "working" && edge.status !== "active"
      ? { ...edge, status: "active" as const }
      : edge
  );
  return { ...graph, nodes, edges };
};

// ---- A plan (routines and teams) -------------------------------------------------

export interface PlanRoleInput {
  desktopApps?: boolean;
  harnessId: string;
  id: string;
  integrationIds: readonly string[];
  name: string;
  permission: "read-only" | "edit-code" | "open-prs";
  purpose: string;
}

export interface PlanTeamInput {
  acceptsHandoffs?: boolean;
  charter: string;
  id: string;
  isLead: boolean;
  name: string;
  roles: readonly PlanRoleInput[];
}

const PERMISSION_TOOL: Record<PlanRoleInput["permission"], FlowTool | null> = {
  "read-only": null,
  "edit-code": {
    kind: "files",
    label: LABEL.files,
    detail: "Can change files",
  },
  "open-prs": {
    kind: "code",
    label: LABEL.code,
    detail: "Can open pull requests",
  },
};

/** What a helper may use, from its saved setup. */
export const roleTools = (
  role: PlanRoleInput,
  desktop: boolean
): FlowTool[] => {
  const tools: FlowTool[] = [];
  if (desktop) {
    tools.push({ kind: "browser", label: LABEL.browser });
  }
  for (const id of role.integrationIds) {
    tools.push({ kind: "service", label: serviceName(id) });
  }
  if (role.desktopApps) {
    tools.push({ kind: "computer", label: LABEL.computer });
  }
  const permission = PERMISSION_TOOL[role.permission];
  if (permission) {
    tools.push(permission);
  }
  return mergeTools([], tools);
};

const planRoleNodes = (
  team: PlanTeamInput,
  teamNodeId: string,
  desktop: boolean
): { edges: FlowEdge[]; nodes: FlowNode[] } => {
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  for (const role of team.roles.slice(0, FLOW_PLAN_ROLES_MAX)) {
    const id = `role:${role.id}`;
    nodes.push({
      id,
      kind: "helper",
      name: role.name,
      ...(plainJob(role.purpose) ? { job: plainJob(role.purpose) } : {}),
      status: "planned",
      tools: roleTools(role, desktop),
      harnessId: role.harnessId,
    });
    edges.push({
      id: `${teamNodeId}->${id}`,
      from: teamNodeId,
      to: id,
      label: "Gets the parts it's good at",
      status: "planned",
    });
  }
  return { edges, nodes };
};

/**
 * A routine's or team's planned flow, from its saved setup: what starts it
 * (or you) → the team that gets the work → its helpers with the tools they
 * may use, and the teams it can hand work to.
 */
export const buildPlanFlow = (input: {
  /** Every agent has the browser on the desktop app. */
  desktop: boolean;
  /** Teams it can hand parts of the work to. */
  handsTo: readonly PlanTeamInput[];
  /** What starts a routine ("Every Monday at 9:00"); unset = you. */
  start?: { job: string; name: string };
  team: PlanTeamInput;
}): FlowGraph => {
  const { desktop, handsTo, start, team } = input;
  const leadId = `team:${team.id}`;
  const startNode: FlowNode = start
    ? {
        id: START_NODE_ID,
        kind: "start",
        name: start.name,
        job: clipFlow(start.job, FLOW_LABEL_MAX),
        status: "planned",
        tools: [],
      }
    : {
        id: PERSON_NODE_ID,
        kind: "person",
        name: "You",
        job: "Give it a task",
        status: "planned",
        tools: [],
      };
  const nodes: FlowNode[] = [
    startNode,
    {
      id: leadId,
      kind: "lead",
      name: team.name,
      job: team.isLead ? LEAD_JOB : (plainJob(team.charter) ?? TEAM_JOB),
      status: "planned",
      tools: desktop ? [{ kind: "browser", label: LABEL.browser }] : [],
    },
  ];
  const edges: FlowEdge[] = [
    {
      id: `${startNode.id}->${leadId}`,
      from: startNode.id,
      to: leadId,
      label: start ? "Starts a task" : "Your task",
      status: "planned",
    },
  ];
  const roles = planRoleNodes(team, leadId, desktop);
  nodes.push(...roles.nodes);
  edges.push(...roles.edges);
  for (const other of handsTo.slice(0, FLOW_PLAN_TEAMS_MAX)) {
    const id = `team:${other.id}`;
    nodes.push({
      id,
      kind: "team",
      name: other.name,
      job: plainJob(other.charter) ?? TEAM_JOB,
      status: "planned",
      tools: [],
    });
    edges.push({
      id: `${leadId}->${id}`,
      from: leadId,
      to: id,
      label: "Can hand work over",
      status: "planned",
    });
    const sub = planRoleNodes(other, id, desktop);
    nodes.push(...sub.nodes);
    edges.push(...sub.edges);
  }
  return { mode: "plan", nodes, edges };
};
