import { expect, test } from "bun:test";
import { createServer } from "node:net";
import type { serve } from "bun";
import {
  isPortInUse,
  retryingServe,
  withRetryingServe,
} from "./serve-retry.ts";

const inUse = () =>
  Object.assign(new Error("Failed to start server. Is port 14000 in use?"), {
    code: "EADDRINUSE",
  });

test("a busy port is retried until it is free", () => {
  let calls = 0;
  const slept: number[] = [];
  const retried: unknown[] = [];
  const start = retryingServe(
    (port: number) => {
      calls += 1;
      if (calls < 3) {
        throw inUse();
      }
      return { port };
    },
    {
      sleepSync: (ms) => slept.push(ms),
      onRetry: (error) => retried.push(error),
      everyMs: 10,
    }
  );
  expect(start(14_000)).toEqual({ port: 14_000 });
  expect(calls).toBe(3);
  expect(slept).toEqual([10, 10]);
  expect(retried).toHaveLength(1);
});

test("other errors, and a port busy past the deadline, are thrown", () => {
  const other = retryingServe(
    () => {
      throw new Error("bad tls key");
    },
    { sleepSync: () => undefined }
  );
  expect(() => other(1)).toThrow("bad tls key");

  let clock = 0;
  let calls = 0;
  const busy = retryingServe(
    () => {
      calls += 1;
      throw inUse();
    },
    {
      sleepSync: (ms) => {
        clock += ms;
      },
      now: () => clock,
      retryMs: 1000,
      everyMs: 100,
    }
  );
  expect(() => busy(1)).toThrow("in use");
  expect(calls).toBe(11);
});

test("knows Bun's and node's port-in-use errors", () => {
  expect(isPortInUse(inUse())).toBe(true);
  expect(isPortInUse({ code: "EADDRINUSE" })).toBe(true);
  expect(
    isPortInUse(new Error("Failed to start server. Is port 1 in use?"))
  ).toBe(true);
  expect(isPortInUse(new Error("ECONNREFUSED"))).toBe(false);
  expect(isPortInUse("in use")).toBe(false);
});

const freePort = async (): Promise<number> => {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const address = probe.address();
  await new Promise<void>((done) => probe.close(() => done()));
  return typeof address === "object" && address ? address.port : 0;
};

const HOLD_MS = 400;

/** Bun.serve as the host's servers call it: through the global, patched. */
const bunGlobal = () =>
  (globalThis as unknown as { Bun: { serve: typeof serve } }).Bun;

test("Bun.serve waits out a port held for a moment, then serves on it", async () => {
  const port = await freePort();
  // The retry blocks this thread, so the port is held from another one.
  const holder = new Worker(
    URL.createObjectURL(
      new Blob([
        `const { createServer } = require("node:net");
         const server = createServer();
         server.listen(${port}, "127.0.0.1", () => {
           postMessage("held");
           setTimeout(() => server.close(), ${HOLD_MS});
         });`,
      ])
    )
  );
  await new Promise<void>((done) => {
    holder.addEventListener("message", () => done());
  });
  const { result: server, servers } = await withRetryingServe(() =>
    Promise.resolve(
      bunGlobal().serve({
        hostname: "127.0.0.1",
        port,
        fetch: () => new Response("ok"),
      })
    )
  );
  try {
    expect(servers).toHaveLength(1);
    const response = await fetch(`http://127.0.0.1:${port}/`);
    expect(await response.text()).toBe("ok");
  } finally {
    await server.stop(true);
    holder.terminate();
  }
});
