/**
 * Process measurements for the stress test (stress.ts): memory and CPU of
 * the host and its children, and processes found by an argument, read from
 * /proc. Linux only (where the stress test runs); elsewhere every reading
 * is undefined and the checks that need one are skipped.
 */
import { readdirSync, readFileSync } from "node:fs";

/** Kernel clock ticks per second (`getconf CLK_TCK`, 100 on Linux). */
const CLOCK_TICKS = 100;
const IS_LINUX = process.platform === "linux";
const PID_NAME = /^\d+$/u;
const RSS_LINE = /^VmRSS:\s+(?<kb>\d+)\s+kB/mu;

const read = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    // Gone, or not readable.
  }
  return undefined;
};

/** Fields of /proc/<pid>/stat after the command name (index 0 = state). */
const statFields = (pid: number): string[] | undefined => {
  const text = read(`/proc/${pid}/stat`);
  if (!text) {
    return;
  }
  return text.slice(text.lastIndexOf(")") + 2).split(" ");
};

export interface ProcSample {
  /** CPU time used so far (user + system), in seconds. */
  cpuSeconds: number;
  rssMB: number;
}

export const sampleProcess = (pid: number): ProcSample | undefined => {
  if (!IS_LINUX) {
    return;
  }
  const fields = statFields(pid);
  const rss = RSS_LINE.exec(read(`/proc/${pid}/status`) ?? "")?.groups?.kb;
  if (!(fields && rss)) {
    return;
  }
  // utime and stime are fields 14 and 15 of stat (11 and 12 here).
  const ticks = Number(fields[11]) + Number(fields[12]);
  return {
    cpuSeconds: ticks / CLOCK_TICKS,
    rssMB: Math.round(Number(rss) / 1024),
  };
};

const allPids = (): number[] =>
  IS_LINUX
    ? readdirSync("/proc")
        .filter((name) => PID_NAME.test(name))
        .map(Number)
    : [];

/** Direct children of `pid`. */
export const childrenOf = (pid: number): number[] =>
  allPids().filter((candidate) => Number(statFields(candidate)?.[1]) === pid);

/** Live processes whose command line contains `arg`. */
export const processesWithArg = (arg: string): number[] =>
  allPids().filter((pid) => {
    const state = statFields(pid)?.[0];
    return state !== "Z" && (read(`/proc/${pid}/cmdline`) ?? "").includes(arg);
  });

/** The direct child of `pid` whose command line contains `needle`. */
export const childWith = (pid: number, needle: string): number | undefined =>
  childrenOf(pid).find((child) =>
    (read(`/proc/${child}/cmdline`) ?? "").includes(needle)
  );
