import { harnessLabel, harnessModelLabel } from "./harnessModels";
import type { ApprovalChange, ApprovalPurpose } from "./threadModel";
import { PERMISSION_MODE_INFO } from "./threadPermissions";

// What an approval asks, in plain words for anyone (a shop owner as much as
// an engineer): a headline question, one sentence about what happens, a few
// facts, and for an update only what changes. Built from the structured
// approval (purpose + change), never by a model, so field names, raw values,
// model ids and slugs never reach the headline. The technical values stay
// behind "Details", with readable labels. Pure module: the web app renders
// it (Inbox, the task's card, Home) and the backend files it as the
// approval's question, so inbox rows and desktop notifications read the same.

/** Icon a fact row shows (the web app maps it to an icon). */
export type PlainFactIcon =
  | "can"
  | "asks"
  | "runs"
  | "team"
  | "tools"
  | "people"
  | "when"
  | "warning"
  | "rules";

export interface PlainFact {
  icon: PlainFactIcon;
  /** One value, or a list the UI shortens ("a, b, … (+2)"). */
  items: string[];
  /** "Can", "Will ask you before", "Runs on". */
  label: string;
}

/** One change of an update, in words, with an optional before/after. */
export interface PlainChange {
  after?: string;
  before?: string;
  /** "Changes its instructions", "Now asks you before posting anything". */
  text: string;
}

/** A row under "Details": a readable label and the value as text. */
export interface PlainDetail {
  /** Actual code (a command): the only place for monospace. */
  code?: boolean;
  label: string;
  value: string;
  /** The value before the change (updates only). */
  was?: string;
}

/** One agent a team proposal adds (a mini card). */
export interface PlainAgent {
  name: string;
  /** Its job in one line. */
  purpose: string;
  /** "Gemini (Google Antigravity)". */
  runsOn?: string;
}

export interface PlainApproval {
  /** A team proposal: the agents it adds, one mini card each. */
  agents: PlainAgent[];
  /** Updates: only what changes. */
  changes: PlainChange[];
  /** Archives, deletes: the yes is destructive. */
  destructive: boolean;
  /** The technical values, behind a collapsed "Details". */
  details: PlainDetail[];
  /** A role or team that exists: "Change something…" opens it. */
  edit?: { kind: "role" | "team"; slug: string };
  facts: PlainFact[];
  /** The question: "Add a Poster Designer to your Marketing team?". */
  headline: string;
  no: string;
  /** The agent's own words, when the headline is generated (PRs, merges, tools). */
  note?: string;
  /** One friendly sentence about what it does. */
  sentence?: string;
  /** Primary button: "Yes, add it", "Yes, merge", "Approve". */
  yes: string;
}

export interface ApprovalSource {
  change?: ApprovalChange;
  detail: string;
  purpose?: ApprovalPurpose;
  question: string;
}

export interface PlainOptions {
  /** Desktop app: folders, no pull requests ("open-prs" = "edit-code"). */
  desktop?: boolean;
  /** Display name of a connection id ("gmail" -> "Gmail"). */
  integrationLabel?: (id: string) => string;
}

type Snapshot = Record<string, unknown>;

const NO = "Not now";
const LONG_TEXT = 140;
const VOWEL = /^[aeiou]/iu;
const CAMEL = /(?<lower>[a-z0-9])(?<upper>[A-Z])/gu;
const SEPARATORS = /[_-]+/gu;
const BRIDGED_TOOL = /^mcp__(?<server>.+?)__(?<name>.+)$/u;
const SENTENCE_END = /[.!?…]$/u;
const TRAILING_RULES = / rules$/u;
const ENDS_WITH_TEAM = /\bteam$/iu;

const asRecord = (value: unknown): Snapshot =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Snapshot)
    : {};

const capitalize = (value: string): string =>
  value.charAt(0).toUpperCase() + value.slice(1);

const words = (value: string): string =>
  value.replace(CAMEL, "$<lower> $<upper>").replace(SEPARATORS, " ").trim();

/** "a Poster Designer", "an Editor". */
const withArticle = (name: string): string =>
  `${VOWEL.test(name) ? "an" : "a"} ${name}`;

/** A sentence that ends with a full stop. */
const asSentence = (text: string): string | undefined => {
  const line = text.trim();
  if (!line) {
    return;
  }
  return SENTENCE_END.test(line) ? line : `${line}.`;
};

const quoted = (text: string): string => `“${text}”`;

const stringOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const listOf = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
      .filter((item) => item.trim().length > 0);
  }
  const text = stringOf(value);
  return text ? [text] : [];
};

/** "your Marketing team" (no "team team"). */
const teamPhrase = (team: string): string =>
  ENDS_WITH_TEAM.test(team) ? `your ${team}` : `your ${team} team`;

const theTeam = (team: string): string =>
  ENDS_WITH_TEAM.test(team) ? `the ${team}` : `the ${team} team`;

// ---- Values --------------------------------------------------------------------------

/** The brand a default model belongs to ("Gemini" on Antigravity). */
const MODEL_FAMILY: Record<string, string> = {
  antigravity: "Gemini",
  "gemini-cli": "Gemini",
  "claude-code": "Claude",
};

/** "Gemini (Google Antigravity)", "Claude Sonnet 5.5 (Claude Agent)". */
export const plainRun = (harnessId: string, modelId?: string): string => {
  const app = harnessLabel(harnessId);
  if (!modelId || modelId === "default") {
    const family = MODEL_FAMILY[harnessId];
    return family && !app.includes(family) ? `${family} (${app})` : app;
  }
  return `${harnessModelLabel(harnessId, modelId)} (${app})`;
};

/** What a role may do, as the rest of a "Can: …" line. */
const accessText = (permission: string, desktop: boolean): string => {
  if (permission === "read-only") {
    return "look at files and information, but not change them";
  }
  if (permission === "open-prs" && !desktop) {
    return "make and change files, and share them for review";
  }
  return "make and change files";
};

const STATUS_WORDS: Record<string, string> = {
  backlog: "Backlog",
  todo: "To do",
  progress: "In progress",
  review: "In review",
  done: "Done",
  cancelled: "Cancelled",
  active: "Running",
  paused: "Paused",
};

const statusText = (status: string): string =>
  STATUS_WORDS[status] ?? capitalize(words(status));

const LABELS: Record<string, string> = {
  name: "Name",
  purpose: "What it does",
  firstJob: "First job",
  instructions: "Instructions",
  harness: "AI app",
  model: "Model",
  permission: "What it may do",
  askFirst: "Asks you before",
  integrations: "Connections",
  team: "Team",
  charter: "What the team does",
  copyRoles: "Agents it starts with",
  scope: "What it covers",
  defaultPermissionMode: "How much it asks",
  escalateTo: "Escalates to",
  acceptsHandoffs: "Takes work from other teams",
  tools: "Tools it can use",
  status: "Status",
  archived: "Archived",
  rulesStartingIt: "Rules that start it",
  rulesDeleted: "Rules removed",
  roles: "Agents",
  allowedRoles: "Agents allowed",
  installCommand: "Install command",
  testCommand: "Test command",
  sandboxSize: "Machine size",
  prep: "Setup",
  rules: "Rules",
  enabled: "On",
  title: "Title",
  brief: "Brief",
  repo: "Project",
  assignee: "Assigned to",
  priority: "Priority",
  scheduledStart: "Starts",
  disabledTools: "Turned-off tools",
  thread: "Task",
  kind: "Kind",
  body: "Text",
};

/** Fields that only mean something to the code: never shown. */
const HIDDEN_FIELDS = new Set(["local", "testEvent", "truncated"]);
const CODE_FIELDS = new Set(["installCommand", "testCommand"]);

/** "askFirst" -> "Asks you before"; unknown fields in words. */
export const fieldLabel = (field: string): string =>
  LABELS[field] ?? capitalize(words(field).toLowerCase());

/** A stored value as text a person reads. */
const valueText = (
  field: string,
  value: unknown,
  snapshot: Snapshot,
  options: PlainOptions
): string => {
  if (value === undefined || value === null || value === "") {
    return "None";
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  if (Array.isArray(value)) {
    const items = listOf(value);
    if (items.length === 0) {
      return "None";
    }
    const label =
      field === "integrations" && options.integrationLabel
        ? options.integrationLabel
        : (item: string) => item;
    return items.map(label).join(", ");
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  const text = String(value);
  switch (field) {
    case "harness":
      return harnessLabel(text);
    case "model": {
      const harness = stringOf(snapshot.harness);
      if (text === "default") {
        return "Its default model";
      }
      return harness ? harnessModelLabel(harness, text) : text;
    }
    case "permission":
      return capitalize(accessText(text, options.desktop ?? false));
    case "status":
      return statusText(text);
    case "defaultPermissionMode":
      return (
        PERMISSION_MODE_INFO[text as keyof typeof PERMISSION_MODE_INFO]
          ?.label ?? text
      );
    default:
      return text;
  }
};

const detailsOf = (
  before: Snapshot,
  after: Snapshot,
  options: PlainOptions
): PlainDetail[] => {
  const isUpdate = Object.keys(before).length > 0;
  const fields = [...new Set([...Object.keys(after), ...Object.keys(before)])];
  const rows: PlainDetail[] = [];
  for (const field of fields) {
    if (HIDDEN_FIELDS.has(field)) {
      continue;
    }
    const value = valueText(field, after[field], after, options);
    const was = valueText(field, before[field], before, options);
    if (isUpdate && value === was) {
      continue;
    }
    rows.push({
      label: fieldLabel(field),
      value,
      ...(isUpdate ? { was } : {}),
      ...(CODE_FIELDS.has(field) ? { code: true } : {}),
    });
  }
  return rows;
};

// ---- Changes (updates) ----------------------------------------------------------------

const added = (before: unknown, after: unknown) => {
  const old = new Set(listOf(before));
  return listOf(after).filter((item) => !old.has(item));
};

const listChanges = (
  before: unknown,
  after: unknown,
  addedText: (items: string[]) => string,
  removedText: (items: string[]) => string
): PlainChange[] => {
  const more = added(before, after);
  const fewer = added(after, before);
  return [
    ...(more.length > 0 ? [{ text: addedText(more) }] : []),
    ...(fewer.length > 0 ? [{ text: removedText(fewer) }] : []),
  ];
};

/** "posting anything", "a and b", "a, b and c". */
const andList = (items: readonly string[]): string => {
  if (items.length <= 1) {
    return items[0] ?? "";
  }
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
};

const textChange = (
  text: string,
  before: unknown,
  after: unknown,
  fullAfter?: string
): PlainChange => ({
  text,
  before: stringOf(before) ?? "Nothing",
  after: fullAfter ?? stringOf(after) ?? "Nothing",
});

/** "Runs on X instead of Y", when the harness or model changes. */
const runChange = (before: Snapshot, after: Snapshot): PlainChange | null => {
  if (!("harness" in after || "model" in after)) {
    return null;
  }
  const harnessBefore = stringOf(before.harness) ?? stringOf(after.harness);
  const harnessAfter = stringOf(after.harness) ?? harnessBefore;
  if (!harnessAfter) {
    return null;
  }
  const modelBefore = stringOf(before.model) ?? stringOf(after.model);
  const now = plainRun(harnessAfter, stringOf(after.model) ?? modelBefore);
  const was = harnessBefore ? plainRun(harnessBefore, modelBefore) : "";
  return {
    text:
      was && was !== now
        ? `Runs on ${now} instead of ${was}`
        : `Runs on ${now}`,
  };
};

const roleChanges = (
  before: Snapshot,
  after: Snapshot,
  input: Snapshot,
  options: PlainOptions
): PlainChange[] => {
  const changes: PlainChange[] = [];
  const label = options.integrationLabel ?? ((id: string) => id);
  if ("name" in after) {
    changes.push({ text: `Renamed to ${quoted(String(after.name))}` });
  }
  if ("purpose" in after) {
    changes.push(
      textChange("Changes what it does", before.purpose, after.purpose)
    );
  }
  if ("instructions" in after) {
    changes.push(
      textChange(
        "Changes its instructions",
        before.instructions,
        after.instructions,
        stringOf(input.instructions)
      )
    );
  }
  const run = runChange(before, after);
  if (run) {
    changes.push(run);
  }
  if ("permission" in after) {
    changes.push({
      text: `Now can ${accessText(String(after.permission), options.desktop ?? false)}`,
    });
  }
  if ("askFirst" in after) {
    changes.push(
      ...listChanges(
        before.askFirst,
        after.askFirst,
        (items) => `Now asks you before ${andList(items)}`,
        (items) => `No longer asks before ${andList(items)}`
      )
    );
  }
  if ("integrations" in after) {
    changes.push(
      ...listChanges(
        before.integrations,
        after.integrations,
        (items) => `Can now use ${andList(items.map(label))}`,
        (items) => `Can no longer use ${andList(items.map(label))}`
      )
    );
  }
  if ("team" in after) {
    changes.push({ text: `Moves to ${theTeam(String(after.team))}` });
  }
  return changes;
};

const teamChanges = (before: Snapshot, after: Snapshot): PlainChange[] => {
  const changes: PlainChange[] = [];
  if ("name" in after) {
    changes.push({ text: `Renamed to ${quoted(String(after.name))}` });
  }
  if ("charter" in after) {
    changes.push(
      textChange("Changes what the team does", before.charter, after.charter)
    );
  }
  if ("scope" in after) {
    changes.push({
      text: "Changes what it covers",
      before: listOf(before.scope).join(", ") || "Nothing",
      after: listOf(after.scope).join(", ") || "Nothing",
    });
  }
  if ("defaultPermissionMode" in after) {
    changes.push({
      text: `Now works as ${quoted(valueText("defaultPermissionMode", after.defaultPermissionMode, after, {}))}`,
    });
  }
  if ("model" in after) {
    changes.push({ text: "Thinks with a different model" });
  }
  if ("escalateTo" in after) {
    changes.push({ text: "Changes who it turns to when stuck" });
  }
  if ("acceptsHandoffs" in after) {
    changes.push({
      text: after.acceptsHandoffs
        ? "Now takes work from other teams"
        : "Stops taking work from other teams",
    });
  }
  return changes;
};

/** One change per field, generic ("Changes the brief"). */
const genericChanges = (
  before: Snapshot,
  after: Snapshot,
  options: PlainOptions
): PlainChange[] =>
  detailsOf(before, after, options).map((row) => ({
    text: `Changes ${row.label.toLowerCase()}`,
    before: row.was ?? "None",
    after: row.value,
  }));

// ---- Workspace changes -------------------------------------------------------------

interface WorkspaceContext {
  after: Snapshot;
  before: Snapshot;
  input: Snapshot;
  label: string;
  options: PlainOptions;
  ref: string;
}

type Described = Omit<
  PlainApproval,
  "agents" | "details" | "no" | "changes" | "facts" | "destructive"
> &
  Partial<
    Pick<
      PlainApproval,
      "agents" | "changes" | "details" | "facts" | "destructive"
    >
  >;

const roleFacts = (snapshot: Snapshot, options: PlainOptions): PlainFact[] => {
  const permission = stringOf(snapshot.permission);
  const facts: PlainFact[] =
    permission === undefined
      ? []
      : [
          {
            icon: "can",
            label: "Can",
            items: [accessText(permission, options.desktop ?? false)],
          },
        ];
  const asks = listOf(snapshot.askFirst);
  facts.push({
    icon: "asks",
    label: "Will ask you before",
    items: asks.length > 0 ? asks : ["nothing: it never stops to ask"],
  });
  const harness = stringOf(snapshot.harness);
  if (harness) {
    facts.push({
      icon: "runs",
      label: "Runs on",
      items: [plainRun(harness, stringOf(snapshot.model))],
    });
  }
  const connections = listOf(snapshot.integrations);
  if (connections.length > 0) {
    const label = options.integrationLabel ?? ((id: string) => id);
    facts.push({
      icon: "tools",
      label: "Can use",
      items: connections.map(label),
    });
  }
  return facts;
};

const ruleListChanges = (before: Snapshot, after: Snapshot): PlainChange[] =>
  listChanges(
    before.rules,
    after.rules,
    (items) =>
      `Adds ${items.length === 1 ? "a rule" : `${items.length} rules`}: ${items.join("; ")}`,
    (items) =>
      `Removes ${items.length === 1 ? "a rule" : `${items.length} rules`}: ${items.join("; ")}`
  );

/** The roles a team proposal adds: the full input, else the clipped snapshot. */
const proposedRoles = (context: WorkspaceContext): Snapshot[] => {
  const fromInput = context.input.roles;
  const roles = Array.isArray(fromInput) ? fromInput : context.after.roles;
  return Array.isArray(roles) ? roles.map(asRecord) : [];
};

/** "Create your Marketing team (3 agents)?" with a mini card per agent. */
const describeTeamProposal = (context: WorkspaceContext): Described => {
  const { after, label, options, ref } = context;
  const roles = proposedRoles(context);
  const agents: PlainAgent[] = roles.map((role) => {
    const harness = stringOf(role.harness);
    return {
      name: stringOf(role.name) ?? "New agent",
      purpose: stringOf(role.purpose) ?? "",
      ...(harness ? { runsOn: plainRun(harness, stringOf(role.model)) } : {}),
    };
  });
  const count = `${agents.length} agents`;
  const isNew = after.newTeam === true;
  const asks = [...new Set(roles.flatMap((role) => listOf(role.askFirst)))];
  return {
    headline: isNew
      ? `Create ${teamPhrase(label)} (${count})?`
      : `Add ${count} to ${teamPhrase(label)}?`,
    sentence: "Each agent has its own job. You can change any of them later.",
    agents,
    facts:
      asks.length > 0
        ? [{ icon: "asks", label: "They ask you before", items: asks }]
        : [],
    details: agents.map((agent, index) => ({
      label: agent.name,
      value: [
        agent.purpose,
        agent.runsOn ? `Runs on ${agent.runsOn}` : "",
        roles[index]?.permission
          ? capitalize(
              accessText(
                String(roles[index]?.permission),
                options.desktop ?? false
              )
            )
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    })),
    yes: isNew ? "Yes, create the team" : "Yes, add them",
    edit: { kind: "team", slug: ref },
  };
};

/** "Let fixer work on acme/web?", "Let any agent work on acme/web?". */
const repoAccessHeadline = (roles: string[], repo: string): string => {
  if (roles.length === 0 || roles.join() === "any") {
    return `Let any agent work on ${repo}?`;
  }
  return `Let ${roles.join(", ")} work on ${repo}?`;
};

const describeRoleTool = (
  tool: string,
  context: WorkspaceContext
): Described | null => {
  const { after, before, input, label, options, ref } = context;
  switch (tool) {
    case "roles_create": {
      const team = stringOf(after.team);
      return {
        headline: team
          ? `Add ${withArticle(label)} to ${teamPhrase(team)}?`
          : `Add ${withArticle(label)} to your team?`,
        sentence: asSentence(stringOf(after.purpose) ?? ""),
        facts: roleFacts(after, options),
        yes: "Yes, add it",
      };
    }
    case "roles_create_many":
      return describeTeamProposal(context);
    case "roles_update":
      return {
        headline: `Change how ${label} works?`,
        changes: roleChanges(before, after, input, options),
        yes: "Yes, change it",
        edit: { kind: "role", slug: ref },
      };
    case "roles_archive": {
      const rules = listOf(before.rulesStartingIt).length;
      return {
        headline: `Archive ${label}?`,
        sentence:
          "It stops taking new work. Anything it's doing now finishes first.",
        facts:
          rules > 0
            ? [
                {
                  icon: "rules",
                  label: "Also",
                  items: [
                    `${rules === 1 ? "1 rule" : `${rules} rules`} stop sending work to it`,
                  ],
                },
              ]
            : [],
        yes: "Yes, archive it",
        destructive: true,
        edit: { kind: "role", slug: ref },
      };
    }
    case "roles_set_thread_override": {
      const role = ref.split("/").at(-1) ?? ref;
      const harness = stringOf(after.harness);
      return {
        headline: harness
          ? `Run ${role} on ${plainRun(harness, stringOf(after.model))} in this task only?`
          : `Change how ${role} runs in this task?`,
        sentence: "Its other tasks keep their usual setup.",
        yes: "Yes, switch it",
        edit: { kind: "role", slug: role },
      };
    }
    default:
      return null;
  }
};

/**
 * The org chart's writes (handoffTools/departments.ts): "Add a Marketing
 * team under Riyadh Shop Manager?" with a mini card per agent.
 */
const describeOrgChartTool = (
  tool: string,
  context: WorkspaceContext
): Described | null => {
  const { after, before, label } = context;
  switch (tool) {
    case "orchestrators_add_department": {
      const proposal = describeTeamProposal(context);
      const under = stringOf(after.under) ?? "your manager";
      const reason = stringOf(after.reason);
      return {
        ...proposal,
        headline: `Add ${withArticle(`${label} team`)} under ${under}?`,
        sentence:
          asSentence(stringOf(after.charter) ?? "") ?? proposal.sentence,
        facts: reason ? [{ icon: "when", label: "Why", items: [reason] }] : [],
        yes: "Yes, add it",
        edit: undefined,
      };
    }
    case "orchestrators_create_manager": {
      const ideas = listOf(after.departmentIdeas);
      return {
        headline: `Create ${quoted(label)} to run your business?`,
        sentence:
          "One agent you talk to. It adds teams only when the work needs them, and asks you first.",
        facts:
          ideas.length > 0
            ? [{ icon: "team", label: "Can add later", items: ideas }]
            : [],
        details: [],
        yes: "Yes, create it",
      };
    }
    case "orchestrators_set_parent": {
      const under = stringOf(after.under);
      return {
        headline: under
          ? `Put ${theTeam(label)} under ${under}?`
          : `Make ${theTeam(label)} a top-level team?`,
        sentence: stringOf(before.under)
          ? "It stops reporting to the team it's under now."
          : undefined,
        yes: "Yes, move it",
      };
    }
    default:
      return null;
  }
};

const describeTeamTool = (
  tool: string,
  context: WorkspaceContext
): Described | null => {
  const { after, before, label, ref } = context;
  switch (tool) {
    case "orchestrators_create": {
      const agents = listOf(after.copyRoles);
      return {
        headline: `Create a new team, ${quoted(label)}?`,
        sentence: asSentence(stringOf(after.charter) ?? ""),
        facts:
          agents.length > 0
            ? [{ icon: "people", label: "Starts with", items: agents }]
            : [],
        yes: "Yes, create it",
      };
    }
    case "orchestrators_update":
      return {
        headline: `Change how ${theTeam(label)} works?`,
        changes: teamChanges(before, after),
        yes: "Yes, change it",
        edit: { kind: "team", slug: ref },
      };
    case "orchestrators_set_grants":
      return {
        headline: `Change which tools ${theTeam(label)} can use?`,
        changes: [
          {
            text: "Changes the tools it can use",
            before: listOf(before.tools).join(", ") || "None",
            after: listOf(after.tools).join(", ") || "None",
          },
        ],
        yes: "Yes, change it",
        edit: { kind: "team", slug: ref },
      };
    case "orchestrators_set_status":
      return after.status === "paused"
        ? {
            headline: `Pause ${theTeam(label)}?`,
            sentence: "It stops picking up new work until you resume it.",
            yes: "Yes, pause it",
            edit: { kind: "team", slug: ref },
          }
        : {
            headline: `Resume ${theTeam(label)}?`,
            sentence: "It starts picking up new work again.",
            yes: "Yes, resume it",
            edit: { kind: "team", slug: ref },
          };
    case "orchestrators_archive": {
      const agents = listOf(before.roles).length;
      const rules = listOf(before.rulesDeleted).length;
      const also = [
        ...(agents > 0
          ? [
              `${agents === 1 ? "1 agent moves" : `${agents} agents move`} to your main team`,
            ]
          : []),
        ...(rules > 0
          ? [`${rules === 1 ? "1 rule is" : `${rules} rules are`} removed`]
          : []),
      ];
      return {
        headline: `Archive ${theTeam(label)}?`,
        sentence: "It stops taking new work.",
        facts:
          also.length > 0
            ? [{ icon: "rules", label: "Also", items: also }]
            : [],
        yes: "Yes, archive it",
        destructive: true,
        edit: { kind: "team", slug: ref },
      };
    }
    default:
      return null;
  }
};

const describeRuleTool = (
  tool: string,
  context: WorkspaceContext
): Described | null => {
  const { after, before, label } = context;
  const team = label.replace(TRAILING_RULES, "");
  const sentence = "Rules decide which agent picks up new work.";
  switch (tool) {
    case "rules_create":
      return {
        headline: `Add a routing rule to ${theTeam(team)}?`,
        sentence,
        changes: ruleListChanges(before, after),
        yes: "Yes, add it",
      };
    case "rules_update":
      return {
        headline: `Change a routing rule of ${theTeam(team)}?`,
        sentence,
        changes: ruleListChanges(before, after),
        yes: "Yes, change it",
      };
    case "rules_reorder":
      return {
        headline: `Reorder the routing rules of ${theTeam(team)}?`,
        sentence: "The first rule that matches picks the agent.",
        yes: "Yes, reorder them",
      };
    case "rules_delete":
      return {
        headline: `Delete a routing rule of ${theTeam(team)}?`,
        sentence,
        changes: ruleListChanges(before, after),
        yes: "Yes, delete it",
        destructive: true,
      };
    case "rules_set_enabled":
      return after.enabled
        ? {
            headline: `Turn on the rule ${quoted(label)}?`,
            sentence,
            yes: "Yes, turn it on",
          }
        : {
            headline: `Turn off the rule ${quoted(label)}?`,
            sentence,
            yes: "Yes, turn it off",
          };
    default:
      return null;
  }
};

const describeThreadTool = (
  tool: string,
  context: WorkspaceContext
): Described | null => {
  const { after, label } = context;
  const task = quoted(label);
  switch (tool) {
    case "threads_create": {
      const facts: PlainFact[] = [];
      const assignee = stringOf(after.assignee);
      if (assignee) {
        facts.push({ icon: "people", label: "For", items: [assignee] });
      }
      const repo = stringOf(after.repo);
      if (repo) {
        facts.push({ icon: "tools", label: "Works on", items: [repo] });
      }
      return {
        headline: `Start a new task, ${task}?`,
        sentence: asSentence(stringOf(after.brief) ?? ""),
        facts,
        yes: "Yes, start it",
      };
    }
    case "threads_assign": {
      const assignee = stringOf(after.assignee);
      return {
        headline: assignee
          ? `Give ${task} to ${assignee}?`
          : `Unassign ${task}?`,
        yes: assignee ? "Yes, assign it" : "Yes, unassign it",
      };
    }
    case "threads_set_status":
      return {
        headline: `Move ${task} to ${statusText(String(after.status ?? ""))}?`,
        yes: "Yes, move it",
      };
    case "threads_schedule_start":
      return {
        headline: `Start ${task} at ${stringOf(after.local) ?? stringOf(after.scheduledStart) ?? "the set time"}?`,
        yes: "Yes, schedule it",
      };
    case "threads_cancel_scheduled_start":
      return {
        headline: `Cancel the scheduled start of ${task}?`,
        yes: "Yes, cancel it",
      };
    case "threads_update":
      return {
        headline:
          "title" in after
            ? `Rename ${task} to ${quoted(String(after.title))}?`
            : `Update the brief of ${task}?`,
        yes: "Yes, update it",
      };
    default:
      return null;
  }
};

const describeOtherTool = (
  tool: string,
  context: WorkspaceContext
): Described | null => {
  const { after, before, label } = context;
  switch (tool) {
    case "repos_set_role_access":
      return {
        headline: repoAccessHeadline(listOf(after.allowedRoles), label),
        changes: [
          {
            text: "Changes the agents allowed",
            before: listOf(before.allowedRoles).join(", ") || "Any agent",
            after: listOf(after.allowedRoles).join(", ") || "Any agent",
          },
        ],
        yes: "Yes, change it",
      };
    case "repos_update_setup":
      return {
        headline: `Change how ${label} gets set up for agents?`,
        yes: "Yes, change it",
      };
    case "repos_prepare":
      return {
        headline: `Set up ${label} for agents?`,
        sentence: "Builds a ready copy so agents start work faster.",
        yes: "Yes, set it up",
      };
    case "repos_cancel_prep":
      return {
        headline: `Stop setting up ${label}?`,
        yes: "Yes, stop it",
      };
    case "sources_create_webhook":
      return {
        headline: `Add a new source, ${quoted(label)}?`,
        sentence: "Other apps can send events here for your agents to pick up.",
        yes: "Yes, add it",
      };
    case "sources_set_status":
      return after.status === "paused"
        ? {
            headline: `Pause the source ${quoted(label)}?`,
            yes: "Yes, pause it",
          }
        : {
            headline: `Resume the source ${quoted(label)}?`,
            yes: "Yes, resume it",
          };
    case "sources_send_test":
      return {
        headline: `Send a test event to ${quoted(label)}?`,
        yes: "Yes, send it",
      };
    case "signals_set_status":
      return {
        headline: `Mark ${quoted(label)} as ${statusText(String(after.status ?? "")).toLowerCase()}?`,
        yes: "Yes, mark it",
      };
    case "signals_open_thread":
      return {
        headline: `Start a task for ${quoted(label)}?`,
        yes: "Yes, start it",
      };
    case "mcps_set_tools_enabled": {
      const on = added(after.disabledTools, before.disabledTools);
      const off = added(before.disabledTools, after.disabledTools);
      const app = capitalize(words(label));
      if (off.length > 0 && on.length === 0) {
        return {
          headline: `Turn off ${off.length === 1 ? "1 tool" : `${off.length} tools`} of ${app}?`,
          sentence: "Agents can't use them until they are turned back on.",
          facts: [{ icon: "tools", label: "Tools", items: off.map(words) }],
          yes: "Yes, turn them off",
        };
      }
      return {
        headline: `Turn on ${on.length === 1 ? "1 tool" : `${on.length} tools`} of ${app}?`,
        sentence: "Agents can use them again.",
        facts:
          on.length > 0
            ? [{ icon: "tools", label: "Tools", items: on.map(words) }]
            : [],
        yes: "Yes, turn them on",
      };
    }
    case "memory_save":
    case "memory_update":
      return {
        headline: `Save ${quoted(label)} to memory?`,
        yes: "Yes, save it",
      };
    case "memory_archive":
      return {
        headline: `Archive ${quoted(label)} from memory?`,
        yes: "Yes, archive it",
        destructive: true,
      };
    default:
      return null;
  }
};

const DESCRIBERS = [
  describeRoleTool,
  describeOrgChartTool,
  describeTeamTool,
  describeRuleTool,
  describeThreadTool,
  describeOtherTool,
];

const describeWorkspaceChange = (
  purpose: Extract<ApprovalPurpose, { kind: "workspace_change" }>,
  change: ApprovalChange | undefined,
  options: PlainOptions
): PlainApproval => {
  const before = asRecord(change?.before);
  const after = asRecord(change?.after);
  const context: WorkspaceContext = {
    after,
    before,
    input: asRecord(purpose.input),
    label: change?.target.label ?? "this",
    options,
    ref: change?.target.ref ?? "",
  };
  const described =
    DESCRIBERS.map((describe) => describe(purpose.tool, context)).find(
      (item) => item !== null
    ) ?? null;
  const isUpdate = Object.keys(before).length > 0;
  const fallback: Described = {
    headline: `Make a change to ${quoted(context.label)}?`,
    yes: "Approve",
  };
  const picked = described ?? fallback;
  const changes =
    picked.changes ??
    (isUpdate && !picked.sentence
      ? genericChanges(before, after, options)
      : []);
  return {
    ...picked,
    agents: picked.agents ?? [],
    facts: picked.facts ?? [],
    changes,
    details: picked.details ?? detailsOf(before, after, options),
    no: NO,
    destructive: picked.destructive ?? false,
  };
};

// ---- Gated actions ----------------------------------------------------------------

/** `mcp__linear__create_issue` -> { app: "Linear", action: "create issue" }. */
const toolWords = (tool: string): { action: string; app?: string } => {
  const { server, name } = BRIDGED_TOOL.exec(tool)?.groups ?? {};
  return server && name
    ? { app: capitalize(words(server)), action: words(name) }
    : { action: words(tool) };
};

/** The agent's own question and detail, when the headline is ours. */
const agentNote = (source: ApprovalSource): string | undefined => {
  const parts = [source.question.trim(), source.detail.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : undefined;
};

const plain = (
  fields: Pick<PlainApproval, "headline" | "yes"> & Partial<PlainApproval>
): PlainApproval => ({
  agents: [],
  facts: [],
  changes: [],
  details: [],
  no: NO,
  destructive: false,
  ...fields,
});

/**
 * Everything an approval card shows, from the stored approval. Free-form
 * asks (an agent asking before it spends money, posts, deletes...) keep the
 * agent's question as the headline; every structured kind gets a generated
 * one.
 */
export const describeApproval = (
  source: ApprovalSource,
  options: PlainOptions = {}
): PlainApproval => {
  const { purpose } = source;
  const note = agentNote(source);
  switch (purpose?.kind) {
    case "workspace_change":
      return describeWorkspaceChange(purpose, source.change, options);
    case "update_role": {
      const run = purpose.harness
        ? plainRun(purpose.harness, purpose.model)
        : undefined;
      return plain({
        headline: run
          ? `Switch ${purpose.role} to ${run}?`
          : `Change how ${purpose.role} works?`,
        note,
        yes: run ? "Yes, switch it" : "Yes, change it",
        edit: { kind: "role", slug: purpose.role },
      });
    }
    case "open_pr":
      return plain({
        headline: `Share ${purpose.agent}'s work for review?`,
        sentence: `Opens a pull request with ${purpose.agent}'s changes. Nothing is merged yet.`,
        note,
        yes: "Yes, open it",
      });
    case "mark_ready":
      return plain({
        headline: `Mark ${purpose.agent}'s pull request ready for review?`,
        sentence: "Reviewers can start looking. Nothing is merged yet.",
        note,
        yes: "Yes, mark it ready",
      });
    case "merge":
      return plain({
        headline: `Merge ${purpose.agent}'s changes?`,
        sentence: "Adds them to the main version of the project.",
        facts: purpose.overrideCi
          ? [
              {
                icon: "warning",
                label: "Heads up",
                items: ["its checks haven't passed; this merges anyway"],
              },
            ]
          : [],
        note,
        yes: "Yes, merge",
      });
    case "mcp_write": {
      const { app, action } = toolWords(purpose.tool);
      return plain({
        headline: app
          ? `Let the agent ${action} in ${app}?`
          : `Let the agent use ${quoted(action)}?`,
        sentence: "One time only: it asks again next time.",
        note,
        yes: "Yes, allow it",
      });
    }
    case "delegate":
      return plain({
        headline: source.question,
        sentence: asSentence(source.detail),
        yes: "Approve",
        no: "Deny",
      });
    default:
      return plain({
        headline: source.question,
        sentence: asSentence(source.detail),
        yes: "Approve",
        no: "Deny",
      });
  }
};

/** A fact's items as one line: "a, b, c … (+2)". */
export const factLine = (fact: PlainFact, shown = 3): string => {
  const head = fact.items.slice(0, shown).join(", ");
  const rest = fact.items.length - shown;
  return rest > 0 ? `${head}, … (+${rest})` : head;
};

/** Long text the UI clamps behind "Show more". */
export const isLongText = (text: string): boolean => text.length > LONG_TEXT;

/**
 * The purpose as a client needs it: a workspace change's input reduced to
 * the full instructions (the snapshot clips them), nothing else.
 */
export const clientPurpose = (purpose: ApprovalPurpose): ApprovalPurpose => {
  if (purpose.kind !== "workspace_change") {
    return purpose;
  }
  const input = asRecord(purpose.input);
  if (Array.isArray(input.roles)) {
    // A team proposal: each role's card fields, without its instructions.
    const roles = input.roles.map((role) => {
      const { instructions: _long, ...rest } = asRecord(role);
      return rest;
    });
    return { ...purpose, input: { roles } };
  }
  const instructions = stringOf(input.instructions);
  return { ...purpose, input: instructions ? { instructions } : {} };
};
