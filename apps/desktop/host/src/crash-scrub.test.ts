import { expect, test } from "bun:test";
import type { CrashContext } from "./crash-scrub.ts";
import {
  appFrames,
  exampleReport,
  MAX_FRAMES,
  rustFrame,
  scrubCrash,
  toSentryEvent,
} from "./crash-scrub.ts";

const RESOURCES = "/home/dana/.local/share/ai.handoff.desktop/resources";
const CONTEXT: CrashContext = {
  appVersion: "0.1.52",
  arch: "x64",
  os: "linux",
  installId: "0f6f5a5e-3c1b-4a7e-9d1a-6f0e2b9c8d7a",
  appRoots: [RESOURCES],
  webOrigin: "http://127.0.0.1:14000",
};

/** Words that must never appear in anything sent. */
const PRIVATE = [
  "dana",
  "example.com",
  "sk-live",
  "token=",
  "secret",
  "prompt",
  "/home",
  "C:\\",
  "Users",
  "?",
  "notes.txt",
];

const expectNoPrivateData = (value: unknown) => {
  const text = JSON.stringify(value);
  for (const word of PRIVATE) {
    expect(text).not.toContain(word);
  }
};

/** Every key of every object in `value`, with its path. */
const keysOf = (value: unknown, path = ""): string[] => {
  if (Array.isArray(value)) {
    // `frames.` -> `frames[]`
    return value.flatMap((item) => keysOf(item, `${path.slice(0, -1)}[]`));
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  return Object.entries(value).flatMap(([key, item]) => [
    `${path}${key}`,
    ...keysOf(item, `${path}${key}.`),
  ]);
};

const REPORT_KEYS = new Set([
  "source",
  "kind",
  "errorType",
  "frames",
  "frames[]file",
  "frames[]line",
  "frames[]column",
  "frames[]function",
  "errorClass",
  "harness",
  "appVersion",
  "os",
  "arch",
  "installId",
]);

const HOST_STACK = [
  "Error: could not read /home/dana/secret/notes.txt for dana@example.com (token=sk-live-123)",
  `    at readNotes (${RESOURCES}/host.js:120:15)`,
  `    at async Session.run (file://${RESOURCES}/host-chunks/session-ab12.js:44:3)`,
  "    at processTicksAndRejections (node:internal/process/task_queues:95:5)",
  "    at /home/dana/projects/agent-workspace/tool.js:3:9",
  "    at C:\\Users\\dana\\AppData\\evil.js:1:1",
].join("\n");

test("a host error keeps only the app's frames, never the message", () => {
  const report = scrubCrash(
    {
      source: "host",
      kind: "unhandled-rejection",
      errorType: "Error",
      stack: HOST_STACK,
      message: "could not read /home/dana/secret/notes.txt",
      prompt: "fix the bug in my tax return",
      email: "dana@example.com",
      cwd: "/home/dana/projects",
    },
    CONTEXT
  );
  expect(report).toEqual({
    source: "host",
    kind: "unhandled-rejection",
    errorType: "Error",
    frames: [
      { file: "host.js", line: 120, column: 15, function: "readNotes" },
      {
        file: "host-chunks/session-ab12.js",
        line: 44,
        column: 3,
        function: "async Session.run",
      },
    ],
    appVersion: "0.1.52",
    os: "linux",
    arch: "x64",
    installId: CONTEXT.installId,
  });
  expectNoPrivateData(report);
});

test("web frames: only the app's own assets, without query strings", () => {
  const stack = [
    "TypeError: Cannot read properties of undefined (reading 'dana@example.com')",
    "    at ThreadView (http://127.0.0.1:14000/assets/main-3f9a1c.js:1:48213)",
    "    at http://127.0.0.1:14000/assets/vendor-99.js?token=secret:2:10",
    "    at evil (https://example.com/track.js:1:1)",
    "    at chrome-extension://abc/content.js:1:1",
    "render@http://127.0.0.1:14000/assets/main-3f9a1c.js:1:100",
    "@http://127.0.0.1:14000/%2Fhome%2Fdana.js:1:1",
  ].join("\n");
  const frames = appFrames(stack, "web", CONTEXT);
  expect(frames).toEqual([
    {
      file: "assets/main-3f9a1c.js",
      line: 1,
      column: 48_213,
      function: "ThreadView",
    },
    { file: "assets/vendor-99.js", line: 2, column: 10 },
    { file: "assets/main-3f9a1c.js", line: 1, column: 100, function: "render" },
  ]);
  expectNoPrivateData(frames);
});

test("function names that aren't plain identifiers are dropped", () => {
  const stack = `    at dana@example.com is here (${RESOURCES}/host.js:1:2)`;
  expect(appFrames(stack, "host", CONTEXT)).toEqual([
    { file: "host.js", line: 1, column: 2 },
  ]);
});

test("stacks are capped", () => {
  const stack = Array.from(
    { length: MAX_FRAMES + 10 },
    (_, index) => `    at f${index} (${RESOURCES}/host.js:${index + 1}:1)`
  ).join("\n");
  expect(appFrames(stack, "host", CONTEXT)).toHaveLength(MAX_FRAMES);
});

test("rust panics keep our crate's file or a registry crate's, never a home path", () => {
  expect(rustFrame({ file: "src/updater.rs", line: 10, column: 4 })).toEqual({
    file: "src/updater.rs",
    line: 10,
    column: 4,
  });
  expect(
    rustFrame({
      file: "/home/dana/.cargo/registry/src/index.crates.io-6f17d22bba15001f/tauri-2.13.0/src/app.rs",
      line: 7,
    })
  ).toEqual({ file: "tauri-2.13.0/src/app.rs", line: 7 });
  expect(
    rustFrame({
      file: "C:\\Users\\dana\\.cargo\\registry\\src\\index.crates.io-6f17\\tokio-1.0.0\\src\\rt.rs",
      line: 3,
    })
  ).toEqual({ file: "tokio-1.0.0/src/rt.rs", line: 3 });
  expect(
    rustFrame({ file: "/home/dana/code/handoff/src/lib.rs", line: 1 })
  ).toBeUndefined();
  const report = scrubCrash(
    {
      source: "rust",
      kind: "panic",
      errorType: "panic",
      location: { file: "src/lib.rs", line: 9, column: 2 },
      message: "called unwrap on /home/dana/secret",
      payload: "dana@example.com",
      thread: "main",
    },
    CONTEXT
  );
  expect(report?.frames).toEqual([{ file: "src/lib.rs", line: 9, column: 2 }]);
  expectNoPrivateData(report);
});

test("failed agent runs send their class and harness only", () => {
  const report = scrubCrash(
    {
      source: "agent-run",
      errorClass: "auth",
      harness: "claude-code",
      error: "Not logged in · Please run /login for dana@example.com",
      prompt: "my secret plan",
    },
    CONTEXT
  );
  expect(report).toEqual({
    source: "agent-run",
    kind: "run-failed",
    errorType: "AgentRunFailed",
    frames: [],
    errorClass: "auth",
    harness: "claude-code",
    appVersion: "0.1.52",
    os: "linux",
    arch: "x64",
    installId: CONTEXT.installId,
  });
  const unknown = scrubCrash(
    {
      source: "agent-run",
      errorClass: "dana@example.com",
      harness: "/home/dana/bin/x",
    },
    CONTEXT
  );
  expect(unknown?.errorClass).toBe("uncoded");
  expect(unknown?.harness).toBeUndefined();
});

test("every field outside the allowlist is dropped, whatever the input", () => {
  const hostile = {
    source: "web",
    kind: "error; rm -rf /",
    errorType: "Error: dana@example.com",
    stack: HOST_STACK,
    user: { email: "dana@example.com", name: "Dana" },
    url: "http://127.0.0.1:14000/threads/1?token=secret",
    headers: { cookie: "secret" },
    extra: { prompt: "secret prompt" },
    __proto__: { polluted: true },
  };
  for (const source of ["web", "host", "rust", "agent-run"]) {
    const report = scrubCrash({ ...hostile, source }, CONTEXT);
    expect(report).toBeDefined();
    for (const key of keysOf(report)) {
      expect([key, REPORT_KEYS.has(key)]).toEqual([key, true]);
    }
    expect(report?.kind).not.toContain("rm");
    expect(report?.errorType).toBe(
      source === "agent-run" ? "AgentRunFailed" : "Error"
    );
    expectNoPrivateData(report);
  }
});

test("nothing comes out without a source or an install id", () => {
  expect(scrubCrash({ stack: HOST_STACK }, CONTEXT)).toBeUndefined();
  expect(scrubCrash("Error: boom", CONTEXT)).toBeUndefined();
  expect(scrubCrash(null, CONTEXT)).toBeUndefined();
  expect(
    scrubCrash(
      { source: "host" },
      { ...CONTEXT, installId: "dana@example.com" }
    )
  ).toBeUndefined();
});

test("the context is validated too", () => {
  const report = scrubCrash(
    { source: "host" },
    {
      ...CONTEXT,
      appVersion: "/home/dana",
      os: "dana's laptop",
      arch: "dana",
    }
  );
  expect(report).toMatchObject({
    appVersion: "0.0.0",
    os: "unknown",
    arch: "unknown",
  });
  expectNoPrivateData(report);
});

test("the Sentry event holds the report's fields and nothing else", () => {
  const report = scrubCrash(
    { source: "host", kind: "uncaught-exception", stack: HOST_STACK },
    CONTEXT
  );
  if (!report) {
    throw new Error("no report");
  }
  const event = toSentryEvent(report, 1_700_000_000_000);
  expect(Object.keys(event).sort()).toEqual(
    [
      "environment",
      "event_id",
      "exception",
      "level",
      "platform",
      "release",
      "tags",
      "timestamp",
      "user",
    ].sort()
  );
  expect(event.user).toEqual({ id: CONTEXT.installId });
  expect(event.level).toBe("fatal");
  expect(event.platform).toBe("other");
  expect(event.release).toBe("handoff@0.1.52");
  expect(JSON.stringify(event)).not.toContain("message");
  expectNoPrivateData(event);
});

test("the example has the same shape as a real report", () => {
  const example = exampleReport(CONTEXT);
  for (const key of keysOf(example)) {
    expect([key, REPORT_KEYS.has(key)]).toEqual([key, true]);
  }
  expectNoPrivateData(example);
});
