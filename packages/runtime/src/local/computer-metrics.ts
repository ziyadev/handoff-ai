/**
 * This computer's vital signs for apps' computer sources (packages/backend
 * appModel.ts `computer`, apps.ts `computerSnapshot`): battery, CPU per
 * core, memory, disks and uptime, read the same way on macOS, Windows and
 * Linux with the OS's own tools. Read-only; nothing an app asks for runs.
 *
 * `GET /computer/metrics` (service secret) answers one reading. CPU use is
 * measured over a short window, so a reading takes about half a second.
 * `HANDOFF_POWER_SUPPLY_DIR` points the Linux battery reader at another
 * `/sys/class/power_supply` (tests and the desktop e2e's fake computer).
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statfsSync } from "node:fs";
import { cpus, freemem, totalmem, uptime } from "node:os";
import { join } from "node:path";
import { errorResponse, isAuthorized } from "../http.ts";

export const COMPUTER_METRICS_PATH = "/computer/metrics";

const GB = 1024 ** 3;
const CPU_WINDOW_MS = 400;
const TOOL_TIMEOUT_MS = 4000;
const DISKS_MAX = 8;
const LINUX_POWER_DIR = "/sys/class/power_supply";
const MAC_BATTERY = /(?<percent>\d+)%;\s*(?<state>[\w ]+);/u;
const TRAILING_SEPARATORS = /[\\/]+$/u;
const SKIPPED_MOUNTS = /^\/(?:proc|sys|dev|run|snap|boot\/efi)(?:\/|$)/u;

export interface ComputerMetrics {
  battery: { charging: boolean; percent: number } | null;
  cores: { core: string; percent: number }[];
  cpuPercent: number;
  disks: { free_gb: number; name: string; total_gb: number; used_gb: number }[];
  memory: { total_gb: number; used_gb: number };
  time: number;
  uptimeHours: number;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

// ---- CPU ------------------------------------------------------------------------------------

interface CoreTimes {
  busy: number;
  total: number;
}

const coreTimes = (): CoreTimes[] =>
  cpus().map(({ times }) => {
    const total = times.user + times.nice + times.sys + times.idle + times.irq;
    return { busy: total - times.idle, total };
  });

/** Each core's use between two samples, as a percent. */
export const coreUsage = (
  before: readonly CoreTimes[],
  after: readonly CoreTimes[]
): number[] =>
  after.map((now, index) => {
    const then = before[index] ?? { busy: 0, total: 0 };
    const total = now.total - then.total;
    return total > 0 ? round1(((now.busy - then.busy) / total) * 100) : 0;
  });

const sampleCpu = async (): Promise<number[]> => {
  const before = coreTimes();
  await new Promise((done) => setTimeout(done, CPU_WINDOW_MS));
  return coreUsage(before, coreTimes());
};

// ---- Memory ---------------------------------------------------------------------------------

const MEM_AVAILABLE = /^MemAvailable:\s+(?<kb>\d+)\s+kB/mu;

const memory = (): ComputerMetrics["memory"] => {
  const total = totalmem();
  let free = freemem();
  if (process.platform === "linux") {
    try {
      const kb = MEM_AVAILABLE.exec(readFileSync("/proc/meminfo", "utf8"))
        ?.groups?.kb;
      free = kb ? Number(kb) * 1024 : free;
    } catch {
      // freemem() it is.
    }
  }
  return { total_gb: round1(total / GB), used_gb: round1((total - free) / GB) };
};

// ---- Disks ----------------------------------------------------------------------------------

const linuxMounts = (): string[] => {
  try {
    const seen = new Set<string>();
    return readFileSync("/proc/mounts", "utf8")
      .split("\n")
      .map((line) => line.split(" "))
      .filter(([device, mount]) => {
        const real = device?.startsWith("/dev/") && !device.includes("loop");
        if (
          !(real && mount) ||
          SKIPPED_MOUNTS.test(mount) ||
          seen.has(device)
        ) {
          return false;
        }
        seen.add(device);
        return true;
      })
      .map(([, mount]) => mount ?? "/");
  } catch {
    return [];
  }
};

const WINDOWS_DRIVES = "CDEFGHIJKLMNOPQRSTUVWXYZ"
  .split("")
  .map((letter) => `${letter}:\\`);

const mountPoints = (): string[] => {
  if (process.platform === "win32") {
    return WINDOWS_DRIVES.filter((drive) => existsSync(drive));
  }
  if (process.platform === "darwin") {
    return ["/", "/System/Volumes/Data"];
  }
  const mounts = linuxMounts();
  return mounts.length > 0 ? mounts : ["/"];
};

const diskName = (mount: string): string => {
  if (mount === "/" || mount === "/System/Volumes/Data") {
    return "Main disk";
  }
  return mount.replace(TRAILING_SEPARATORS, "") || mount;
};

const disks = (): ComputerMetrics["disks"] => {
  const seen = new Set<number>();
  const out: ComputerMetrics["disks"] = [];
  for (const mount of mountPoints()) {
    try {
      const stats = statfsSync(mount);
      const total = stats.blocks * stats.bsize;
      const free = stats.bavail * stats.bsize;
      // One APFS container shows up twice on macOS: keep one.
      if (total <= 0 || seen.has(total)) {
        continue;
      }
      seen.add(total);
      out.push({
        name: diskName(mount),
        total_gb: round1(total / GB),
        free_gb: round1(free / GB),
        used_gb: round1((total - free) / GB),
      });
    } catch {
      // A drive that went away or can't be read is left out.
    }
  }
  return out.slice(0, DISKS_MAX);
};

// ---- Battery --------------------------------------------------------------------------------

const run = (program: string, args: string[]): Promise<string> =>
  new Promise((resolve) => {
    execFile(
      program,
      args,
      { timeout: TOOL_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => resolve(error ? "" : String(stdout))
    );
  });

/** A Linux battery under a power_supply folder (BAT0, BAT1, ...). */
export const linuxBattery = (dir: string): ComputerMetrics["battery"] => {
  try {
    const name = readdirSync(dir).find((entry) => entry.startsWith("BAT"));
    if (!name) {
      return null;
    }
    const read = (file: string) =>
      readFileSync(join(dir, name, file), "utf8").trim();
    const percent = Number(read("capacity"));
    if (!Number.isFinite(percent)) {
      return null;
    }
    const status = read("status").toLowerCase();
    return { percent, charging: status === "charging" || status === "full" };
  } catch {
    return null;
  }
};

/** `pmset -g batt` on a Mac: "-InternalBattery-0 (id=…)	87%; charging; …". */
export const macBattery = (output: string): ComputerMetrics["battery"] => {
  const match = MAC_BATTERY.exec(output)?.groups;
  if (!match) {
    return null;
  }
  const state = (match.state ?? "").trim().toLowerCase();
  return {
    percent: Number(match.percent),
    charging:
      state === "charging" ||
      state === "charged" ||
      state === "finishing charge",
  };
};

/** Win32_Battery as "percent,status" (status 2 = on AC power). */
export const windowsBattery = (output: string): ComputerMetrics["battery"] => {
  const [percent, status] = output.trim().split(",").map(Number);
  return percent !== undefined && Number.isFinite(percent) && output.trim()
    ? { percent, charging: status === 2 || status === 6 }
    : null;
};

const battery = async (): Promise<ComputerMetrics["battery"]> => {
  if (process.platform === "darwin") {
    return macBattery(await run("pmset", ["-g", "batt"]));
  }
  if (process.platform === "win32") {
    return windowsBattery(
      await run("powershell", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        '$b = Get-CimInstance Win32_Battery | Select-Object -First 1; if ($b) { "$($b.EstimatedChargeRemaining),$($b.BatteryStatus)" }',
      ])
    );
  }
  return linuxBattery(process.env.HANDOFF_POWER_SUPPLY_DIR ?? LINUX_POWER_DIR);
};

// ---- One reading ----------------------------------------------------------------------------

export const readComputerMetrics = async (): Promise<ComputerMetrics> => {
  const [cores, power] = await Promise.all([sampleCpu(), battery()]);
  const cpuPercent =
    cores.length > 0
      ? round1(cores.reduce((sum, core) => sum + core, 0) / cores.length)
      : 0;
  return {
    time: Date.now(),
    battery: power,
    cpuPercent,
    cores: cores.map((percent, index) => ({
      core: `CPU ${index + 1}`,
      percent,
    })),
    memory: memory(),
    disks: disks(),
    uptimeHours: round1(uptime() / 3600),
  };
};

/** `/computer/metrics`, or undefined for any other path. */
export const handleComputerMetricsRoute = async (
  request: Request,
  serviceSecret: string
): Promise<Response | undefined> => {
  if (new URL(request.url).pathname !== COMPUTER_METRICS_PATH) {
    return undefined;
  }
  if (request.method !== "GET") {
    return errorResponse(405, "bad_request", "Use GET.");
  }
  if (!isAuthorized(request, serviceSecret)) {
    return errorResponse(401, "unauthorized", "Missing or invalid token.");
  }
  return Response.json(await readComputerMetrics());
};
