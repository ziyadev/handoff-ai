import { beforeEach, describe, expect, test } from "bun:test";
import { handleHarnessCallback } from "../convex/harnessCallback";
import {
  isRunnableHarnessId,
  isUsableConnection,
} from "../convex/harnessFallback";
import {
  checkWrite,
  connectionsToRefresh,
  healthOfTest,
  isAuthorizedBearer,
  parseCallbackBody,
  parseConnectionTest,
  parseTokenConnect,
  sanitizeClaudeCode,
  sanitizeToken,
  timingSafeEqual,
} from "../convex/harnessProtocol";

// Unit tests for harness auth (bun test, no Convex backend needed). The
// callback handler is exercised with a stub ctx; `env` from
// convex/_generated/server is process.env outside Convex.

const SECRET = "test-service-secret-0123456789abcdef";
const ATTEMPT_ID = "k57abc123def456";

const validBody = {
  userId: "user_1",
  organizationId: "org_1",
  attemptId: ATTEMPT_ID,
  harnessId: "codex",
  status: "awaiting-user",
  expiresAt: 1_800_000_000_000,
  verificationUrl: "https://auth.openai.com/codex/device",
  userCode: "ABCD-EFGH",
};

const callbackRequest = (body: unknown, authorization?: string) =>
  new Request("https://example.convex.site/harness/callback", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const stubCtx = (result: "ok" | "ignored" | "not_found" = "ok") => {
  const calls: unknown[] = [];
  return {
    calls,
    ctx: {
      runMutation: (_ref: unknown, args: unknown) => {
        calls.push(args);
        return Promise.resolve(result);
      },
    } as unknown as Parameters<typeof handleHarnessCallback>[0],
  };
};

describe("bearer auth", () => {
  test("timingSafeEqual compares content and length", async () => {
    expect(await timingSafeEqual("abc", "abc")).toBe(true);
    expect(await timingSafeEqual("abc", "abd")).toBe(false);
    expect(await timingSafeEqual("abc", "abcd")).toBe(false);
    expect(await timingSafeEqual("", "abc")).toBe(false);
  });

  test("isAuthorizedBearer requires the exact Bearer secret", async () => {
    expect(await isAuthorizedBearer(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(await isAuthorizedBearer(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(await isAuthorizedBearer(SECRET, SECRET)).toBe(false);
    expect(await isAuthorizedBearer(`bearer ${SECRET}`, SECRET)).toBe(false);
    expect(await isAuthorizedBearer(null, SECRET)).toBe(false);
    expect(await isAuthorizedBearer("Bearer ", "")).toBe(false);
    expect(await isAuthorizedBearer(`Bearer ${SECRET}`, undefined)).toBe(false);
  });
});

describe("POST /harness/callback", () => {
  beforeEach(() => {
    process.env.SERVICE_SECRET = SECRET;
  });

  test("rejects a missing or wrong bearer token without touching data", async () => {
    const cases = [undefined, "Bearer nope", `Basic ${SECRET}`].map(
      async (authorization) => {
        const { ctx, calls } = stubCtx();
        const response = await handleHarnessCallback(
          ctx,
          callbackRequest(validBody, authorization)
        );
        return { status: response.status, calls: calls.length };
      }
    );
    for (const result of await Promise.all(cases)) {
      expect(result).toEqual({ status: 401, calls: 0 });
    }
  });

  test("returns 503 when SERVICE_SECRET is not configured", async () => {
    process.env.SERVICE_SECRET = "";
    const { ctx, calls } = stubCtx();
    const response = await handleHarnessCallback(
      ctx,
      callbackRequest(validBody, "Bearer ")
    );
    expect(response.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  test("rejects malformed bodies with 400", async () => {
    const auth = `Bearer ${SECRET}`;
    const bad = [
      "not json",
      { ...validBody, status: "done" },
      { ...validBody, harnessId: "not-a-harness" },
      { ...validBody, userId: undefined },
      { ...validBody, expiresAt: "soon" },
      { ...validBody, verificationUrl: "javascript:alert(1)" },
      { ...validBody, authorizeUrl: "http://claude.com/x" },
      { ...validBody, error: { message: "no code" } },
    ];
    const results = await Promise.all(
      bad.map(async (body) => {
        const { ctx, calls } = stubCtx();
        const response = await handleHarnessCallback(
          ctx,
          callbackRequest(body, auth)
        );
        return { status: response.status, calls: calls.length };
      })
    );
    for (const result of results) {
      expect(result).toEqual({ status: 400, calls: 0 });
    }
  });

  test("applies a valid callback and maps unknown attempts to 404", async () => {
    const auth = `Bearer ${SECRET}`;
    const ok = stubCtx("ok");
    const response = await handleHarnessCallback(
      ok.ctx,
      callbackRequest(validBody, auth)
    );
    expect(response.status).toBe(200);
    expect(ok.calls).toEqual([
      {
        attemptId: ATTEMPT_ID,
        userId: "user_1",
        organizationId: "org_1",
        harnessId: "codex",
        status: "awaiting-user",
        expiresAt: validBody.expiresAt,
        verificationUrl: validBody.verificationUrl,
        userCode: validBody.userCode,
        authorizeUrl: undefined,
        account: undefined,
        error: undefined,
      },
    ]);

    const missing = stubCtx("not_found");
    const notFound = await handleHarnessCallback(
      missing.ctx,
      callbackRequest(validBody, auth)
    );
    expect(notFound.status).toBe(404);
  });

  test("rejects oversized bodies", async () => {
    const { ctx, calls } = stubCtx();
    const response = await handleHarnessCallback(
      ctx,
      callbackRequest(
        { ...validBody, padding: "x".repeat(20_000) },
        `Bearer ${SECRET}`
      )
    );
    expect(response.status).toBe(413);
    expect(calls).toHaveLength(0);
  });
});

describe("parseCallbackBody", () => {
  test("keeps connected account metadata", () => {
    const parsed = parseCallbackBody({
      ...validBody,
      harnessId: "claude-code",
      status: "connected",
      account: { email: "dev@example.com", plan: "max" },
    });
    expect(parsed?.attempt.account).toEqual({
      email: "dev@example.com",
      plan: "max",
    });
  });
});

describe("sanitizeClaudeCode", () => {
  test("accepts <code>#<state> and strips whitespace and control chars", () => {
    expect(sanitizeClaudeCode("  abc123_-XYZ#state-456  \n")).toEqual({
      ok: true,
      code: "abc123_-XYZ#state-456",
    });
    expect(sanitizeClaudeCode("abc\u0000123#st\u001b\nate")).toEqual({
      ok: true,
      code: "abc123#state",
    });
    expect(sanitizeClaudeCode("abc\r\n123#state")).toEqual({
      ok: true,
      code: "abc123#state",
    });
  });

  test("requires a # with both halves present", () => {
    for (const input of ["abc123", "#state", "code#", "", "   ", "\u0003"]) {
      const result = sanitizeClaudeCode(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("invalid_code");
      }
    }
  });

  test("rejects characters that could drive the PTY or break the format", () => {
    for (const input of [
      "abc#def#ghi",
      "abc;rm -rf#state",
      "abc\u001b[201~#state$(id)",
      "abc#st<ate>",
    ]) {
      expect(sanitizeClaudeCode(input).ok).toBe(false);
    }
  });

  test("caps the length", () => {
    expect(sanitizeClaudeCode(`${"a".repeat(300)}#${"b".repeat(300)}`).ok).toBe(
      false
    );
  });
});

describe("parseConnectionTest", () => {
  test("accepts a passed test", () => {
    expect(
      parseConnectionTest({
        ok: true,
        reply: "HANDOFF_OK",
        durationMs: 4208.4,
        account: { email: "a@b.c", plan: "team" },
      })
    ).toEqual({
      ok: true,
      reply: "HANDOFF_OK",
      durationMs: 4208,
      account: { email: "a@b.c", plan: "team" },
    });
  });

  test("accepts a failed test with an error", () => {
    const result = parseConnectionTest({
      ok: false,
      durationMs: 12,
      error: { code: "not_logged_in", message: "Reconnect it." },
    });
    expect(result?.error?.code).toBe("not_logged_in");
    expect(result?.reply).toBeUndefined();
  });

  test("rejects malformed responses", () => {
    expect(parseConnectionTest(null)).toBeNull();
    expect(parseConnectionTest({ ok: true })).toBeNull();
    expect(parseConnectionTest({ ok: "yes", durationMs: 1 })).toBeNull();
    expect(parseConnectionTest({ ok: true, durationMs: -1 })).toBeNull();
    expect(
      parseConnectionTest({ ok: false, durationMs: 1, error: { code: 1 } })
    ).toBeNull();
  });

  test("caps long replies", () => {
    const result = parseConnectionTest({
      ok: false,
      durationMs: 1,
      reply: "x".repeat(2000),
    });
    expect(result?.reply?.length).toBe(500);
  });
});

describe("healthOfTest", () => {
  test("maps results to connection health", () => {
    expect(healthOfTest({ ok: true })).toEqual({
      connected: true,
      health: "ok",
    });
    expect(
      healthOfTest({ ok: false, error: { code: "not_logged_in", message: "" } })
    ).toEqual({ connected: false, health: "failing" });
    expect(
      healthOfTest({ ok: false, error: { code: "invalid_token", message: "" } })
    ).toEqual({ connected: false, health: "failing" });
    expect(
      healthOfTest({ ok: false, error: { code: "forbidden", message: "" } })
    ).toEqual({ connected: true, health: "failing" });
    expect(
      healthOfTest({ ok: false, error: { code: "rate_limited", message: "" } })
    ).toEqual({ connected: true, health: "degraded" });
  });
});

describe("checkWrite (reconciling with the Worker)", () => {
  test("a lost login marks a connected row as needing a reconnect", () => {
    expect(checkWrite({ status: "connected" }, { connected: false })).toEqual({
      kind: "patch",
      fields: { status: "error", health: "failing" },
    });
  });

  test("a lost login never resurrects a disconnected row", () => {
    expect(
      checkWrite({ status: "disconnected" }, { connected: false })
    ).toEqual({
      kind: "patch",
      fields: { status: "disconnected", health: "failing" },
    });
    expect(checkWrite(null, { connected: false })).toEqual({ kind: "none" });
  });

  test("a confirmed login heals the row", () => {
    expect(
      checkWrite(
        { status: "error" },
        { connected: true, account: { email: "a@b.c" } }
      )
    ).toEqual({
      kind: "upsert",
      fields: { status: "connected", health: "ok", accountEmail: "a@b.c" },
    });
  });

  test("an inconclusive check only marks the row degraded", () => {
    expect(
      checkWrite({ status: "error" }, { connected: true, health: "degraded" })
    ).toEqual({ kind: "patch", fields: { health: "degraded" } });
    expect(checkWrite(null, { connected: true, health: "degraded" })).toEqual({
      kind: "none",
    });
  });

  test("a login on the computer that is gone reads signed out, not lost", () => {
    // Signed out in Settings > AI accounts (or never finished): nothing for
    // the person to fix, so no Settings dot.
    expect(
      checkWrite({ status: "connected", source: "host" }, { connected: false })
    ).toEqual({
      kind: "patch",
      fields: { status: "disconnected", health: "failing" },
    });
    // A row an earlier build left as lost heals on the next check.
    expect(
      checkWrite({ status: "error", source: "host" }, { connected: false })
    ).toEqual({
      kind: "patch",
      fields: { status: "disconnected", health: "failing" },
    });
  });

  test("a row from before host logins, read from the computer now, heals too", () => {
    // No `source` on the row (an earlier sign-in kind); the check says host.
    expect(
      checkWrite({ status: "error" }, { connected: false, source: "host" })
    ).toEqual({
      kind: "patch",
      fields: { status: "disconnected", health: "failing" },
    });
  });

  test("an expired sign-in on the computer is lost: sign in again", () => {
    for (const status of ["connected", "disconnected", "error"] as const) {
      expect(
        checkWrite(
          { status, source: "host" },
          { connected: false, expired: true }
        )
      ).toEqual({
        kind: "patch",
        fields: { status: "error", health: "failing" },
      });
    }
  });

  test("a failed test result flows through as a reconnect", () => {
    const outcome = healthOfTest({
      ok: false,
      error: { code: "not_logged_in", message: "" },
    });
    expect(checkWrite({ status: "connected" }, outcome)).toEqual({
      kind: "patch",
      fields: { status: "error", health: "failing" },
    });
  });
});

describe("connectionsToRefresh", () => {
  test("skips disconnected and recently checked rows", () => {
    const now = 1_000_000;
    const rows = [
      {
        harnessId: "claude-code",
        status: "connected" as const,
        lastCheckedAt: 0,
      },
      { harnessId: "cursor", status: "error" as const, lastCheckedAt: 0 },
      {
        harnessId: "github-copilot",
        status: "disconnected" as const,
        lastCheckedAt: 0,
      },
      {
        harnessId: "github-copilot",
        status: "connected" as const,
        lastCheckedAt: now - 5,
      },
      // Live (desktop); refreshConnections drops it in the cloud.
      { harnessId: "codex", status: "connected" as const, lastCheckedAt: 0 },
      { harnessId: "gemini", status: "connected" as const, lastCheckedAt: 0 },
    ];
    expect(
      connectionsToRefresh(rows, now, 60_000).map((row) => row.harnessId)
    ).toEqual(["claude-code", "cursor", "codex"]);
  });
});

describe("Codex runs on the desktop app only", () => {
  const codexRow = {
    harnessId: "codex" as const,
    status: "connected" as const,
    scope: "workspace" as const,
  };
  const withDesktop = (value: string | undefined, check: () => void) => {
    const before = process.env.HANDOFF_DESKTOP;
    if (value === undefined) {
      delete process.env.HANDOFF_DESKTOP;
    } else {
      process.env.HANDOFF_DESKTOP = value;
    }
    try {
      check();
    } finally {
      if (before === undefined) {
        delete process.env.HANDOFF_DESKTOP;
      } else {
        process.env.HANDOFF_DESKTOP = before;
      }
    }
  };

  test("cloud: an old Codex row is not usable", () => {
    withDesktop(undefined, () => {
      expect(isRunnableHarnessId("codex")).toBe(false);
      expect(isUsableConnection(codexRow)).toBe(false);
      expect(isRunnableHarnessId("claude-code")).toBe(true);
    });
  });

  test("desktop: Codex runs on the computer's login", () => {
    withDesktop("1", () => {
      expect(isRunnableHarnessId("codex")).toBe(true);
      expect(isUsableConnection(codexRow)).toBe(true);
    });
  });

  test("Google harnesses run only on the desktop app", () => {
    withDesktop(undefined, () => {
      expect(isRunnableHarnessId("antigravity")).toBe(false);
      expect(isRunnableHarnessId("gemini-cli")).toBe(false);
    });
    withDesktop("1", () => {
      expect(isRunnableHarnessId("antigravity")).toBe(true);
      expect(isRunnableHarnessId("gemini-cli")).toBe(true);
    });
  });

  test("Codex never connects with a token", () => {
    expect(sanitizeToken("codex", "anything-at-all-0123456789").ok).toBe(false);
  });
});

describe("sanitizeToken", () => {
  const claudeToken = `sk-ant-oat01-${"Ab9_-".repeat(20)}`;
  const pat = "github_pat_11ABCDEFG0abcdefghijklmn_opqrstuvwxyz0123456789";

  test("accepts each harness's token and strips paste noise", () => {
    expect(sanitizeToken("claude-code", ` ${claudeToken}\r\n`)).toEqual({
      ok: true,
      token: claudeToken,
    });
    expect(sanitizeToken("github-copilot", `${pat}\n`)).toEqual({
      ok: true,
      token: pat,
    });
    const key = `key_${"0f".repeat(32)}`;
    expect(sanitizeToken("cursor", key)).toEqual({ ok: true, token: key });
  });

  test("rejects wrong shapes with invalid_token and never echoes them", () => {
    const cases = [
      ["claude-code", "sk-ant-api03-thisIsAnApiKeyNotASubscriptionToken"],
      ["claude-code", pat],
      ["github-copilot", "ghp_classicclassicclassicclassicclassic"],
      ["github-copilot", claudeToken],
      ["cursor", pat],
      ["cursor", "tiny"],
      ["cursor", ""],
    ] as const;
    for (const [harnessId, token] of cases) {
      const result = sanitizeToken(harnessId, token);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("invalid_token");
        if (token) {
          expect(result.error.message).not.toContain(token);
        }
      }
    }
    expect(sanitizeToken("cursor", "a".repeat(513)).ok).toBe(false);
  });
});

describe("parseTokenConnect", () => {
  test("accepts a stored token's verdict", () => {
    expect(
      parseTokenConnect({
        connected: true,
        account: { label: "octocat" },
        test: { ok: true, reply: "HANDOFF_OK", durationMs: 4100 },
      })
    ).toEqual({
      connected: true,
      account: { label: "octocat" },
      test: { ok: true, reply: "HANDOFF_OK", durationMs: 4100 },
    });
  });

  test("rejects malformed responses", () => {
    expect(parseTokenConnect({ connected: true })).toBeNull();
    expect(
      parseTokenConnect({ connected: "yes", test: { ok: true, durationMs: 1 } })
    ).toBeNull();
  });
});
