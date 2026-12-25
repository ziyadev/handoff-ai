import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileBucket } from "../src/local/platform/file-bucket.ts";
import { HostContainer } from "../src/local/platform/host-container.ts";
import { LocalNamespace } from "../src/local/platform/namespace.ts";
import { LocalStorage } from "../src/local/platform/storage.ts";
import {
  CLAUDE_MCP_FILE,
  mcpTurnSetup,
  mcpWriteCommand,
  mcpWriteInput,
} from "../src/mcp.ts";

const root = mkdtempSync(join(tmpdir(), "handoff-local-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const decoder = new TextDecoder();

test("storage: sql, sync kv and async kv share one database", async () => {
  const storage = new LocalStorage(join(root, "a.sqlite"));
  storage.sql.exec(
    "CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT); CREATE INDEX IF NOT EXISTS t_v ON t(v)"
  );
  storage.sql.exec("INSERT INTO t (id, v) VALUES (?, ?)", 1, "one");
  expect(storage.sql.exec("SELECT v FROM t WHERE id = ?", 1).one()).toEqual({
    v: "one",
  });
  expect(storage.sql.exec("SELECT v FROM t WHERE id = 2").toArray()).toEqual(
    []
  );
  storage.kv.put("state", {
    status: "idle",
    at: 5,
    bytes: new Uint8Array([1]),
  });
  expect(await storage.get<{ status: string }>("state")).toEqual({
    status: "idle",
    at: 5,
    bytes: new Uint8Array([1]),
  });
  await storage.put("other", 3);
  expect([...(await storage.list({ prefix: "oth" })).keys()]).toEqual([
    "other",
  ]);
  expect(storage.kv.delete("state")).toBe(true);
  storage.close();
});

test("alarms fire, persist and clear before the handler runs", async () => {
  const fired: number[] = [];
  class Clock {
    readonly ctx: DurableObjectState;
    constructor(ctx: DurableObjectState) {
      this.ctx = ctx;
    }
    async alarm(): Promise<void> {
      fired.push(Date.now());
      expect(await this.ctx.storage.getAlarm()).toBeNull();
    }
    arm(): Promise<void> {
      return this.ctx.storage.setAlarm(Date.now() + 20);
    }
  }
  const ns = new LocalNamespace("Clock", Clock, {
    dataDir: root,
    log: () => undefined,
  });
  ns.bind({});
  await ns.getByName("c1").arm();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(fired.length).toBe(1);
  ns.shutdown();
});

test("host container maps container paths into its sandbox", async () => {
  const sandbox = join(root, "box");
  const container = new HostContainer({
    root: sandbox,
    pathBefore: [],
    pathAfter: [],
  });
  container.start();
  expect(container.running).toBe(true);
  const process = await container.exec(
    [
      "bash",
      "-c",
      'mkdir -p /home/agent/work && echo hi > /home/agent/work/f && cat /home/agent/work/f && echo "$HOME|$X" && pwd',
    ],
    { env: { X: "/tmp/handoff-x" }, cwd: "/home/agent" }
  );
  const output = await process.output();
  expect(output.exitCode).toBe(0);
  const [hi, envLine, cwd] = decoder.decode(output.stdout).trim().split("\n");
  expect(hi).toBe("hi");
  expect(envLine).toBe(
    `${join(sandbox, "home/agent")}|${join(sandbox, "tmp/handoff-x")}`
  );
  expect(cwd).toBe(join(sandbox, "home/agent"));
  const piped = await container.exec(["cat"], {
    stdin: new Blob(["from stdin"]).stream(),
  });
  expect(decoder.decode((await piped.output()).stdout)).toBe("from stdin");
  const slow = await container.exec(["bash", "-c", "sleep 30"]);
  slow.kill();
  expect(await slow.exitCode).not.toBe(0);
  await container.destroy();
  expect(container.running).toBe(false);
  expect(existsSync(join(sandbox, "home/agent/work/f"))).toBe(false);
});

test("file bucket: put, get, list, multipart, delete", async () => {
  const bucket = new FileBucket(join(root, "blobs"));
  await bucket.put("a/b/one", "hello");
  const one = await bucket.get("a/b/one");
  expect(await new Response(one?.body).text()).toBe("hello");
  const upload = await bucket.createMultipartUpload("a/two");
  const parts = [
    await upload.uploadPart(1, new TextEncoder().encode("ab")),
    await upload.uploadPart(2, new TextEncoder().encode("cd")),
  ];
  await upload.complete(parts);
  expect(await (await bucket.get("a/two"))?.text()).toBe("abcd");
  expect(
    (await bucket.list({ prefix: "a/" })).objects.map((o) => o.key)
  ).toEqual(["a/b/one", "a/two"]);
  await bucket.delete(["a/b/one", "a/two"]);
  expect(await bucket.get("a/two")).toBeNull();
});

test("host container: the MCP config lands in the sandbox's agent home", async () => {
  const sandbox = join(root, "mcp-box");
  const container = new HostContainer({
    root: sandbox,
    pathBefore: [],
    pathAfter: [],
  });
  container.start();
  const setup = mcpTurnSetup("claude-code", [
    { name: "posthog", url: "https://mcp.posthog.com/mcp" },
  ]);
  const write = await container.exec(mcpWriteCommand(), {
    env: { HOME: "/home/agent" },
    stdin: new Blob([mcpWriteInput(setup ?? { args: [], files: [] })]).stream(),
  });
  const output = await write.output();
  expect(decoder.decode(output.stderr)).toBe("");
  expect(output.exitCode).toBe(0);
  expect(existsSync(container.hostPath(CLAUDE_MCP_FILE))).toBe(true);
  await container.destroy();
});
