/**
 * Real end-to-end test of the harness runtime Worker against a user's own
 * connected harnesses (single-token model, docs/harness-auth-plan.md "Interfaces").
 * Sends real prompts on the user's plans, so it only runs when configured:
 *
 *   E2E_WORKER_URL=http://localhost:1337 E2E_USER_ID=... E2E_ORG_ID=... \
 *   SERVICE_SECRET=... bun run test:e2e:harness
 *
 * (`SERVICE_SECRET` may also come from `packages/runtime/.env`, which the
 * root script loads; `E2E_SERVICE_SECRET` overrides it.) `E2E_HARNESSES`
 * (comma-separated) limits the run, default: claude-code,github-copilot,cursor.
 * `E2E_PARALLEL` sets the parallel runs per harness (default 5).
 *
 * Every run gets a fresh container with the stored token as an env var;
 * tokens never refresh, so the parallel runs prove one token is safe to use
 * from many containers at once.
 */
import { describe, expect, test } from "bun:test";

const workerUrl = process.env.E2E_WORKER_URL?.replace(/\/+$/u, "");
const userId = process.env.E2E_USER_ID;
const organizationId = process.env.E2E_ORG_ID;
const secret = process.env.E2E_SERVICE_SECRET ?? process.env.SERVICE_SECRET;
const configured = Boolean(workerUrl && userId && organizationId && secret);

const ALL_HARNESSES = ["claude-code", "github-copilot", "cursor"] as const;
type HarnessId = (typeof ALL_HARNESSES)[number];
const HARNESSES: HarnessId[] = (
  process.env.E2E_HARNESSES?.split(",").map((id) => id.trim()) ?? [
    ...ALL_HARNESSES,
  ]
).filter((id): id is HarnessId =>
  (ALL_HARNESSES as readonly string[]).includes(id)
);
const PARALLEL = Number(process.env.E2E_PARALLEL ?? 5);

const TOKEN = "HANDOFF_OK";
/** Container start + a real model round trip. */
const TEST_TIMEOUT_MS = 180_000;
/** Parallel containers start slower locally. */
const PARALLEL_TIMEOUT_MS = 300_000;

/** Well-shaped but invalid tokens (rejected by the vendor, not by us). */
const FAKE_TOKENS: Record<HarnessId, string> = {
  "claude-code": `sk-ant-oat01-${"e2eInvalid_".repeat(8)}AA`,
  "github-copilot": `github_pat_11E2E${"0INVALID".repeat(8)}`,
  cursor: `key_${"0".repeat(64)}`,
};

/** Rejected by the shape check before any container starts. */
const MALFORMED_TOKENS: Record<HarnessId, string> = {
  "claude-code": "sk-ant-api03-not-a-subscription-token-at-all",
  "github-copilot": "ghp_classicTokensDontWorkWithCopilotCli0000",
  cursor: "not a key",
};

interface ConnectionTest {
  account?: { email?: string; label?: string; plan?: string };
  durationMs: number;
  error?: { code: string; message: string };
  ok: boolean;
  reply?: string;
}

interface TokenConnect {
  connected: boolean;
  test: ConnectionTest;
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
const stranger = () => ({
  userId: `e2e-nobody-${crypto.randomUUID()}`,
  organizationId: `e2e-noorg-${crypto.randomUUID()}`,
});

const runTest = async (
  harnessId: HarnessId,
  label = ""
): Promise<ConnectionTest> => {
  const response = await post("/connection/test", { ...owner, harnessId });
  expect(response.status).toBe(200);
  const result = (await response.json()) as ConnectionTest;
  // Shows up in the test output: pass/fail, reply and duration.
  process.stdout.write(
    `  ${harnessId}${label}: ${JSON.stringify({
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
      { ...owner, harnessId: "claude-code" },
      false
    );
    expect(response.status).toBe(401);
  });

  test("codex is parked", async () => {
    const response = await post("/connection/test", {
      ...owner,
      harnessId: "codex",
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("parked");
  });

  for (const harnessId of HARNESSES) {
    test(`${harnessId}: an unknown user is not connected`, async () => {
      const response = await post("/connection/test", {
        ...stranger(),
        harnessId,
      });
      expect(response.status).toBe(200);
      const result = (await response.json()) as ConnectionTest;
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe("not_logged_in");
    });

    test(`${harnessId}: a malformed token is refused before any run`, async () => {
      const response = await post("/connection/token", {
        ...stranger(),
        harnessId,
        token: MALFORMED_TOKENS[harnessId],
      });
      expect(response.status).toBe(400);
      const text = await response.text();
      expect(text).toContain("invalid_token");
      expect(text).not.toContain(MALFORMED_TOKENS[harnessId]);
    });

    test(
      `${harnessId}: a well-shaped but invalid token is rejected and not stored`,
      async () => {
        const someone = stranger();
        const response = await post("/connection/token", {
          ...someone,
          harnessId,
          token: FAKE_TOKENS[harnessId],
        });
        expect(response.status).toBe(200);
        const text = await response.text();
        expect(text).not.toContain(FAKE_TOKENS[harnessId]);
        const result = JSON.parse(text) as TokenConnect;
        process.stdout.write(
          `  ${harnessId} fake token: ${JSON.stringify(result.test.error)}\n`
        );
        expect(result.connected).toBe(false);
        expect(result.test.error?.code).toBe("invalid_token");
        const status = await post("/connection/status", {
          ...someone,
          harnessId,
        });
        expect(
          ((await status.json()) as { connected: boolean }).connected
        ).toBe(false);
      },
      TEST_TIMEOUT_MS
    );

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
        expectPassed(await runTest(harnessId, " #1"));
      },
      TEST_TIMEOUT_MS
    );

    test(
      `${harnessId}: a second run passes (the token doesn't change)`,
      async () => {
        expectPassed(await runTest(harnessId, " #2"));
      },
      TEST_TIMEOUT_MS
    );

    test(
      `${harnessId}: ${PARALLEL} parallel runs, one container each, all pass`,
      async () => {
        const results = await Promise.all(
          Array.from({ length: PARALLEL }, (_, index) =>
            runTest(harnessId, ` parallel ${index + 1}/${PARALLEL}`)
          )
        );
        for (const result of results) {
          expectPassed(result);
        }
      },
      PARALLEL_TIMEOUT_MS
    );

    test(
      `${harnessId}: still passes after the parallel runs`,
      async () => {
        expectPassed(await runTest(harnessId, " after"));
      },
      TEST_TIMEOUT_MS
    );
  }
});
