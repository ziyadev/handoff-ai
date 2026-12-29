import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { PromptMemory } from "./agentMemoryModel";
import { buildMemoryBlock, MEMORY_RULE } from "./agentMemoryModel";

// An agent's "brain" as a few named files, stored in Handoff's database
// (never on the person's disk), in the style of Hermes-like agents:
// - `AGENT.md`: who it is and how it works (the orchestrator's charter, an
//   agent role's instructions: the same field, shown as a file).
// - `MEMORY.md`: short notes it learned and keeps up to date itself.
// - `USER.md`: what it knows about the people it works for.
// - `skills/<name>/SKILL.md` (+ optional supporting files): its skills,
//   written by the agent itself or installed from the skills marketplace.
// Agents read and change their own files with read/write/edit/delete_file
// (an orchestrator also its own team's agents'); people do the same in the
// Brain tab. Every change keeps its before/after and can be undone. The
// guardrails (approval gates, permission level, permission mode, MCP
// grants) are not files: agents can't change them.
// Pure module (paths, limits, validators, labels): schema.ts and the web
// import it.

export const AGENT_FILE = "AGENT.md";
export const MEMORY_FILE = "MEMORY.md";
export const USER_FILE = "USER.md";
export const SKILL_FILE = "SKILL.md";
/** Files stored in `agentFiles` (AGENT.md lives on the agent's row). */
export const NOTE_FILES = [MEMORY_FILE, USER_FILE] as const;
export type NoteFile = (typeof NOTE_FILES)[number];

/** MEMORY.md / USER.md (they go into every prompt). */
export const NOTE_FILE_MAX = 6000;
/** One skill file written by an agent or a person. */
export const SKILL_TEXT_MAX = 20_000;
/** One change's before/after as stored. */
export const CHANGE_TEXT_MAX = 24_000;
export const REASON_MAX = 300;
/** The thread line's text. */
export const LINE_MAX = 280;
/** History rows read per agent / thread line. */
export const HISTORY_MAX = 50;
/** skills.sh-shaped id of a skill an agent wrote: `custom/<team>/<name>`. */
export const CUSTOM_SKILL_OWNER = "custom";

export const isCustomSkillId = (skillId: string): boolean =>
  skillId.startsWith(`${CUSTOM_SKILL_OWNER}/`);

// ---- Paths -------------------------------------------------------------------------

export type AgentPath =
  | { kind: "agent" }
  | { kind: "note"; file: NoteFile }
  | { file: string; kind: "skill"; skill: string };

const LEADING = /^(?:\.\/|\/)+/u;
const BACKSLASH = /\\/gu;
const SKILL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const PATH_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._+@()-]{0,99}$/u;
const NAME_CHARS = /[^a-z0-9._-]+/gu;
const EDGE_DASHES = /^[-._]+|[-._]+$/gu;

/** A skill folder name from free text ("Fern style video" -> "fern-style-video"). */
export const skillName = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(NAME_CHARS, "-")
    .replace(EDGE_DASHES, "")
    .slice(0, 64);

/** Parses an agent file path; null when it isn't one of the agent's files. */
export const parseAgentPath = (raw: string): AgentPath | null => {
  const path = raw.trim().replace(BACKSLASH, "/").replace(LEADING, "");
  const upper = path.toUpperCase();
  if (upper === AGENT_FILE.toUpperCase()) {
    return { kind: "agent" };
  }
  if (upper === MEMORY_FILE.toUpperCase()) {
    return { kind: "note", file: MEMORY_FILE };
  }
  if (upper === USER_FILE.toUpperCase()) {
    return { kind: "note", file: USER_FILE };
  }
  const parts = path.split("/");
  if (parts[0]?.toLowerCase() !== "skills" || parts.length < 2) {
    return null;
  }
  const skill = skillName(parts[1] ?? "");
  if (!SKILL_NAME.test(skill)) {
    return null;
  }
  const rest = parts.slice(2);
  if (rest.length === 0) {
    return { kind: "skill", skill, file: SKILL_FILE };
  }
  if (
    !rest.every(
      (segment) =>
        PATH_SEGMENT.test(segment) && segment !== "." && segment !== ".."
    )
  ) {
    return null;
  }
  const file = rest.join("/");
  return {
    kind: "skill",
    skill,
    file: file.toUpperCase() === SKILL_FILE.toUpperCase() ? SKILL_FILE : file,
  };
};

export const pathText = (path: AgentPath): string => {
  if (path.kind === "agent") {
    return AGENT_FILE;
  }
  if (path.kind === "note") {
    return path.file;
  }
  return `skills/${path.skill}/${path.file}`;
};

export const PATH_HELP =
  'Paths: "AGENT.md", "MEMORY.md", "USER.md", or "skills/<name>/SKILL.md" (plus supporting files under skills/<name>/).';

// ---- Validators ----------------------------------------------------------------------

export const ownerKindValidator = v.union(
  v.literal("orchestrator"),
  v.literal("role")
);
export type OwnerKind = Infer<typeof ownerKindValidator>;

/** MEMORY.md / USER.md of one agent. */
export const agentFileFields = {
  organizationId: v.string(),
  ownerKind: ownerKindValidator,
  /** `orchestrators` or `agentRoles` id. */
  ownerId: v.string(),
  path: v.string(),
  content: v.string(),
  revision: v.number(),
  updatedAt: v.number(),
  updatedBy: v.string(),
};

export const changeOpValidator = v.union(
  v.literal("write"),
  v.literal("edit"),
  v.literal("delete"),
  v.literal("install")
);
export type ChangeOp = Infer<typeof changeOpValidator>;

/** How to put a change back (agentFiles.undo). */
export const changeUndoValidator = v.union(
  /** AGENT.md: restore `before` into the charter / instructions. */
  v.object({ kind: v.literal("agent") }),
  /** MEMORY.md / USER.md: restore `before`. */
  v.object({ kind: v.literal("note") }),
  /** A skill was added (installed or created): take it off again. */
  v.object({
    kind: v.literal("skill_added"),
    packageId: v.id("skillPackages"),
  }),
  /** A skill was removed: reinstall it from its kept folder. */
  v.object({
    kind: v.literal("skill_removed"),
    snapshotId: v.id("agentFileSnapshots"),
  }),
  /** One file of an agent's own skill: restore `before` ("" = remove it). */
  v.object({ kind: v.literal("skill_file"), packageId: v.id("skillPackages") }),
  /**
   * A memory entry (agentMemories.ts): `before` "" = it was added (forget
   * it again), `after` "" = it was forgotten (bring it back), else put
   * `before` back as its text.
   */
  v.object({ kind: v.literal("memory"), memoryId: v.id("agentMemories") })
);
export type ChangeUndo = Infer<typeof changeUndoValidator>;

export const agentFileChangeFields = {
  organizationId: v.string(),
  /** The team (orchestrator) the changed agent belongs to. */
  teamId: v.id("orchestrators"),
  ownerKind: ownerKindValidator,
  ownerId: v.string(),
  ownerName: v.string(),
  /** The agent changed its own files (else a teammate's, or a person did). */
  self: v.boolean(),
  /** Who: a thread participant key (`fixer`) or `user:<id>`. */
  actorKey: v.string(),
  actorName: v.string(),
  threadId: v.optional(v.id("threads")),
  /** The thread's "updated …" line this change is part of. */
  activityId: v.optional(v.id("threadActivities")),
  /** A worker's own change: its session. */
  sessionId: v.optional(v.id("sessions")),
  path: v.string(),
  op: changeOpValidator,
  /** Short phrase for the thread line, e.g. "added skill fern-documentary". */
  label: v.string(),
  reason: v.string(),
  before: v.string(),
  after: v.string(),
  undo: changeUndoValidator,
  undoneAt: v.optional(v.number()),
  undoneBy: v.optional(v.string()),
};

/** A removed skill's folder, kept so the removal can be undone. */
export const agentFileSnapshotFields = {
  organizationId: v.string(),
  skillId: v.string(),
  source: v.string(),
  slug: v.string(),
  name: v.string(),
  dirName: v.string(),
  description: v.string(),
  installs: v.number(),
  hash: v.union(v.string(), v.null()),
  totalBytes: v.number(),
  files: v.array(v.object({ path: v.string(), contents: v.string() })),
};

export const changeViewValidator = v.object({
  _id: v.id("agentFileChanges"),
  _creationTime: v.number(),
  ownerKind: ownerKindValidator,
  ownerId: v.string(),
  ownerName: v.string(),
  self: v.boolean(),
  actorName: v.string(),
  path: v.string(),
  op: changeOpValidator,
  label: v.string(),
  reason: v.string(),
  before: v.string(),
  after: v.string(),
  threadId: v.union(v.id("threads"), v.null()),
  undone: v.boolean(),
});
export type ChangeView = Infer<typeof changeViewValidator>;

export const fileViewValidator = v.object({
  path: v.string(),
  content: v.string(),
  /** AGENT.md can't be deleted; marketplace skills can't be edited. */
  editable: v.boolean(),
  /** Skills: installed from the marketplace (`owner/repo/name`) or own. */
  source: v.union(v.string(), v.null()),
  description: v.union(v.string(), v.null()),
});
export type FileView = Infer<typeof fileViewValidator>;

// ---- Labels ----------------------------------------------------------------------------

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** The thread line after the actor's name: its own changes, then each teammate it updated. */
export const lineText = (
  changes: readonly { label: string; ownerName: string; self: boolean }[]
): string => {
  const parts: string[] = [];
  for (const change of changes) {
    const part = change.self ? change.label : `updated ${change.ownerName}`;
    if (!parts.includes(part)) {
      parts.push(part);
    }
  }
  return clip(parts.join(" · "), LINE_MAX);
};

export const changeText = (text: string): string => clip(text, CHANGE_TEXT_MAX);

/** Finds `find` exactly once in `text` (edit_file's patch). */
export const patchText = (
  text: string,
  find: string,
  replace: string
): { error: string } | { text: string } => {
  if (!find) {
    return { error: "Give the exact text to replace (find)." };
  }
  const first = text.indexOf(find);
  if (first === -1) {
    return {
      error:
        "That text isn't in the file: read_file it and copy the passage exactly.",
    };
  }
  if (text.indexOf(find, first + find.length) !== -1) {
    return { error: "That text appears more than once: include more of it." };
  }
  return {
    text: `${text.slice(0, first)}${replace}${text.slice(first + find.length)}`,
  };
};

// ---- Prompts --------------------------------------------------------------------------

/** How an orchestrator updates itself (its system prompt's files section). */
export const SELF_UPDATE_RULE =
  'When people give feedback or say "update yourself" or "learn from this", change your own files right now, in this turn, yourself: edit_agent_file or write_agent_file for AGENT.md (how you work), USER.md and MEMORY.md (longer notes about the people and what you learned), a skill (skills/<name>/SKILL.md, or install_skill) for a reusable procedure, and pass agent to do the same for your own team\'s agents. Never delegate a self-update as a task, and never write playbooks, notes or memory into the person\'s folders or a repository: a worker may draft the text, but you save it into the files. Then reply in 2-4 short lines naming exactly which files changed.';

/** The same for a worker (its harness prompt). */
export const WORKER_SELF_UPDATE_RULE =
  "Your own files (AGENT.md: the instructions above; USER.md; MEMORY.md; your skills) live in Handoff, not on disk. When you are told a fact or preference to keep, save it with the Handoff tool remember (one short fact per call; forget drops a wrong one). When you are told to update yourself or learn from feedback, change your files right away with the Handoff tools write_agent_file, edit_agent_file or install_skill. Never write notes, playbooks or memory into the project folder or the repository.";

const NOTE_EMPTY = "(empty)";

const section = (title: string, body: string): string =>
  `=== ${title} ===\n${body.trim() || NOTE_EMPTY}`;

/** The files part of an orchestrator's (or chat persona's) system prompt. */
export const buildBrainSection = (brain: {
  /** Omitted when the prompt already carries it (a chat persona's intro). */
  agent?: string;
  memory: string;
  /** What it remembers (agentMemoryModel.ts), bounded by buildMemoryBlock. */
  remembered?: readonly PromptMemory[];
  skills: readonly { description: string; name: string }[];
  user: string;
}): string => {
  const remembered = buildMemoryBlock(brain.remembered ?? []);
  const skills =
    brain.skills.length > 0
      ? brain.skills
          .map(
            (skill) =>
              `- skills/${skill.name}/SKILL.md${skill.description ? `: ${clip(skill.description, 200)}` : ""}`
          )
          .join("\n")
      : NOTE_EMPTY;
  return [
    "Your files (your brain, stored in Handoff and loaded every turn; read_agent_file reads a skill's steps when the work fits it):",
    ...(brain.agent === undefined ? [] : [section(AGENT_FILE, brain.agent)]),
    ...(remembered ? [remembered] : []),
    section(USER_FILE, brain.user),
    section(MEMORY_FILE, brain.memory),
    section("skills", skills),
    SELF_UPDATE_RULE,
    MEMORY_RULE,
  ].join("\n\n");
};

/** A worker's instructions: AGENT.md, then USER.md and MEMORY.md, then the rule. */
export const workerInstructions = (
  agent: string,
  notes: { memory: string; remembered?: readonly PromptMemory[]; user: string }
): string =>
  [
    agent.trim(),
    buildMemoryBlock(notes.remembered ?? []),
    notes.user.trim()
      ? `What you know about the people (USER.md):\n${notes.user.trim()}`
      : "",
    notes.memory.trim()
      ? `What you learned before (MEMORY.md):\n${notes.memory.trim()}`
      : "",
    WORKER_SELF_UPDATE_RULE,
  ]
    .filter((part) => part.length > 0)
    .join("\n\n");
