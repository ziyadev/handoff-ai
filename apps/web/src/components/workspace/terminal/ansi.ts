// ANSI helpers shared by the mock shells: SGR colours (mapped to app tokens in
// xterm-theme.ts), the prompt, and a colouriser for the plain-text output in
// lib/mock-workspace.ts (bun test, git status / diff --stat).

export const CRLF = "\r\n";
/** Home, erase screen and scrollback. */
export const CLEAR_SCREEN = "\u001B[H\u001B[2J\u001B[3J";
export const HIDE_CURSOR = "\u001B[?25l";
export const SHOW_CURSOR = "\u001B[?25h";
/** Erase from the cursor to the end of the screen. */
export const ERASE_BELOW = "\u001B[J";

const sgr =
  (code: string) =>
  (text: string): string =>
    `\u001B[${code}m${text}\u001B[0m`;

export const color = {
  bold: sgr("1"),
  dim: sgr("90"),
  red: sgr("31"),
  green: sgr("32"),
  yellow: sgr("33"),
  blue: sgr("34"),
  boldBlue: sgr("1;34"),
  magenta: sgr("35"),
  cyan: sgr("36"),
};

const ESC = String.fromCodePoint(0x1b);
// Built from a string: an ESC in a regex literal trips the linter.
const ANSI_SEQUENCE = new RegExp(`${ESC}\\[[\\d;?]*[A-Za-z]`, "gu");

export const stripAnsi = (text: string): string =>
  text.replace(ANSI_SEQUENCE, "");

/** Printed width of a string (ANSI stripped; the mock output is all narrow glyphs). */
export const visibleLength = (text: string): number =>
  [...stripAnsi(text)].length;

/** Turns `\n` line breaks into the CRLF a terminal needs. */
export const toCrlf = (text: string): string => text.replace(/\r?\n/gu, CRLF);

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

export interface PromptInfo {
  branch: string;
  /** e.g. `~/storefront`. */
  cwd: string;
  host: string;
  user: string;
}

/** Share of the row the prompt may take before it drops detail. */
const PROMPT_SHARE = 0.7;
const BRANCH_MAX = 18;

const shortBranch = (branch: string) => {
  const tail = branch.split("/").at(-1) ?? branch;
  return tail.length > BRANCH_MAX ? `${tail.slice(0, BRANCH_MAX - 1)}…` : tail;
};

/**
 * `fixer@vm-2c91 ~/storefront (handoff/hnd-88-null-currency) $ `, shortened
 * on narrow terminals so the command still gets most of the row.
 */
export const formatPrompt = (info: PromptInfo, cols: number): string => {
  const shortest = `${color.blue(info.cwd.split("/").at(-1) ?? info.cwd)} $ `;
  const candidates = [
    `${color.green(`${info.user}@${info.host}`)} ${color.blue(info.cwd)} ${color.magenta(`(${info.branch})`)} $ `,
    `${color.blue(info.cwd)} ${color.magenta(`(${shortBranch(info.branch)})`)} $ `,
  ];
  return (
    candidates.find((prompt) => visibleLength(prompt) <= cols * PROMPT_SHARE) ??
    shortest
  );
};

// ---------------------------------------------------------------------------
// Output colouriser
// ---------------------------------------------------------------------------

const PASS_LINE = /^(?<lead>\s*)✓ (?<rest>.*)$/u;
const FAIL_LINE = /^(?<lead>\s*)✗ (?<rest>.*)$/u;
const TIMING = /(?<timing>\[\d+(?:\.\d+)?m?s\])$/u;
const SUMMARY =
  /^(?<mark>[✓✗]) (?<pass>\d+) pass(?<gap>\s+)(?<fail>\d+) fail$/u;
const STAT_ROW = /^(?<head>\s\S.*\|\s+\d+ )(?<plus>\+*)(?<minus>-*)$/u;
const STATUS_SHORT = /^(?<code>\?\?| M| D|A |M |D ) (?<path>.+)$/u;
const BUN_BANNER = /^bun test (?<version>v.+)$/u;
const STACK_FRAME = /^\s+at /u;
const ERROR_LINE = /^\s*\w*Error:/u;
const TEST_FILE = /^\S+\.test\.tsx?:$/u;
const MORE_LINE = /^\s*… /u;

const withTiming = (text: string) => {
  const timing = TIMING.exec(text)?.groups?.timing;
  return timing ? `${text.slice(0, -timing.length)}${color.dim(timing)}` : text;
};

const colorizeSummary = (match: RegExpExecArray) => {
  const { mark = "", pass = "", gap = "", fail = "0" } = match.groups ?? {};
  const failed = Number(fail) > 0;
  const head = failed ? color.red(mark) : color.green(mark);
  const failText = `${fail} fail`;
  return `${head} ${color.green(`${pass} pass`)}${gap}${failed ? color.red(failText) : color.dim(failText)}`;
};

const lineRules: [RegExp, (match: RegExpExecArray) => string][] = [
  [SUMMARY, colorizeSummary],
  [
    PASS_LINE,
    (m) =>
      `${m.groups?.lead ?? ""}${color.green("✓")} ${withTiming(m.groups?.rest ?? "")}`,
  ],
  [
    FAIL_LINE,
    (m) =>
      `${m.groups?.lead ?? ""}${color.red("✗")} ${withTiming(m.groups?.rest ?? "")}`,
  ],
  [
    STAT_ROW,
    (m) =>
      `${m.groups?.head ?? ""}${color.green(m.groups?.plus ?? "")}${color.red(m.groups?.minus ?? "")}`,
  ],
  [
    STATUS_SHORT,
    (m) => `${color.red(m.groups?.code ?? "")} ${m.groups?.path ?? ""}`,
  ],
  [
    BUN_BANNER,
    (m) => `${color.bold("bun test")} ${color.dim(m.groups?.version ?? "")}`,
  ],
  [STACK_FRAME, (m) => color.dim(m.input)],
  [ERROR_LINE, (m) => color.red(m.input)],
  [TEST_FILE, (m) => color.dim(m.input)],
  [MORE_LINE, (m) => color.dim(m.input)],
];

/** Adds the colours a real terminal would show to one plain output line. */
export const colorizeLine = (line: string): string => {
  for (const [pattern, render] of lineRules) {
    const match = pattern.exec(line);
    if (match) {
      return render(match);
    }
  }
  return line;
};
