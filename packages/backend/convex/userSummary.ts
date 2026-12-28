// What a non-technical person reads about their work (the Home chat's task
// cards, its back-report lines, the "Where are we?" summary): plain words
// only. Worker and reviewer reports are written for the lead: file paths,
// spreadsheet cell references, formulas, commands, tool names and limits,
// placeholders and reviewer verdicts. They stay in the task thread (under
// "Details"); anything that crosses into the Home chat goes through
// `plainText` first, which drops every sentence that carries one of them.
// Pure module: the web app imports it too.

/** Absolute paths: `/Users/me/x.md`, `~/x`, `C:\x`, `file://…`. */
const ABSOLUTE_PATH =
  /(?:file:\/\/|(?:^|[\s("'`])(?:~?\/[\w.-]+\/|[A-Za-z]:[\\/]))/u;
/** A file name with an extension, optionally with a line: `guide-fr.html:27`. */
const FILE_NAME =
  /\b[\w.-]+\.(?:[cm]?[jt]sx?|json|ya?ml|toml|md|mdx|html?|css|py|rb|go|rs|sh|sql|csv|xlsx?|ods|docx?|pdf|png|jpe?g|svg|mp4|txt|log|lock|env)(?::\d+)*\b/iu;
/** Relative paths: `dev/test.js`, `src/app`. */
const RELATIVE_PATH = /\b[\w.-]+\/[\w./-]+/u;
/** Spreadsheet references: `Résumé!B20`, `Sheet1!A1:B9`, `B20:C30`. */
const CELL_REF =
  /(?:[\p{L}\w]+!\$?[A-Z]{1,3}\$?\d+)|(?:\b\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+\b)/u;
/** Formulas and code calls: `SUMIFS(H, I, …)`, `=VLOOKUP(`, `fn()`. */
const FORMULA = /(?:=\s*)?\b[A-Z][A-Z0-9_.]{2,}\s*\(|\b[a-z_]\w*\(\)/u;
/** Inline code and fenced blocks. */
const CODE = /`[^`]*`|```/u;
/** Commands and tooling a person never picked. */
const COMMAND =
  /\b(?:re-?ran|ran|run|running|execute[ds]?|npm|npx|bun|bunx|node|pnpm|yarn|pip3?|python3?|brew|apt(?:-get)?|curl|wget|git|gh|cli|mcp|stdout|stderr|exit code|stack trace|sandbox|harness|repo(?:sitory)?|branch|commit|lint|typecheck|regex|json|yaml|api key|token|localhost|127\.0\.0\.1)\b/iu;
/** Tool limits: `caps 10 findings`, `500 chars`, `rate limit`. */
const TOOL_LIMIT =
  /\b(?:caps?|capped|max(?:imum)?|limit(?:ed|s)?|quota)\b[^.]*\d|\b\d+\s*(?:chars?|characters|tokens|findings)\b|\brate[- ]limit/iu;
/** Placeholders left in a draft: `[PHONE]`, `[BRANDS-blank]`. */
const PLACEHOLDER = /\[[A-Z][A-Z0-9 _?-]{2,}\]/u;
/** Reviewer verdicts and internal process words. */
const PROCESS =
  /\b(?:not ready|reviewer|verdict|findings?|test(?:ed|s)? (?:pass|fail)|passes|failing|worker|orchestrator|subagent|tool call|prompt)\b/iu;

const TECHNICAL: readonly RegExp[] = [
  ABSOLUTE_PATH,
  FILE_NAME,
  RELATIVE_PATH,
  CELL_REF,
  FORMULA,
  CODE,
  COMMAND,
  TOOL_LIMIT,
  PLACEHOLDER,
  PROCESS,
];

/** Markdown links keep their label; `HND-12` refs go (the card links the task). */
const MARKDOWN_LINK = /\[(?<label>[^\]]*)\]\([^)]*\)/gu;
const TASK_REF = /\bHND-\d+\b:?/gu;
/** `@reviewer` reads as "reviewer". */
const MENTION = /(?<![\w.])@(?<handle>[a-z][\w-]*)/giu;
const EMPHASIS = /\*\*|__|~~/gu;
const HEADING = /^#{1,6}\s+/gmu;
const LIST_MARK = /^\s*(?:[-*•]|\d+[.)])\s+/gmu;
const WHITESPACE = /\s+/gu;
/** Sentence and clause breaks: a sentence end, a newline, a semicolon. */
const SENTENCE = /(?<=[.!?])\s+|\n+|;\s+/u;
const TRAILING = /[\s,:;–—-]+$/u;
const ELLIPSIS = "…";
const ENDS_SENTENCE = /[.!?…]$/u;

/** Whether `text` carries something only the team should see. */
export const isTechnical = (text: string): boolean =>
  TECHNICAL.some((pattern) => pattern.test(text));

/** Which technical patterns `text` matches (for tests and flags). */
export const technicalBits = (text: string): string[] =>
  TECHNICAL.flatMap((pattern) => {
    const hit = pattern.exec(text);
    return hit ? [hit[0].trim()] : [];
  });

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}${ELLIPSIS}`;

const normalize = (text: string): string =>
  text
    .replace(MARKDOWN_LINK, "$<label>")
    .replace(TASK_REF, "")
    .replace(MENTION, (_whole, handle: string) => handle.replaceAll("-", " "))
    .replace(EMPHASIS, "")
    .replace(HEADING, "")
    .replace(LIST_MARK, "");

const sentenceCase = (text: string): string =>
  text.length > 0 ? `${text[0]?.toUpperCase()}${text.slice(1)}` : text;

/**
 * `text` in plain words for the person: links keep their label, task refs
 * and markdown go, and every sentence that carries a path, cell reference,
 * formula, command, tool name or limit, placeholder or reviewer verdict is
 * dropped. At most `max` characters (clipped on the last kept sentence).
 * "" when nothing plain is left; pass `fallback` for that case.
 */
export const plainText = (
  text: string | undefined,
  max: number,
  fallback = ""
): string => {
  if (!text) {
    return fallback;
  }
  const kept: string[] = [];
  let length = 0;
  for (const raw of normalize(text).split(SENTENCE)) {
    const sentence = raw.replace(WHITESPACE, " ").replace(TRAILING, "").trim();
    if (sentence.length < 2 || isTechnical(sentence)) {
      continue;
    }
    if (length > 0 && length + sentence.length + 1 > max) {
      break;
    }
    kept.push(sentence);
    length += sentence.length + 1;
  }
  const joined = kept
    .map((sentence) =>
      ENDS_SENTENCE.test(sentence) ? sentence : `${sentence}.`
    )
    .join(" ");
  return joined ? clip(sentenceCase(joined), max) : fallback;
};

/** A short label in plain words (a plan item, a title): one line, no period added. */
export const plainLabel = (
  text: string | undefined,
  max: number,
  fallback = ""
): string => {
  const line = normalize(text ?? "")
    .replace(WHITESPACE, " ")
    .replace(TRAILING, "")
    .trim();
  if (!line || isTechnical(line)) {
    return fallback;
  }
  return clip(sentenceCase(line), max);
};

// ---- Outcome over instructions ---------------------------------------------
// A person asked for the thing (a website, a post, a tracker), not a guide to
// making it. A hand-over that is mostly steps for them to follow, or a
// comparison of options for them to pick from, is flagged so the lead does
// the work and keeps only the few steps a person truly must take.

/** Steps a person can take, not their instructions: at most this many. */
export const YOUR_STEPS_MAX = 5;

const STEP_LINE =
  /^\s*(?:\d+[.)]\s+|[-*•]\s+|step\s+\d+\b[:.]?\s*)?(?:go to|click|open|sign (?:up|in)|log ?in|create|register|run|install|upload|drag|drop|choose|select|copy|paste|deploy|connect|add|enter|type|set|configure|push|download|point|update|verify|buy|pay)\b/iu;
const NUMBERED = /^\s*(?:\d+[.)]|step\s+\d+\b)/iu;
const COMPARISON =
  /\b(?:option\s+(?:\d|[a-c]\b|one|two)|vs\.?|versus|alternatively|pros\b|cons\b|comparison|compared to|either\b[^.\n]*\bor\b|on the other hand|you (?:can|could) (?:also|instead))/giu;
const GUIDE_NAME =
  /(?:deploy|guide|how[-_ ]?to|instructions|setup|set-up|tutorial|walkthrough|options|comparison)/iu;

/** Steps for the person in a text: numbered or imperative lines. */
const stepLines = (text: string): string[] =>
  text
    .split("\n")
    .filter((line) => STEP_LINE.test(line) || NUMBERED.test(line));

const comparisonCount = (text: string): number =>
  text.match(COMPARISON)?.length ?? 0;

/**
 * Whether a text handed to a person is mostly a how-to or an option dump:
 * more steps than a person should take, or several options to choose from.
 * A short "Your steps" list (≤ YOUR_STEPS_MAX, one option) passes.
 */
export const isMostlyInstructions = (text: string): boolean => {
  const steps = stepLines(text).length;
  const comparisons = comparisonCount(text);
  return (
    steps > YOUR_STEPS_MAX ||
    comparisons >= 2 ||
    (steps >= 3 && comparisons > 0)
  );
};

/** A file whose name says it's a guide or a comparison (DEPLOY.md, how-to.md). */
export const isGuideFile = (name: string): boolean => GUIDE_NAME.test(name);

const STEP_MAX = 120;
const BULLET = /^\s*[-*•]\s+/u;
const URL_IN_TEXT = /\bhttps?:\/\/[^\s)\]]+/u;
const URLS = /\(?\bhttps?:\/\/[^\s)\]]+\)?/gu;
const LINK_TARGET = /\[[^\]]*\]\((?<href>https?:\/\/[^)\s]+)\)/u;

export interface YourStep {
  /** Where the step happens (a sign-up page), when the question links one. */
  href?: string;
  text: string;
}

/**
 * The person's own steps in a question, as a checklist: its numbered or
 * bulleted lines, plain and short, each with its link, at most
 * YOUR_STEPS_MAX. Empty for a question that isn't a list of steps.
 */
export const yourSteps = (text: string): YourStep[] => {
  const lines = text
    .split("\n")
    .filter((line) => NUMBERED.test(line) || BULLET.test(line));
  if (lines.length < 2) {
    return [];
  }
  return lines.slice(0, YOUR_STEPS_MAX).flatMap((line) => {
    const href =
      LINK_TARGET.exec(line)?.groups?.href ?? URL_IN_TEXT.exec(line)?.[0];
    const words = line
      .replace(LIST_MARK, "")
      .replace(MARKDOWN_LINK, "$<label>")
      .replace(URLS, "")
      .trim();
    const plain = plainText(words, STEP_MAX, "");
    if (!plain) {
      return href ? [{ href, text: "Open the link" }] : [];
    }
    return [href ? { href, text: plain } : { text: plain }];
  });
};
