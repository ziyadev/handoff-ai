import { afterAll, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CrashReporterOptions } from "./crash-reports.ts";
import {
  createCrashReporter,
  hostCrashInput,
  PENDING_DIR,
  SETTINGS_FILE,
} from "./crash-reports.ts";

/** A stand-in Sentry: records every request it gets. */
const received: { body: string; url: string }[] = [];
const server = createServer((request, response) => {
  let body = "";
  request.setEncoding("utf8");
  request.on("data", (chunk: string) => {
    body += chunk;
  });
  request.on("end", () => {
    received.push({ url: request.url ?? "", body });
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const { port } = server.address() as AddressInfo;
const DSN = `http://e2epublickey@127.0.0.1:${port}/42`;
const INSTALL_ID = /^[0-9a-f-]{36}$/u;

afterAll(() => {
  server.close();
});

let dataDir = "";
let resources = "";

beforeEach(() => {
  received.length = 0;
  dataDir = mkdtempSync(join(tmpdir(), "handoff-crash-"));
  resources = join(dataDir, "resources");
});

const reporter = (overrides: Partial<CrashReporterOptions> = {}) =>
  createCrashReporter({
    appVersion: "0.1.52",
    appRoots: [resources],
    dataDir,
    dsn: DSN,
    webOrigin: "http://127.0.0.1:14000",
    ...overrides,
  });

const secretError = (): Error => {
  const error = new TypeError(
    "failed on /home/dana/notes.txt for dana@example.com token=sk-secret"
  );
  error.stack = [
    `TypeError: ${error.message}`,
    `    at handle (${resources}/host.js:10:5)`,
    "    at /home/dana/code/x.js:1:1",
  ].join("\n");
  return error;
};

const writePanic = (name: string) => {
  const dir = join(dataDir, PENDING_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, name),
    JSON.stringify({
      source: "rust",
      kind: "panic",
      errorType: "panic",
      location: { file: "src/lib.rs", line: 42, column: 7 },
      message: "unwrap on /home/dana/secret",
    })
  );
};

/** The event items of the envelopes received. */
const events = (): Record<string, unknown>[] =>
  received.map(({ body }) => {
    const [, , item] = body.split("\n");
    return JSON.parse(item ?? "{}") as Record<string, unknown>;
  });

const PRIVATE = ["dana", "example.com", "sk-secret", "/home", "notes.txt"];

test("off by default: no setting, no requests, panic files deleted unread", async () => {
  const crash = reporter();
  expect(crash.settings()).toMatchObject({
    configured: true,
    decided: false,
    enabled: false,
  });
  crash.capture(hostCrashInput("uncaught-exception", secretError()));
  crash.capture({ source: "web", errorType: "Error", stack: "x" });
  crash.capture({ source: "agent-run", errorClass: "auth" });
  writePanic("rust-1.json");
  await crash.sweepPending();
  await crash.idle();
  expect(received).toHaveLength(0);
  expect(readdirSync(join(dataDir, PENDING_DIR))).toEqual([]);
  expect(existsSync(join(dataDir, SETTINGS_FILE))).toBe(false);
});

test("turned off after being on: sends nothing and forgets the install id", async () => {
  const crash = reporter();
  crash.setEnabled(true);
  const { installId } = JSON.parse(
    readFileSync(join(dataDir, SETTINGS_FILE), "utf8")
  ) as { installId: string };
  expect(installId).toMatch(INSTALL_ID);
  writePanic("rust-2.json");
  expect(crash.setEnabled(false)).toMatchObject({
    decided: true,
    enabled: false,
  });
  expect(readdirSync(join(dataDir, PENDING_DIR))).toEqual([]);
  crash.capture(hostCrashInput("uncaught-exception", secretError()));
  await crash.idle();
  expect(received).toHaveLength(0);
  expect(readFileSync(join(dataDir, SETTINGS_FILE), "utf8")).not.toContain(
    installId
  );
});

test("no DSN built in: nothing is sent even when switched on", async () => {
  const crash = reporter({ dsn: "" });
  expect(crash.setEnabled(true).configured).toBe(false);
  crash.capture(hostCrashInput("uncaught-exception", secretError()));
  writePanic("rust-3.json");
  await crash.sweepPending();
  await crash.idle();
  expect(received).toHaveLength(0);
});

test("on: scrubbed envelopes reach the endpoint, with the install id only", async () => {
  const crash = reporter();
  crash.setEnabled(true);
  const { installId } = JSON.parse(
    readFileSync(join(dataDir, SETTINGS_FILE), "utf8")
  ) as { installId: string };
  crash.capture(hostCrashInput("uncaught-exception", secretError()));
  crash.capture({
    source: "agent-run",
    errorClass: "usage_limit",
    harness: "codex",
  });
  writePanic("rust-4.json");
  await crash.sweepPending();
  await crash.idle();
  expect(received).toHaveLength(3);
  for (const { url, body } of received) {
    expect(url).toContain("/api/42/envelope/");
    expect(url).toContain("sentry_key=e2epublickey");
    for (const word of PRIVATE) {
      expect(body).not.toContain(word);
    }
  }
  const bySource = new Map(
    events().map((event) => [
      (event.tags as Record<string, string>).source,
      event,
    ])
  );
  expect([...bySource.keys()].sort()).toEqual(["agent-run", "host", "rust"]);
  for (const event of bySource.values()) {
    expect(event.user).toEqual({ id: installId });
  }
  expect(JSON.stringify(bySource.get("host"))).toContain(
    '"filename":"host.js"'
  );
  expect(JSON.stringify(bySource.get("rust"))).toContain(
    '"filename":"src/lib.rs"'
  );
  expect(bySource.get("agent-run")?.tags).toMatchObject({
    error_class: "usage_limit",
    harness: "codex",
  });
  expect(readdirSync(join(dataDir, PENDING_DIR))).toEqual([]);
});

test("the same error is sent once an hour", async () => {
  let now = 1_000_000;
  const crash = reporter({ now: () => now });
  crash.setEnabled(true);
  for (let index = 0; index < 5; index += 1) {
    crash.capture(hostCrashInput("uncaught-exception", secretError()));
  }
  await crash.idle();
  expect(received).toHaveLength(1);
  now += 61 * 60 * 1000;
  crash.capture(hostCrashInput("uncaught-exception", secretError()));
  await crash.idle();
  expect(received).toHaveLength(2);
});

test("a broken settings file reads as off", async () => {
  writeFileSync(join(dataDir, SETTINGS_FILE), "{not json");
  const crash = reporter();
  expect(crash.settings().enabled).toBe(false);
  crash.capture(hostCrashInput("uncaught-exception", secretError()));
  await crash.idle();
  expect(received).toHaveLength(0);
  rmSync(dataDir, { recursive: true, force: true });
});
