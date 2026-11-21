/**
 * A worker's Claude Code conversation, kept apart from the workspace
 * snapshot so it survives anything (suspend, stop, failure, a dead
 * container): after every turn, and while Remote Control runs, the
 * transcript (`.claude/projects/<cwd>/<id>.jsonl` plus its per-session
 * directory) goes to R2 as a small zstd tar. Every start restores it when
 * the container lacks it, so the CLI `--resume`s. Only when no transcript
 * exists anywhere does a new conversation start, seeded with a summary of
 * the session from Convex. Never any credentials (only transcript paths).
 * Pure pieces; `session.ts` runs them.
 */
import { AGENT_HOME } from "./repo-prep-spec.ts";
import type { Owner } from "./types.ts";

/** Kept 180 days after the last write (bucket rule in alchemy.run.ts). */
export const TRANSCRIPT_PREFIX = "session-transcripts/v1";
/** ~4k tokens of prior history for a conversation that had to restart. */
export const MAX_HISTORY_SEED = 16_000;

const CLI_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/u;

export const isCliSessionId = (value: unknown): value is string =>
  typeof value === "string" && CLI_SESSION_ID.test(value);

/** One object per CLI conversation of a session, overwritten per upload. */
export const transcriptKey = (
  ref: Owner & { sessionId: string },
  cliSessionId: string
): string => {
  if (!isCliSessionId(cliSessionId)) {
    throw new Error("Invalid CLI session id.");
  }
  return `${TRANSCRIPT_PREFIX}/${ref.organizationId}/${ref.sessionId}/${cliSessionId}.tar.zst`;
};

/** Marks the last upload, so a periodic save skips an unchanged one. */
const markerOf = (cliSessionId: string) =>
  `/tmp/handoff-transcript-${cliSessionId}`;

/**
 * Prints `changed` when the conversation's files changed since the last
 * upload (or none happened yet). `$1` = CLI session id.
 */
export const transcriptChangedCommand = (cliSessionId: string): string[] => [
  "sh",
  "-c",
  [
    `cd ${AGENT_HOME} || exit 0`,
    'm="/tmp/handoff-transcript-$1"',
    '[ -e "$m" ] || { echo changed; exit 0; }',
    'if [ -n "$(find .claude/projects -path "*$1*" -newer "$m" 2>/dev/null | head -n 1)" ]; then echo changed; fi',
    "exit 0",
  ].join("\n"),
  "changed",
  cliSessionId,
];

/**
 * Writes a zstd tar (relative to /home/agent) of the given transcript
 * paths (`$@`, from `transcriptPathsCommand`) to stdout, touching the
 * change marker first. Status handling as the session snapshot.
 */
export const transcriptArchiveCommand = (
  cliSessionId: string,
  paths: readonly string[]
): string[] => [
  "sh",
  "-c",
  [
    `cd ${AGENT_HOME} || exit 90`,
    `touch ${markerOf(cliSessionId)}`,
    "status=/tmp/handoff-transcript-tar-status",
    'rm -f "$status"',
    `{ tar -C ${AGENT_HOME} -cf - "$@"; echo $? > "$status"; } | zstd -3 -q -c`,
    "z=$?",
    't=$(cat "$status" 2>/dev/null || echo 99)',
    'if [ "$t" -ge 2 ]; then echo "tar exited with code $t" >&2; exit 91; fi',
    'if [ "$z" -ne 0 ]; then echo "zstd exited with code $z" >&2; exit 92; fi',
  ].join("\n"),
  "transcript",
  ...paths,
];

/** Unpacks a transcript archive from stdin (only `.claude/projects/`). */
export const transcriptRestoreCommand = (): string[] => [
  "sh",
  "-c",
  `mkdir -p ${AGENT_HOME} && zstd -d -q -c | tar -C ${AGENT_HOME} -xf - --wildcards '.claude/projects/*'`,
];

/** Exit 0 when the conversation's transcript is in the container. */
export const transcriptPresentCommand = (cliSessionId: string): string[] => [
  "sh",
  "-c",
  `cd ${AGENT_HOME} && for f in .claude/projects/*/"$1".jsonl; do [ -s "$f" ] && exit 0; done; exit 1`,
  "present",
  cliSessionId,
];

/** What a start does about the CLI conversation. */
export type ConversationPlan = "resume" | "restore" | "new-seeded" | "new";

/**
 * `resume`: the transcript is here. `restore`: R2 has it. Otherwise a new
 * conversation, `new-seeded` when the session had one before (its history
 * summary goes into the first prompt).
 */
export const conversationPlan = (input: {
  cliSessionId?: string;
  hadConversation: boolean;
  inContainer: boolean;
  inStore: boolean;
}): ConversationPlan => {
  if (input.cliSessionId && input.inContainer) {
    return "resume";
  }
  if (input.cliSessionId && input.inStore) {
    return "restore";
  }
  return input.hadConversation ? "new-seeded" : "new";
};

/**
 * The first prompt of a conversation that had to start over: the session's
 * history summary (from Convex, clamped), then the prompt itself.
 */
export const seededPrompt = (seed: string, prompt: string): string => {
  const history = seed.trim().slice(0, MAX_HISTORY_SEED);
  if (!history) {
    return prompt;
  }
  return [
    "Context: your earlier Claude Code conversation for this task could not be restored. Here is a summary of the session so far; continue from it.",
    "",
    history,
    "",
    "---",
    "",
    prompt,
  ].join("\n");
};

/** Optional `historySeed` on a request: a string, clamped; else undefined. */
export const parseHistorySeed = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0
    ? value.slice(0, MAX_HISTORY_SEED)
    : undefined;
