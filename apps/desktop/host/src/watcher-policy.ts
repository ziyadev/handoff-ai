/**
 * What a routine's written check may do (docs/triggers.md). Pure rules,
 * shared by the sandbox (watcher-sandbox.ts: refuses code before it runs)
 * and the runner (watcher-runner.ts: refuses commands while it runs), and
 * unit-tested (watcher-policy.test.ts).
 *
 * A check is the body of `async (ctx) => {…}` the trigger builder wrote.
 * It may only use `ctx`: no imports, no globals that reach the system, no
 * way to build new code. Commands go through `ctx.run`, which takes a short
 * list of read-only system tools, each with its own argument rules.
 */

/** The runner prints its answer on one line starting with this. */
export const RESULT_PREFIX = "HANDOFF_WATCH_RESULT ";

/** The runner asks the host to run a read-only tool with a line like this. */
export const CALL_PREFIX = "HANDOFF_WATCH_CALL ";

/** Words a check may not contain: each one is a way out of `ctx`. */
const FORBIDDEN_WORDS = [
  "import",
  "require",
  "process",
  "Bun",
  "Deno",
  "globalThis",
  "global",
  "self",
  "window",
  "eval",
  "Function",
  "constructor",
  "prototype",
  "__proto__",
  "Reflect",
  "Proxy",
  "WebAssembly",
  "Worker",
  "SharedArrayBuffer",
  "Atomics",
] as const;

const FORBIDDEN = new RegExp(`\\b(?:${FORBIDDEN_WORDS.join("|")})\\b`, "u");

/** A check's longest allowed body (the backend caps it too). */
export const CHECK_CODE_MAX = 6000;

/** Why the code can't run, or null when it may. */
export const checkCodeProblem = (code: string): string | null => {
  if (code.trim().length === 0) {
    return "The check is empty.";
  }
  if (code.length > CHECK_CODE_MAX) {
    return "The check is too long.";
  }
  const found = FORBIDDEN.exec(code);
  if (found) {
    return `The check may only use ctx (it used "${found[0]}").`;
  }
  return null;
};

export type WatchPlatform = "linux" | "mac" | "windows";

export const platformOf = (
  platform: NodeJS.Platform = process.platform
): WatchPlatform => {
  if (platform === "win32") {
    return "windows";
  }
  return platform === "darwin" ? "mac" : "linux";
};

/** Args are plain words: no shell syntax reaches a tool. */
const SHELL_SYNTAX = /[;&|`$<>\n\r]/u;

type ArgRule = (args: readonly string[]) => boolean;

const anyArgs: ArgRule = () => true;
const noArgs: ArgRule = (args) => args.length === 0;

/** netsh: only `… show …` (never set, add, delete, connect). */
const netshRule: ArgRule = (args) =>
  args.some((arg) => arg.toLowerCase() === "show") &&
  !args.some((arg) =>
    ["set", "add", "delete", "connect", "disconnect", "reset", "dump"].includes(
      arg.toLowerCase()
    )
  );

/** networksetup: only -get… and -list… queries. */
const networksetupRule: ArgRule = (args) =>
  args.length > 0 &&
  (args[0]?.startsWith("-get") === true ||
    args[0]?.startsWith("-list") === true);

/** macOS ipconfig: only reads. */
const macIpconfigRule: ArgRule = (args) =>
  ["getsummary", "getifaddr", "getpacket", "getoption"].includes(args[0] ?? "");

/** pmset: only -g (get). */
const pmsetRule: ArgRule = (args) => args[0] === "-g";

/** scutil: only --nwi, --dns, --proxy, --get. */
const scutilRule: ArgRule = (args) =>
  ["--nwi", "--dns", "--proxy", "--get"].includes(args[0] ?? "");

/** nmcli: listing only (no up/down/add/modify/delete/connect/on/off). */
const NMCLI_WRITES = new Set([
  "up",
  "down",
  "add",
  "modify",
  "delete",
  "del",
  "connect",
  "disconnect",
  "on",
  "off",
  "reload",
  "import",
  "export",
  "rescan",
  "hotspot",
  "set",
  "edit",
]);
const nmcliRule: ArgRule = (args) =>
  !args.some((arg) => NMCLI_WRITES.has(arg.toLowerCase()));

/** iw: `dev`, `<dev> link|info|station dump`. */
const iwRule: ArgRule = (args) =>
  args.every(
    (arg) =>
      !["set", "connect", "disconnect", "del", "add", "scan"].includes(arg)
  );

/** ip: `addr|link|route` with `show` (or nothing). */
const ipRule: ArgRule = (args) =>
  ["addr", "address", "link", "route", "a", "l", "r", "-br", "-j"].includes(
    args[0] ?? ""
  ) &&
  args.every((arg) => !["add", "del", "set", "flush", "change"].includes(arg));

/** upower: -e, -i <device>, -d. */
const upowerRule: ArgRule = (args) =>
  ["-e", "-i", "-d", "--enumerate", "--show-info", "--dump"].includes(
    args[0] ?? ""
  );

/** PowerShell verbs a check may use: they only read. */
const READ_VERBS = new Set([
  "get",
  "select",
  "where",
  "sort",
  "measure",
  "convertto",
  "format",
  "out",
  "test",
]);
const PS_CHAINING = /[;`]/u;
const CMDLET = /\b(?<verb>[A-Za-z]+)-[A-Za-z]+\b/gu;
const PS_ESCAPES =
  /[;&`$]\(|::|\.\w+\s*\(|\[[^\]]*\]::|\b(?:iex|icm|saps|start|invoke|add|set|new|remove|clear|stop|restart)\b/iu;

/** `powershell -NoProfile -Command "<Get-… pipeline>"`, nothing else. */
const powershellRule: ArgRule = (args) => {
  const flags = args.slice(0, -1).map((arg) => arg.toLowerCase());
  const script = args.at(-1) ?? "";
  if (
    !flags.includes("-command") ||
    flags.some(
      (flag) => !["-noprofile", "-noninteractive", "-command"].includes(flag)
    )
  ) {
    return false;
  }
  if (PS_ESCAPES.test(script) || PS_CHAINING.test(script)) {
    return false;
  }
  const verbs = [...script.matchAll(CMDLET)].map(
    (match) => match.groups?.verb?.toLowerCase() ?? ""
  );
  if (verbs.length === 0) {
    return false;
  }
  return verbs.every((verb) => READ_VERBS.has(verb));
};

const SHARED: Readonly<Record<string, ArgRule>> = {
  hostname: noArgs,
  whoami: noArgs,
};

/** The read-only tools per platform, and the arguments each may take. */
export const TOOL_RULES: Readonly<
  Record<WatchPlatform, Readonly<Record<string, ArgRule>>>
> = {
  windows: {
    ...SHARED,
    netsh: netshRule,
    powershell: powershellRule,
    "powershell.exe": powershellRule,
    tasklist: anyArgs,
    ipconfig: (args) =>
      args.every((arg) => arg.startsWith("/all") || arg === ""),
  },
  mac: {
    ...SHARED,
    networksetup: networksetupRule,
    ipconfig: macIpconfigRule,
    pmset: pmsetRule,
    ps: anyArgs,
    pgrep: anyArgs,
    scutil: scutilRule,
    system_profiler: anyArgs,
    ioreg: anyArgs,
    lsappinfo: (args) =>
      ["front", "info", "list", "visibleProcessList"].includes(args[0] ?? ""),
    sw_vers: anyArgs,
    date: noArgs,
    uptime: noArgs,
  },
  linux: {
    ...SHARED,
    nmcli: nmcliRule,
    iwgetid: anyArgs,
    iw: iwRule,
    ip: ipRule,
    upower: upowerRule,
    ps: anyArgs,
    pgrep: anyArgs,
    lsusb: anyArgs,
    xprop: (args) => args.includes("-root") || args.includes("-id"),
    date: noArgs,
    uptime: noArgs,
  },
};

/** Why `command args` may not run in a check, or null when it may. */
export const commandProblem = (
  platform: WatchPlatform,
  command: string,
  args: readonly string[]
): string | null => {
  const rule = TOOL_RULES[platform][command];
  if (!rule) {
    return `${command} isn't one of the read-only tools a check may use.`;
  }
  if (
    args.some((arg) => typeof arg !== "string" || SHELL_SYNTAX.test(arg)) &&
    command !== "powershell" &&
    command !== "powershell.exe"
  ) {
    return "Arguments must be plain words.";
  }
  return rule(args) ? null : `${command} may only read here.`;
};
