import type { Infer } from "convex/values";
import { ConvexError, v } from "convex/values";

// What an agent remembers: short facts and preferences ("Invoices go in
// /Accounting", "Reply to members in a friendly tone"), one record each,
// kept by the agent with the `remember` / `forget` tools and by people on
// the agent's page. An entry is the agent's own (`agent`: an agent role) or
// its team's (`team`: every agent of the team and its lead see it). They go
// into every run's prompt within MEMORY_PROMPT_MAX characters; each change
// is kept in the agent's history (agentFileChanges) with Undo, and an
// agent's change shows in the thread as "Remembered: …".
// Longer notes stay in MEMORY.md / USER.md (agentFileModel.ts).
// Pure module (limits, validators, prompt text): schema.ts and the web
// import it.

// ---- Limits ---------------------------------------------------------------------

/** One entry: a sentence or two. */
export const MEMORY_TEXT_MAX = 300;
/** Live entries of one agent. */
export const AGENT_MEMORY_CAP = 60;
/** Live entries shared by one team. */
export const TEAM_MEMORY_CAP = 60;
/** The prompt's "What you remember" block, heading and lines included. */
export const MEMORY_PROMPT_MAX = 2400;
/** The path its changes carry in the history ("Show changes in Memory"). */
export const MEMORY_PATH = "Memory";
/** Matches a `forget` / `replaces` names before it asks for more words. */
const MATCHES_SHOWN = 3;

// ---- Validators -------------------------------------------------------------------

export const memoryScopeValidator = v.union(
  v.literal("agent"),
  v.literal("team")
);
export type MemoryScope = Infer<typeof memoryScopeValidator>;

export const agentMemoryFields = {
  organizationId: v.string(),
  /** The team (orchestrator) it belongs to: the role's team, or the team itself. */
  teamId: v.id("orchestrators"),
  scope: memoryScopeValidator,
  /** `agent` entries: the agent role it belongs to. */
  roleId: v.optional(v.id("agentRoles")),
  text: v.string(),
  /** Where it was learned: the thread, and the worker run when a worker saved it. */
  sourceThreadId: v.optional(v.id("threads")),
  sourceSessionId: v.optional(v.id("sessions")),
  /** `agent:<key>` or `user:<id>`. */
  createdBy: v.string(),
  updatedBy: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
  /** Bumped on every edit; the page sends it back to catch a stale edit. */
  revision: v.number(),
  /** Forgotten (kept so Undo can bring it back). */
  deletedAt: v.optional(v.number()),
};

export const memoryViewValidator = v.object({
  _id: v.id("agentMemories"),
  scope: memoryScopeValidator,
  text: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
  revision: v.number(),
  /** Who saved it: an agent (in a thread or run) or a person. */
  addedBy: v.union(v.literal("agent"), v.literal("person")),
  /** The thread it was learned in ("HND-12"), when it still exists. */
  sourceThreadKey: v.union(v.string(), v.null()),
  sourceThreadId: v.union(v.id("threads"), v.null()),
});
export type MemoryView = Infer<typeof memoryViewValidator>;

// ---- Errors ------------------------------------------------------------------------

export type AgentMemoryErrorCode =
  | "conflict"
  | "invalid"
  | "limit"
  | "not_found";

/** User-facing error (ConvexError data survives prod redaction). */
export const agentMemoryError = (code: AgentMemoryErrorCode, message: string) =>
  new ConvexError({ code, message });

// ---- Text ----------------------------------------------------------------------------

const WHITESPACE_RUN = /\s+/gu;
const TRAILING_STOP = /[.!]+$/u;

/** One line of plain text, trimmed; refused when empty or too long. */
export const checkMemoryText = (value: string): string => {
  const text = value.replace(WHITESPACE_RUN, " ").trim();
  if (!text) {
    throw agentMemoryError("invalid", "Write what it should remember.");
  }
  if (text.length > MEMORY_TEXT_MAX) {
    throw agentMemoryError(
      "invalid",
      `That's too long to remember (${text.length} characters, max ${MEMORY_TEXT_MAX}). Keep it to one or two short sentences.`
    );
  }
  return text;
};

/** How texts compare: case, spacing and a final full stop don't count. */
export const memoryMatchKey = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(WHITESPACE_RUN, " ")
    .trim()
    .replace(TRAILING_STOP, "");

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** The history label and the thread line ("Remembered: …"). */
export const memoryLabel = (
  op: "remember" | "update" | "forget",
  text: string
): string => {
  const shown = clip(text, 160);
  if (op === "forget") {
    return `Forgot: ${shown}`;
  }
  return op === "update" ? `Updated memory: ${shown}` : `Remembered: ${shown}`;
};

/**
 * The entry `ref` names among `entries`: its id, its exact text (case and
 * spacing aside), else the one entry whose text contains it. Refused when
 * nothing or several match, naming a few so the agent can be precise.
 */
export const findMemory = <T extends { _id: string; text: string }>(
  entries: readonly T[],
  ref: string
): T => {
  const trimmed = ref.trim();
  const byId = entries.find((entry) => entry._id === trimmed);
  if (byId) {
    return byId;
  }
  const key = memoryMatchKey(trimmed);
  if (!key) {
    throw agentMemoryError("invalid", "Say which memory: quote its text.");
  }
  const exact = entries.find((entry) => memoryMatchKey(entry.text) === key);
  if (exact) {
    return exact;
  }
  const partial = entries.filter((entry) =>
    memoryMatchKey(entry.text).includes(key)
  );
  if (partial.length === 1 && partial[0]) {
    return partial[0];
  }
  if (partial.length > 1) {
    const names = partial
      .slice(0, MATCHES_SHOWN)
      .map((entry) => `"${clip(entry.text, 80)}"`)
      .join(", ");
    throw agentMemoryError(
      "invalid",
      `Several memories match "${clip(trimmed, 60)}" (${names}). Quote the one you mean.`
    );
  }
  throw agentMemoryError(
    "not_found",
    `Nothing you remember matches "${clip(trimmed, 60)}". Quote it as it is under "What you remember".`
  );
};

// ---- Prompt -------------------------------------------------------------------------

/** One entry as a run's prompt carries it. */
export interface PromptMemory {
  scope: MemoryScope;
  text: string;
}

const HEADING =
  "What you remember (saved with remember, by you or the people; facts and preferences that still hold. Use them, and forget or replace one that is wrong):";

/**
 * The "What you remember" block within `max` characters: the agent's own
 * entries first, then its team's (marked), newest first within each, then
 * how many didn't fit. "" when there is nothing.
 */
export const buildMemoryBlock = (
  entries: readonly PromptMemory[],
  max: number = MEMORY_PROMPT_MAX
): string => {
  if (entries.length === 0) {
    return "";
  }
  const ordered = [
    ...entries.filter((entry) => entry.scope === "agent"),
    ...entries.filter((entry) => entry.scope === "team"),
  ];
  const lines = [HEADING];
  // Room for the "+N more" line, whatever N is.
  const reserve = 64;
  let used = HEADING.length;
  let shown = 0;
  for (const entry of ordered) {
    const line = `- ${entry.text}${entry.scope === "team" ? " (team)" : ""}`;
    if (used + 1 + line.length > max - reserve) {
      break;
    }
    lines.push(line);
    used += 1 + line.length;
    shown += 1;
  }
  const hidden = ordered.length - shown;
  if (hidden > 0) {
    lines.push(`- +${hidden} more not shown (see your Memory page)`);
  }
  return lines.join("\n");
};

/** How an agent keeps its memory (its prompt's files rule). */
export const MEMORY_RULE =
  'When a person tells you a fact or preference to keep ("remember…", "from now on…", "the gym closes at 10pm"), save it right away with remember: one short fact per call, in plain words, no secrets or passwords. When one turns out wrong, call remember with replaces naming it, or forget it. People see each save in the chat and can undo it.';
