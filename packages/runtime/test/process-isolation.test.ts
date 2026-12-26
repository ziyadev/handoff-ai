import { afterAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { getPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { HostContainer } from "../src/local/platform/host-container.ts";
import { wipeDirectory } from "../src/local/platform/process-tree.ts";
import { cleanItem, MAX_TOOL_OUTPUT } from "../src/run-spec.ts";
import { lineSplitter } from "../src/run-stream.ts";

const root = mkdtempSync(join(tmpdir(), "handoff-isolation-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const decoder = new TextDecoder();
const IS_POSIX = process.platform !== "win32";
/** os.constants.priority.PRIORITY_BELOW_NORMAL on POSIX (a nice value). */
const BELOW_NORMAL_NICE = 10;

/** Running (a killed process nobody reaped yet is a zombie: not running). */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.at(stat.lastIndexOf(")") + 2) !== "Z";
  } catch {
    return true; // No /proc (macOS): signal 0 is all there is.
  }
};

const container = (name: string): HostContainer => {
  const box = new HostContainer({
    root: join(root, name),
    pathBefore: [],
    pathAfter: [],
  });
  box.start();
  return box;
};

test("line splitter: a long line in many chunks comes out whole", () => {
  const lines = lineSplitter();
  const out: string[] = [];
  const chunk = "x".repeat(64 * 1024);
  for (let index = 0; index < 32; index += 1) {
    out.push(...lines.push(chunk));
  }
  expect(out).toEqual([]);
  out.push(...lines.push("end\na\nb\npartial"));
  expect(out.length).toBe(3);
  expect(out[0]?.length).toBe(32 * 64 * 1024 + 3);
  expect(out.slice(1)).toEqual(["a", "b"]);
  expect(lines.rest()).toBe("partial");
  expect(lines.rest()).toBe("");
});

test("line splitter: a line over the limit is dropped, the next one kept", () => {
  const lines = lineSplitter();
  const big = "y".repeat(1024 * 1024);
  for (let index = 0; index < 9; index += 1) {
    expect(lines.push(big)).toEqual([]);
  }
  expect(lines.push(`${big}\nnext\n`)).toEqual(["next"]);
});

test("a huge tool output is clamped without scanning all of it, secrets still redacted", () => {
  const secret = "s3cr3t-value-0123456789";
  const output = `${"z".repeat(5 * 1024 * 1024)} ${secret} tail`;
  const started = performance.now();
  const item = cleanItem({ type: "tool-result", id: "r1", output }, [secret]);
  expect(performance.now() - started).toBeLessThan(500);
  expect(item.type === "tool-result" && item.output.length).toBe(
    MAX_TOOL_OUTPUT
  );
  expect(item.type === "tool-result" && item.output).toContain("[redacted]");
  expect(item.type === "tool-result" && item.output).not.toContain(secret);
});

test.if(IS_POSIX)(
  "sandbox processes run below the app's priority",
  async () => {
    const box = container("priority");
    const handle = (await box.exec(["sleep", "5"])) as ExecProcess & {
      pid: number;
    };
    expect(getPriority(handle.pid)).toBe(BELOW_NORMAL_NICE);
    await box.destroy();
  }
);

test.if(IS_POSIX)(
  "output ends when the process exits, even if its child holds the pipe",
  async () => {
    const box = container("lingering");
    const handle = await box.exec(["bash", "-c", "sleep 60 & echo $!"]);
    const started = Date.now();
    const output = await handle.output();
    expect(Date.now() - started).toBeLessThan(15_000);
    const child = Number(decoder.decode(output.stdout).trim());
    expect(alive(child)).toBe(true);
    // Tearing the sandbox down stops what the process left running.
    await box.destroy();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(alive(child)).toBe(false);
  },
  20_000
);

test.if(IS_POSIX)(
  "kill stops the whole process tree",
  async () => {
    const box = container("tree");
    const handle = await box.exec(["bash", "-c", "sleep 60 & echo $!; wait"]);
    const reader = handle.stdout?.getReader();
    const first = await reader?.read();
    const child = Number(decoder.decode(first?.value).trim());
    expect(alive(child)).toBe(true);
    handle.kill();
    await handle.exitCode;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(alive(child)).toBe(false);
    await box.destroy();
  },
  20_000
);

test("wiping a sandbox frees its path at once and removes it in the background", async () => {
  const box = container("wipe");
  const write = await box.exec([
    "bash",
    "-c",
    "mkdir -p /home/agent/work && for i in $(seq 1 200); do echo $i > /home/agent/work/f$i; done",
  ]);
  expect((await write.output()).exitCode).toBe(0);
  await box.destroy();
  expect(existsSync(join(root, "wipe"))).toBe(false);
  // The renamed copy goes away shortly after.
  const deadline = Date.now() + 5000;
  const leftovers = () =>
    readdirSync(root).filter((name) => name.startsWith("wipe.trash-"));
  while (leftovers().length > 0 && Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the disk.
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(leftovers()).toEqual([]);
  // A path that isn't there is fine.
  await wipeDirectory(join(root, "never-made"));
});
