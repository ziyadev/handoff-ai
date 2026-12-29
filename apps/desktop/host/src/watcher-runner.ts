/**
 * Runs one routine check in its own short-lived process (watcher-sandbox.ts
 * starts it, with a time and CPU cap, no secrets in its environment and,
 * where the OS allows, no network). Reads `{ code, network, state }` as JSON
 * on stdin and prints one RESULT line.
 *
 * The check only gets `ctx`: read-only files, a short list of read-only
 * system tools (watcher-policy.ts), probes for the things people usually
 * ask about (Wi-Fi, battery, running apps, USB devices) that work the same
 * on Windows, macOS and Linux, a GET-only fetch when the check needs the
 * web, and a small state object kept between checks. Before the code runs,
 * every way to build new code or reach the system is taken away: the names
 * are shadowed, the Function constructors and eval are replaced, and fetch
 * is gone unless allowed. Bundled as resources/watcher-runner.js.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { WatchPlatform } from "./watcher-policy.ts";
import {
  CALL_PREFIX,
  checkCodeProblem,
  commandProblem,
  platformOf,
  RESULT_PREFIX,
} from "./watcher-policy.ts";

const TOOL_OUTPUT_MAX = 256 * 1024;
const READ_MAX = 1024 * 1024;
const READ_DEFAULT = 256 * 1024;
const LIST_MAX = 1000;
const FETCH_TEXT_MAX = 1024 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const STATE_MAX = 16 * 1024;
const DETAILS_MAX = 300;
const KEY_MAX = 200;

interface RunnerInput {
  code: string;
  network: boolean;
  state?: Record<string, unknown>;
}

interface ToolResult {
  code: number;
  stderr: string;
  stdout: string;
}

const platform: WatchPlatform = platformOf();
const home = homedir();
// Captured before the lockdown below takes them away from the check.
const realFetch = globalThis.fetch.bind(globalThis);

const expand = (path: string): string =>
  path === "~" || path.startsWith("~/") || path.startsWith("~\\")
    ? join(home, path.slice(2))
    : path;

let nextCall = 1;
const calls = new Map<number, (result: ToolResult) => void>();

/**
 * Runs a read-only tool through the host (watcher-sandbox.ts): the check's
 * own process has no network namespace of the computer's (Linux
 * `unshare -rn`), so `ip`, `iw`, `iwgetid` would only see an empty one. The
 * host checks the command again and runs it, outside the sandbox.
 */
const run = async (
  command: string,
  args: readonly string[] = []
): Promise<ToolResult> => {
  const list = args.map(String);
  const problem = commandProblem(platform, String(command), list);
  if (problem) {
    throw new Error(problem);
  }
  const id = nextCall;
  nextCall += 1;
  return await new Promise((resolve) => {
    calls.set(id, resolve);
    process.stdout.write(
      `${CALL_PREFIX}${JSON.stringify({ id, command: String(command), args: list })}\n`
    );
  });
};

/** The host's answer to a tool call. */
const answerCall = (line: string): void => {
  try {
    const answer = JSON.parse(line) as Partial<ToolResult> & { id?: number };
    const resolve = calls.get(Number(answer.id));
    if (!resolve) {
      return;
    }
    calls.delete(Number(answer.id));
    resolve({
      code: typeof answer.code === "number" ? answer.code : 1,
      stdout: String(answer.stdout ?? "").slice(0, TOOL_OUTPUT_MAX),
      stderr: String(answer.stderr ?? "").slice(0, TOOL_OUTPUT_MAX),
    });
  } catch {
    // Not an answer: ignored.
  }
};

/** The tool's output, or "" when it's missing or failed. */
const output = async (command: string, args: string[]): Promise<string> => {
  try {
    const result = await run(command, args);
    return result.code === 0 ? result.stdout : "";
  } catch {
    return "";
  }
};

const readText = async (path: string, maxBytes = READ_DEFAULT) => {
  const bytes = await readFile(expand(String(path)));
  return bytes.subarray(0, Math.min(READ_MAX, maxBytes)).toString("utf8");
};

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(expand(String(path)));
    return true;
  } catch {
    return false;
  }
};

const statOf = async (path: string) => {
  try {
    const found = await stat(expand(String(path)));
    return {
      size: found.size,
      modifiedAt: found.mtimeMs,
      isFolder: found.isDirectory(),
    };
  } catch {
    return null;
  }
};

const list = async (folder: string): Promise<string[]> =>
  (await readdir(expand(String(folder)))).slice(0, LIST_MAX);

// ---- Probes: the same answer on every OS --------------------------------------

const WIN_SSID = /^\s*SSID\s*:\s*(?<name>.+?)\s*$/mu;
const MAC_WIFI_DEVICE =
  /Hardware Port: (?:Wi-Fi|AirPort)\s*\nDevice: (?<device>\S+)/u;
const MAC_NETWORK = /Current (?:Wi-Fi|AirPort) Network: (?<name>.+)$/mu;
const MAC_SUMMARY_SSID = /^\s*SSID\s*:\s*(?<name>.+?)\s*$/mu;
const NMCLI_ACTIVE = /^yes:(?<name>.*)$/mu;
const IW_SSID = /^\s*ssid (?<name>.+)$/mu;
const REDACTED = /redacted/iu;
const PERCENT = /(?<percent>\d{1,3})%/u;

const macWifi = async (): Promise<{ name: string | null; note?: string }> => {
  const ports = await output("networksetup", ["-listallhardwareports"]);
  const device = MAC_WIFI_DEVICE.exec(ports)?.groups?.device ?? "en0";
  const network = await output("networksetup", ["-getairportnetwork", device]);
  const name = MAC_NETWORK.exec(network)?.groups?.name?.trim();
  if (name && !REDACTED.test(name)) {
    return { name };
  }
  const summary = await output("ipconfig", ["getsummary", device]);
  const fromSummary = MAC_SUMMARY_SSID.exec(summary)?.groups?.name;
  if (fromSummary && !REDACTED.test(fromSummary)) {
    return { name: fromSummary };
  }
  if (REDACTED.test(network) || REDACTED.test(summary)) {
    return {
      name: null,
      note: "macOS hides the Wi-Fi name until Handoff is allowed Location access (System Settings > Privacy & Security > Location Services).",
    };
  }
  return { name: null };
};

const wifi = async (): Promise<{ name: string | null; note?: string }> => {
  if (platform === "windows") {
    const text = await output("netsh", ["wlan", "show", "interfaces"]);
    return { name: WIN_SSID.exec(text)?.groups?.name ?? null };
  }
  if (platform === "mac") {
    return await macWifi();
  }
  const nm = await output("nmcli", ["-t", "-f", "active,ssid", "dev", "wifi"]);
  const active = NMCLI_ACTIVE.exec(nm)?.groups?.name;
  if (active) {
    return { name: active };
  }
  const iwgetid = (await output("iwgetid", ["-r"])).trim();
  if (iwgetid) {
    return { name: iwgetid };
  }
  // iwgetid (wireless-tools) is gone from many distros; `iw` replaced it.
  const iw = IW_SSID.exec(await output("iw", ["dev"]))?.groups?.name?.trim();
  return { name: iw || null };
};

const linuxBattery = async () => {
  const root = "/sys/class/power_supply";
  const supplies = await list(root).catch(() => [] as string[]);
  const bat = supplies.find((name) => name.startsWith("BAT"));
  const ac = supplies.find(
    (name) => name.startsWith("AC") || name.startsWith("ADP")
  );
  const percent = bat
    ? Number(
        (await readText(join(root, bat, "capacity")).catch(() => "")).trim()
      )
    : Number.NaN;
  const online = ac
    ? (await readText(join(root, ac, "online")).catch(() => "")).trim() === "1"
    : null;
  return {
    percent: Number.isFinite(percent) ? percent : null,
    charging: online,
  };
};

const battery = async (): Promise<{
  charging: boolean | null;
  percent: number | null;
}> => {
  if (platform === "windows") {
    const text = await output("powershell", [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_Battery | Select-Object EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json",
    ]);
    try {
      const parsed = JSON.parse(text) as {
        BatteryStatus?: number;
        EstimatedChargeRemaining?: number;
      };
      return {
        percent: parsed.EstimatedChargeRemaining ?? null,
        charging:
          parsed.BatteryStatus === undefined
            ? null
            : parsed.BatteryStatus === 2,
      };
    } catch {
      return { percent: null, charging: null };
    }
  }
  if (platform === "mac") {
    const text = await output("pmset", ["-g", "batt"]);
    const percent = PERCENT.exec(text)?.groups?.percent;
    return {
      percent: percent ? Number(percent) : null,
      charging: text ? text.includes("AC Power") : null,
    };
  }
  return await linuxBattery();
};

const apps = async (): Promise<string[]> => {
  if (platform === "windows") {
    const text = await output("tasklist", ["/FO", "CSV", "/NH"]);
    return [
      ...new Set(
        text
          .split("\n")
          .map(
            (line) =>
              line.split('","')[0]?.replace(LEADING_QUOTE, "").trim() ?? ""
          )
          .filter(Boolean)
      ),
    ];
  }
  const text = await output("ps", ["-axo", "comm"]);
  return [
    ...new Set(
      text
        .split("\n")
        .slice(1)
        .map((line) => basename(line.trim()))
        .filter(Boolean)
    ),
  ];
};

const LEADING_QUOTE = /^"/u;
const LSUSB_NAME = /ID [0-9a-f]{4}:[0-9a-f]{4}\s+(?<name>.+)$/u;
const PROFILER_NAME = /^\s{4,8}(?<name>[^:]+):\s*$/u;

const usb = async (): Promise<string[]> => {
  if (platform === "linux") {
    return (await output("lsusb", []))
      .split("\n")
      .map((line) => LSUSB_NAME.exec(line)?.groups?.name?.trim() ?? "")
      .filter(Boolean);
  }
  if (platform === "mac") {
    return (await output("system_profiler", ["SPUSBDataType"]))
      .split("\n")
      .map((line) => PROFILER_NAME.exec(line)?.groups?.name?.trim() ?? "")
      .filter(Boolean);
  }
  return (
    await output("powershell", [
      "-NoProfile",
      "-Command",
      "Get-PnpDevice -PresentOnly -Class USB | Select-Object -ExpandProperty FriendlyName",
    ])
  )
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
};

const fetchFor =
  (network: boolean) =>
  async (url: string): Promise<{ status: number; text: string }> => {
    if (!network) {
      throw new Error("This check has no network access.");
    }
    const target = new URL(String(url));
    if (target.protocol !== "https:" && target.protocol !== "http:") {
      throw new Error("Only web pages can be fetched.");
    }
    const response = await realFetch(target, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return {
      status: response.status,
      text: (await response.text()).slice(0, FETCH_TEXT_MAX),
    };
  };

// ---- Lockdown and run ----------------------------------------------------------

/** Names the check's code sees as undefined. */
const SHADOWED = [
  "process",
  "Bun",
  "require",
  "module",
  "exports",
  "globalThis",
  "global",
  "self",
  "window",
  "Function",
  "fetch",
  "WebSocket",
  "XMLHttpRequest",
  "EventSource",
  "navigator",
  "Worker",
  "Deno",
  "Reflect",
  "Proxy",
  "WebAssembly",
] as const;

type CheckFunction = (
  ctx: unknown,
  ...shadowed: undefined[]
) => Promise<unknown>;

const blocked = (): never => {
  throw new Error("Not allowed in a check.");
};

/** Takes away every way to build code from strings, and the network if off. */
const lockDown = (network: boolean): void => {
  const prototypes = [
    Function.prototype,
    Object.getPrototypeOf(async () => undefined),
    Object.getPrototypeOf(function* generator() {
      yield;
    }),
    Object.getPrototypeOf(async function* asyncGenerator() {
      await undefined;
      yield;
    }),
  ] as object[];
  for (const prototype of prototypes) {
    Object.defineProperty(prototype, "constructor", {
      value: blocked,
      writable: false,
      configurable: false,
    });
  }
  Object.defineProperty(globalThis, "eval", {
    value: blocked,
    writable: false,
    configurable: false,
  });
  if (!network) {
    for (const name of [
      "fetch",
      "WebSocket",
      "EventSource",
      "XMLHttpRequest",
    ]) {
      Object.defineProperty(globalThis, name, {
        value: undefined,
        writable: false,
        configurable: false,
      });
    }
  }
};

const compile = (code: string): CheckFunction => {
  const AsyncFunction = Object.getPrototypeOf(async () => undefined)
    .constructor as new (
    ...args: string[]
  ) => CheckFunction;
  return new AsyncFunction("ctx", ...SHADOWED, `"use strict";\n${code}`);
};

const clipState = (state: unknown): Record<string, unknown> => {
  if (typeof state !== "object" || state === null || Array.isArray(state)) {
    return {};
  }
  const text = JSON.stringify(state);
  return text.length <= STATE_MAX
    ? (JSON.parse(text) as Record<string, unknown>)
    : {};
};

/** A check's answer, normalized: `true` and `{ fired: true }` both count. */
const resultOf = (
  value: unknown,
  state: Record<string, unknown>
): Record<string, unknown> => {
  const record =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : { fired: value === true };
  const details =
    typeof record.details === "string"
      ? record.details.slice(0, DETAILS_MAX)
      : undefined;
  const key =
    typeof record.key === "string" || typeof record.key === "number"
      ? String(record.key).slice(0, KEY_MAX)
      : undefined;
  return {
    ok: true,
    fired: record.fired === true,
    ...(details ? { details } : {}),
    ...(key ? { key } : {}),
    state: clipState(state),
  };
};

/** What the system said, by its error code, in words a person reads. */
const PLAIN_CODES: Readonly<Record<string, string>> = {
  ENOENT: "isn't there any more",
  ENOTDIR: "isn't there any more",
  EACCES: "can't be read (no permission)",
  EPERM: "can't be read (no permission)",
  EISDIR: "is a folder, not a file",
};

/**
 * A check's error as a person reads it on the routine page: "A file the
 * check reads isn't there any more: ~/report.txt", not
 * "ENOENT: no such file or directory, open '/home/…/report.txt'".
 */
const plainError = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const { code, path } = error as Error & { code?: unknown; path?: unknown };
  const words = typeof code === "string" ? PLAIN_CODES[code] : undefined;
  if (!words) {
    return error.message;
  }
  const where =
    typeof path === "string" && path.startsWith(home)
      ? `~${path.slice(home.length)}`
      : path;
  return typeof where === "string"
    ? `A file the check reads ${words}: ${where}`
    : `A file the check reads ${words}.`;
};

const print = (result: Record<string, unknown>): void => {
  process.stdout.write(`${RESULT_PREFIX}${JSON.stringify(result)}\n`);
};

/**
 * stdin: the input as the first line, then the host's answers to tool
 * calls, one per line (the host keeps it open while the check runs).
 */
const readInput = async (): Promise<RunnerInput> =>
  await new Promise((resolve, reject) => {
    let buffer = "";
    let input: RunnerInput | undefined;
    const onLine = (line: string): void => {
      if (input) {
        answerCall(line);
        return;
      }
      try {
        input = JSON.parse(line) as RunnerInput;
        resolve(input);
      } catch (error) {
        reject(error);
      }
    };
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => {
      buffer += chunk;
      let end = buffer.indexOf("\n");
      while (end !== -1) {
        onLine(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        end = buffer.indexOf("\n");
      }
    });
    process.stdin.on("end", () => {
      if (buffer.trim()) {
        onLine(buffer);
      }
      buffer = "";
      if (!input) {
        reject(new Error("No input."));
      }
    });
  });

const main = async (): Promise<void> => {
  const input = await readInput();
  const problem = checkCodeProblem(input.code);
  if (problem) {
    print({ ok: false, error: problem });
    return;
  }
  const state = clipState(input.state);
  const network = input.network === true;
  const ctx = Object.freeze({
    platform,
    home,
    state,
    run,
    readText,
    exists,
    stat: statOf,
    list,
    wifi,
    battery,
    apps,
    usb,
    fetch: fetchFor(network),
  });
  let check: CheckFunction;
  try {
    check = compile(input.code);
  } catch (error) {
    print({
      ok: false,
      error: `The check doesn't parse: ${error instanceof Error ? error.message : String(error)}`,
    });
    return;
  }
  lockDown(network);
  try {
    print(resultOf(await check(ctx), state));
  } catch (error) {
    print({
      ok: false,
      error: plainError(error),
    });
  }
};

if (import.meta.main) {
  main()
    .catch((error: unknown) => {
      print({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    })
    .finally(() => process.exit(0));
}
