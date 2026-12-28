/**
 * "What's new" for a desktop release: 1-3 plain lines from the pull
 * requests merged since the previous release, written into latest.json
 * `notes` (.github/workflows/desktop-release.yml). The app shows the first
 * line on its "Update ready" card and all of them under What's new
 * (apps/web/src/lib/desktop-updates.ts `releaseBullets`).
 *
 * Input on stdin: a JSON array of commit messages, oldest first (the
 * GitHub compare API's `.commits[].commit.message`). Output: "- line" rows.
 *
 * Run: gh api repos/OWNER/REPO/compare/A...B --jq '[.commits[].commit.message]' | bun apps/desktop/scripts/release-notes.ts
 */

const MAX_BULLETS = 3;
const MAX_LENGTH = 110;
export const FALLBACK_NOTES = "- Small fixes and improvements";

/** Housekeeping nobody using the app needs to read about. */
const HIDDEN =
  /^(?:chore|ci|build|docs|test|tests|style|refactor|deps)(?:\([^)]*\))?!?:/iu;
const HIDDEN_WORDS = /^(?:bump|release|wip\b|revert "?revert)/iu;
const CONVENTIONAL = /^(?:feat|fix|perf)(?:\([^)]*\))?!?:\s*/iu;
const PR_NUMBER = /\s*\((?:#\d+(?:,\s*)?)+\)\s*$/u;
const MERGE_PR = /^Merge pull request #\d+/u;
const MERGE_BRANCH = /^Merge (?:branch|remote-tracking branch) /u;
const TRAILING_PUNCTUATION = /[.\s]+$/u;
const TRAILING_SEPARATOR = /[,;:]$/u;
const SPACES = /\s+/gu;

/** The line a person wrote for a commit: a squash title, or a merge's PR title. */
export const titleOf = (message: string): string | null => {
  const lines = message
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const [first, ...rest] = lines;
  if (!first || MERGE_BRANCH.test(first)) {
    return null;
  }
  if (MERGE_PR.test(first)) {
    return rest[0] ?? null;
  }
  return first;
};

/** Cuts a long line at a word, with an ellipsis. */
const shorten = (text: string): string => {
  if (text.length <= MAX_LENGTH) {
    return text;
  }
  const cut = text.slice(0, MAX_LENGTH - 1);
  const space = cut.lastIndexOf(" ");
  const words = space > MAX_LENGTH / 2 ? cut.slice(0, space) : cut;
  return `${words.replace(TRAILING_PUNCTUATION, "").replace(TRAILING_SEPARATOR, "")}…`;
};

/**
 * A PR title in plain words: no "(#48)", no "feat(web):" prefix, no
 * trailing period, a capital first letter. Null for housekeeping.
 */
export const cleanTitle = (title: string): string | null => {
  const text = title.replace(SPACES, " ").trim();
  if (text === "" || HIDDEN.test(text) || HIDDEN_WORDS.test(text)) {
    return null;
  }
  const plain = text
    .replace(PR_NUMBER, "")
    .replace(CONVENTIONAL, "")
    .replace(TRAILING_PUNCTUATION, "")
    .trim();
  if (plain === "") {
    return null;
  }
  return shorten(`${plain.charAt(0).toUpperCase()}${plain.slice(1)}`);
};

/** Up to 3 "- line" rows, newest first; a plain fallback when none is left. */
export const releaseNotes = (messages: string[]): string => {
  const seen = new Set<string>();
  const bullets: string[] = [];
  for (const message of [...messages].reverse()) {
    const title = titleOf(message);
    const clean = title ? cleanTitle(title) : null;
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      bullets.push(`- ${clean}`);
    }
    if (bullets.length === MAX_BULLETS) {
      break;
    }
  }
  return bullets.length > 0 ? bullets.join("\n") : FALLBACK_NOTES;
};

const readMessages = (input: string): string[] => {
  if (input.trim() === "") {
    return [];
  }
  const parsed: unknown = JSON.parse(input);
  if (!Array.isArray(parsed)) {
    throw new Error("Expected a JSON array of commit messages on stdin.");
  }
  return parsed.filter((item): item is string => typeof item === "string");
};

if (import.meta.main) {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  const input = Buffer.concat(chunks).toString("utf8");
  process.stdout.write(`${releaseNotes(readMessages(input))}\n`);
}
