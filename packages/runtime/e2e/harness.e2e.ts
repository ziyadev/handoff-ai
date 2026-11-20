/**
 * Real end-to-end test of the harness runtime Worker against a user's own
 * connected Claude and Codex logins (docs/harness-auth-contract.md).
 * Sends real prompts on the user's plans, so it only runs when configured:
 *
 *   E2E_WORKER_URL=http://localhost:1337 E2E_USER_ID=... E2E_ORG_ID=... \
 *   SERVICE_SECRET=... bun run test:e2e:harness
 *
 * (`SERVICE_SECRET` may also come from `packages/runtime/.env`, which the
 * root script loads; `E2E_SERVICE_SECRET` overrides it.)
 *
 * Persistence: the Claude home is restored from its saved archive after the
 * container is destroyed (`/connection/restart`). With `E2E_RELOAD=1` (local
 * `alchemy dev` only) the test also touches `src/worker.ts`, which makes
 * `alchemy dev` reload the Worker and remove every container, and checks both
 * logins still work afterwards (Claude home from R2, Codex from UserVault).
 */
import { describe, expect, test } from "bun:test";
import { utimes } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const workerUrl = process.env.E2E_WORKER_URL?.replace(/\/+$/u, "");
const userId = process.env.E2E_USER_ID;
const organizationId = process.env.E2E_ORG_ID;
const secret = process.env.E2E_SERVICE_SECRET ?? process.env.SERVICE_SECRET;
const configured = Boolean(workerUrl && userId && organizationId && secret);
const reload = process.env.E2E_RELOAD === "1";

const TOKEN = "HANDOFF_OK";
/** Container start + a real model round trip + write-back. */
const TEST_TIMEOUT_MS = 180_000;
/** `alchemy dev` rebuilds and swaps the Worker within a few seconds. */
const RELOAD_SETTLE_MS = 20_000;
const HARNESSES = ["claude-code", "codex"] as const;
type HarnessId = (typeof HARNESSES)[number];

interface ConnectionTest {
  account?: { email?: string; plan?: string };
  durationMs: number;
  error?: { code: string; message: string };
  ok: boolean;
  reply?: string;
}

const post = async (
  path: string,
  body: Record<string, unknown>,
  auth = true
): Promise<Response> =>
  await fetch(`${workerUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Authorization: `Bearer ${secret}` } : {}),
    },
    body: JSON.stringify(body),
  });

const owner = { userId, organizationId };

const runTest = async (harnessId: HarnessId): Promise<ConnectionTest> => {
  const response = await post("/connection/test", { ...owner, harnessId });
  expect(response.status).toBe(200);
  const result = (await response.json()) as ConnectionTest;
  // Shows up in the test output: pass/fail, reply and duration.
  process.stdout.write(
    `  ${harnessId}: ${JSON.stringify({
      ok: result.ok,
      reply: result.reply,
      durationMs: result.durationMs,
      error: result.error,
    })}\n`
  );
  return result;
};

const expectPassed = (result: ConnectionTest): void => {
  expect(result.error).toBeUndefined();
  expect(result.ok).toBe(true);
  expect(result.reply).toContain(TOKEN);
  expect(result.durationMs).toBeGreaterThan(0);
};

describe.skipIf(!configured)("harness runtime e2e", () => {
  test("rejects requests without the service secret", async () => {
    const response = await post(
      "/connection/test",
      { ...owner, harnessId: "codex" },
      false
    );
    expect(response.status).toBe(401);
  });

  for (const harnessId of HARNESSES) {
    test(`${harnessId}: an unknown user is not logged in`, async () => {
      const response = await post("/connection/test", {
        userId: `e2e-nobody-${crypto.randomUUID()}`,
        organizationId: `e2e-noorg-${crypto.randomUUID()}`,
        harnessId,
      });
      expect(response.status).toBe(200);
      const result = (await response.json()) as ConnectionTest;
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe("not_logged_in");
    });

    test(`${harnessId}: status reports connected`, async () => {
      const response = await post("/connection/status", {
        ...owner,
        harnessId,
      });
      expect(response.status).toBe(200);
      const status = (await response.json()) as { connected: boolean };
      expect(status.connected).toBe(true);
    });

    test(
      `${harnessId}: a real prompt replies ${TOKEN}`,
      async () => {
        expectPassed(await runTest(harnessId));
      },
      TEST_TIMEOUT_MS
    );
  }

  for (const harnessId of HARNESSES) {
    test(
      `${harnessId}: a second run passes (the saved login is still valid)`,
      async () => {
        expectPassed(await runTest(harnessId));
      },
      TEST_TIMEOUT_MS
    );
  }

  test(
    "claude-code: still logged in after its container is destroyed",
    async () => {
      const response = await post("/connection/restart", {
        ...owner,
        harnessId: "claude-code",
      });
      expect(response.status).toBe(200);
      expectPassed(await runTest("claude-code"));
    },
    TEST_TIMEOUT_MS
  );

  test.skipIf(!reload)(
    "both still logged in after a Worker reload",
    async () => {
      const now = new Date();
      const worker = fileURLToPath(
        new URL("../src/worker.ts", import.meta.url)
      );
      await utimes(worker, now, now);
      await sleep(RELOAD_SETTLE_MS);
      const results = await Promise.all(HARNESSES.map(runTest));
      for (const result of results) {
        expectPassed(result);
      }
    },
    TEST_TIMEOUT_MS + RELOAD_SETTLE_MS
  );
});
