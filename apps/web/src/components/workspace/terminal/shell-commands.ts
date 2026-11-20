import type { PromptInfo } from "#/components/workspace/terminal/ansi.ts";
import { color, colorizeLine } from "#/components/workspace/terminal/ansi.ts";
import type { RepoNode, WorkspaceData } from "#/lib/mock-workspace.ts";
import { diffStat, gitStatusShort } from "#/lib/mock-workspace.ts";

// MOCK: the commands the fake shell understands, answered from the session's
// mock sandbox (lib/mock-workspace.ts) so `cat`, `git status` and `bun test`
// agree with the Changes and Files tabs.

export interface ShellContext {
  cols: number;
  data: WorkspaceData;
  history: readonly string[];
  prompt: PromptInfo;
}

/** What running a command does: print now, clear, or stream lines over time. */
export type CommandResult =
  | { kind: "print"; lines: string[] }
  | { kind: "clear" }
  | {
      kind: "stream";
      lines: string[];
      /** Before the first line (startup / compile time). */
      firstDelayMs: number;
      lineDelayMs: number;
    };

const TRAILING_NEWLINE = /\n$/u;
const COUNT_FLAG = /^-\d+$/u;
const TILDE = /^~/u;

const print = (...lines: string[]): CommandResult => ({ kind: "print", lines });

export const COMMANDS = [
  "bun",
  "cat",
  "clear",
  "echo",
  "git",
  "help",
  "history",
  "ls",
  "pwd",
  "whoami",
] as const;

const HELP: [string, string][] = [
  ["ls [path]", "list a directory"],
  ["cat <file>", "print a file"],
  ["git status", "working tree status (-s for short)"],
  ["git diff --stat", "what this session changed"],
  ["git log --oneline -5", "recent commits"],
  ["bun test src/payments", "run the payment tests (Ctrl+C stops)"],
  ["pwd · whoami · echo", ""],
  ["history · clear", "Ctrl+L clears, ↑/↓ walk history"],
];

// ---------------------------------------------------------------------------
// Repo paths
// ---------------------------------------------------------------------------

/** `./src/`, `~/storefront/src` → `src`; the repo root is "". */
const normalizePath = (path: string, cwd: string) => {
  let clean = path.trim();
  if (clean === "~" || clean === cwd) {
    return "";
  }
  if (clean.startsWith(`${cwd}/`)) {
    clean = clean.slice(cwd.length + 1);
  }
  return clean
    .split("/")
    .filter((part) => part !== "" && part !== ".")
    .join("/");
};

export const findNode = (
  tree: RepoNode[],
  path: string
): RepoNode | undefined => {
  let siblings = tree;
  let found: RepoNode | undefined;
  for (const name of path.split("/")) {
    found = siblings.find((node) => node.name === name);
    if (!found) {
      return;
    }
    siblings = found.children ?? [];
  }
  return found;
};

/** Children of a directory path ("" = repo root), or undefined when it is not one. */
export const listDir = (
  tree: RepoNode[],
  path: string
): RepoNode[] | undefined => {
  if (path === "") {
    return tree;
  }
  const node = findNode(tree, path);
  return node?.type === "dir" ? (node.children ?? []) : undefined;
};

/** Lays names out in columns like `ls`, column-major. */
const columns = (names: string[], styled: string[], cols: number) => {
  const width = Math.max(...names.map((name) => name.length)) + 2;
  const perRow = Math.max(1, Math.floor(cols / width));
  const rows = Math.ceil(names.length / perRow);
  const lines: string[] = [];
  for (let row = 0; row < rows; row += 1) {
    let line = "";
    for (let col = 0; col < perRow; col += 1) {
      const index = col * rows + row;
      const name = names[index];
      if (name !== undefined) {
        line += `${styled[index]}${" ".repeat(width - name.length)}`;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
};

export const formatColumns = (names: string[], cols: number) =>
  names.length > 0 ? columns(names, names, cols) : [];

const ls = (args: string[], ctx: ShellContext): CommandResult => {
  const targets = args.filter((arg) => !arg.startsWith("-"));
  const path = normalizePath(targets[0] ?? "", ctx.prompt.cwd);
  const entries = listDir(ctx.data.tree, path);
  if (entries) {
    const names = entries.map((entry) => entry.name);
    const styled = entries.map((entry) =>
      entry.type === "dir" ? color.boldBlue(entry.name) : entry.name
    );
    return print(...(names.length > 0 ? columns(names, styled, ctx.cols) : []));
  }
  const node = findNode(ctx.data.tree, path);
  return node
    ? print(path)
    : print(`ls: cannot access '${targets[0]}': No such file or directory`);
};

const cat = (args: string[], ctx: ShellContext): CommandResult => {
  const targets = args.filter((arg) => !arg.startsWith("-"));
  if (targets.length === 0) {
    return print("usage: cat <file>  (try: cat src/payments/format.ts)");
  }
  const lines: string[] = [];
  for (const target of targets) {
    const path = normalizePath(target, ctx.prompt.cwd);
    const contents = ctx.data.files[path];
    if (contents !== undefined) {
      lines.push(...contents.replace(TRAILING_NEWLINE, "").split("\n"));
    } else if (listDir(ctx.data.tree, path)) {
      lines.push(`cat: ${target}: Is a directory`);
    } else {
      lines.push(`cat: ${target}: No such file or directory`);
    }
  }
  return print(...lines);
};

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

const gitStatus = (args: string[], ctx: ShellContext): CommandResult => {
  const { changes, branch } = ctx.data;
  if (args.includes("-s") || args.includes("--short")) {
    return print(...gitStatusShort(changes).map(colorizeLine));
  }
  const tracked = changes.filter((file) => file.status !== "added");
  const added = changes.filter((file) => file.status === "added");
  const lines = [`On branch ${branch}`];
  if (changes.length === 0) {
    return print(...lines, "nothing to commit, working tree clean");
  }
  if (tracked.length > 0) {
    lines.push(
      "Changes not staged for commit:",
      '  (use "git add <file>..." to update what will be committed)',
      ...tracked.map((file) =>
        color.red(
          `\t${file.status === "deleted" ? "deleted: " : "modified:"}   ${file.path}`
        )
      ),
      ""
    );
  }
  if (added.length > 0) {
    lines.push(
      "Untracked files:",
      '  (use "git add <file>..." to include in what will be committed)',
      ...added.map((file) => color.red(`\t${file.path}`)),
      ""
    );
  }
  lines.push(
    'no changes added to commit (use "git add" and/or "git commit -a")'
  );
  return print(...lines);
};

const gitDiff = (args: string[], ctx: ShellContext): CommandResult => {
  const stat = diffStat(ctx.data.changes).map(colorizeLine);
  if (stat.length === 0) {
    return print();
  }
  return args.includes("--stat")
    ? print(...stat)
    : print(
        ...stat,
        "",
        color.dim("# The full diff is in the Changes tab (⌘1).")
      );
};

const BASE_SUBJECT =
  "feat(checkout): route saved cards to Paystream behind a flag";
const OLDER_COMMITS: [string, string][] = [
  ["5d0be14", "fix(cart): keep the promo code across sessions"],
  ["c7a3f02", "chore(deps): bump stripe to 17.4.0"],
  ["9e41d7a", "refactor(payments): extract provider clients"],
  ["2b8f6c3", "feat(orders): store the provider on each order"],
  ["e06a9d1", "test(checkout): cover the guest checkout flow"],
];

// Repos without hand-written history get a neutral one.
const GENERIC_BASE_SUBJECT = "chore: merge release branch";
const GENERIC_COMMITS: [string, string][] = [
  ["5d0be14", "fix: handle empty responses from the API client"],
  ["c7a3f02", "chore(deps): bump dependencies"],
  ["9e41d7a", "docs: update the README"],
  ["2b8f6c3", "test: cover the happy path"],
  ["e06a9d1", "ci: cache bun install"],
];
const STOREFRONT = "acme/storefront";

/** A stable 7-char "sha" for the session's own commit. */
const SHA_SPACE = 16 ** 7;
const shortSha = (seed: string) => {
  let hash = 7;
  for (const char of seed) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % SHA_SPACE;
  }
  return hash.toString(16).padStart(7, "0");
};

const refs = (...names: string[]) =>
  `${color.yellow("(")}${names.join(color.yellow(", "))}${color.yellow(")")}`;

const gitLog = (args: string[], ctx: ShellContext): CommandResult => {
  const { base, branch, pr, changes, repo } = ctx.data;
  const storefront = repo === STOREFRONT;
  const countArg = args.find((arg) => COUNT_FLAG.test(arg));
  const nIndex = args.indexOf("-n");
  const limit = Number(
    countArg?.slice(1) ?? (nIndex >= 0 ? args[nIndex + 1] : undefined) ?? 10
  );
  const head = color.cyan(`HEAD -> ${color.green(branch)}`);
  const origin = color.red(`origin/${base.branch}`);
  const local = color.green(base.branch);
  const own =
    pr && changes.length > 0
      ? [`${color.yellow(shortSha(branch))} ${refs(head)} ${pr.title}`]
      : [];
  const baseRefs =
    own.length > 0 ? refs(origin, local) : refs(head, origin, local);
  const lines = [
    ...own,
    `${color.yellow(base.sha)} ${baseRefs} ${storefront ? BASE_SUBJECT : GENERIC_BASE_SUBJECT}`,
    ...(storefront ? OLDER_COMMITS : GENERIC_COMMITS).map(
      ([sha, subject]) => `${color.yellow(sha)} ${subject}`
    ),
  ];
  return print(
    ...lines.slice(0, Number.isFinite(limit) && limit > 0 ? limit : 10)
  );
};

const git = (args: string[], ctx: ShellContext): CommandResult => {
  const [sub, ...rest] = args;
  switch (sub) {
    case "status":
      return gitStatus(rest, ctx);
    case "diff":
      return gitDiff(rest, ctx);
    case "log":
      return gitLog(rest, ctx);
    case "branch":
      return print(
        `* ${color.green(ctx.data.branch)}`,
        `  ${ctx.data.base.branch}`
      );
    case undefined:
      return print(
        "usage: git <command> [<args>]  (status, diff --stat, log, branch)"
      );
    default:
      return print(`git: '${sub}' is not a git command. See 'git --help'.`);
  }
};

// ---------------------------------------------------------------------------
// bun
// ---------------------------------------------------------------------------

const GENERIC_TEST_OUTPUT = [
  "bun test v1.3.2 (b4b7cc66)",
  "",
  "src/payments/__tests__/format.test.ts:",
  "✓ formatAmount > formats minor units in the given locale [0.41ms]",
  "",
  "src/payments/__tests__/paystream.test.ts:",
  "✓ createPaystreamCharge > charges a new card in the card's currency [1.12ms]",
  "✓ createPaystreamCharge > formats a saved-card charge [0.38ms]",
  "",
  "  … 45 more passing tests in 6 files",
  "",
  "✓ 48 pass  0 fail",
];
const TEST_STARTUP_MS = 420;
const TEST_LINE_MS = 70;

const bun = (args: string[], ctx: ShellContext): CommandResult => {
  const [sub] = args;
  if (sub === "test") {
    // Same output the agent got, so the two shells agree.
    const step = ctx.data.terminal.steps.find((candidate) =>
      candidate.command.startsWith("bun test")
    );
    return {
      kind: "stream",
      lines: step?.output ?? GENERIC_TEST_OUTPUT,
      firstDelayMs: TEST_STARTUP_MS,
      lineDelayMs: step?.lineDelayMs ?? TEST_LINE_MS,
    };
  }
  if (sub === "--version" || sub === "-v") {
    return print("1.3.2");
  }
  if (sub === undefined) {
    return print(
      "Bun is a fast JavaScript runtime. Try: bun test src/payments"
    );
  }
  return print(`error: Script not found "${sub}"`);
};

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

const help = (): CommandResult => {
  const width = Math.max(...HELP.map(([usage]) => usage.length)) + 3;
  return print(
    color.bold("Commands in this sandbox"),
    ...HELP.map(
      ([usage, about]) => `  ${usage.padEnd(width)}${color.dim(about)}`
    )
  );
};

const home = (prompt: PromptInfo) =>
  prompt.cwd.replace(TILDE, `/home/${prompt.user}`);

const WHITESPACE = /\s+/u;

/** Runs one command line against the mock sandbox. */
export const runCommand = (line: string, ctx: ShellContext): CommandResult => {
  const [name = "", ...args] = line.trim().split(WHITESPACE);
  switch (name) {
    case "":
      return print();
    case "ls":
      return ls(args, ctx);
    case "cat":
      return cat(args, ctx);
    case "git":
      return git(args, ctx);
    case "bun":
      return bun(args, ctx);
    case "pwd":
      return print(home(ctx.prompt));
    case "whoami":
      return print(ctx.prompt.user);
    case "echo":
      return print(args.join(" "));
    case "history":
      return print(
        ...ctx.history.map(
          (entry, index) => `${String(index + 1).padStart(5)}  ${entry}`
        )
      );
    case "clear":
      return { kind: "clear" };
    case "help":
      return help();
    case "exit":
    case "logout":
      return print(color.dim("Close this shell with × on its tab."));
    default:
      return print(`bash: ${name}: command not found`);
  }
};

/** Longest prefix every candidate shares (for Tab completion). */
export const commonPrefix = (values: string[]): string => {
  const [first = "", ...rest] = values;
  let end = first.length;
  for (const value of rest) {
    let index = 0;
    while (index < end && value[index] === first[index]) {
      index += 1;
    }
    end = index;
  }
  return first.slice(0, end);
};

/** Tab-completion candidates for the last word of `line`. */
export const completionsFor = (
  line: string,
  ctx: Pick<ShellContext, "data" | "prompt">
): string[] => {
  const words = line.split(" ");
  const word = words.at(-1) ?? "";
  if (words.length === 1) {
    return COMMANDS.filter((command) => command.startsWith(word));
  }
  const slash = word.lastIndexOf("/");
  const dir = slash >= 0 ? word.slice(0, slash) : "";
  const entries = listDir(ctx.data.tree, normalizePath(dir, ctx.prompt.cwd));
  const prefix = slash >= 0 ? `${dir}/` : "";
  return (entries ?? [])
    .map((node) => `${prefix}${node.name}${node.type === "dir" ? "/" : ""}`)
    .filter((candidate) => candidate.startsWith(word));
};
