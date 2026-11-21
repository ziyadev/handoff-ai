import { describe, expect, test } from "bun:test";
import {
  classifyPasteOutput,
  extractAuthorizeUrl,
  normalizePasteCode,
  withCleanEnv,
} from "../src/claude.ts";
import { codexError, decodeJwtPayload, parseCodexAuth } from "../src/codex.ts";
import { OutputBuffer } from "../src/container.ts";
import {
  decryptRecord,
  encryptRecord,
  importKek,
  toBase64,
} from "../src/crypto.ts";
import { redact, redactSecret } from "../src/redact.ts";
import { probeCommand, probeEnv } from "../src/token-probe.ts";
import { extractSetupToken, normalizeToken, TOKEN_ENV } from "../src/tokens.ts";

const ESC = "\u001b";
const BEL = "\u0007";
const CLAUDE_TOKEN =
  "sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-AA";
const AUTHORIZE_URL =
  "https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&code_challenge=abc_DEF-123&code_challenge_method=S256&state=xyz";

const base64Url = (value: unknown): string =>
  btoa(JSON.stringify(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const fakeJwt = (claims: unknown): string =>
  `${base64Url({ alg: "none" })}.${base64Url(claims)}.sig`;

describe("claude", () => {
  test("extracts the authorize URL from an OSC 8 hyperlink", () => {
    const output = `If the browser didn't open, visit: ${ESC}]8;;${AUTHORIZE_URL}${BEL}${ESC}[94m${AUTHORIZE_URL}${ESC}[39m${ESC}]8;;${BEL}\r\n`;
    expect(extractAuthorizeUrl(output)).toBe(AUTHORIZE_URL);
  });

  test("falls back to the visible URL, even when wrapped", () => {
    const wrapped = `visit: ${ESC}[94m${AUTHORIZE_URL.slice(0, 60)}\r\n${AUTHORIZE_URL.slice(60)}${ESC}[39m\r\n`;
    expect(extractAuthorizeUrl(wrapped)).toBe(AUTHORIZE_URL);
    expect(extractAuthorizeUrl("Opening browser to sign in…")).toBeUndefined();
  });

  test("validates the pasted code", () => {
    expect(normalizePasteCode("  abc#def\r\n")).toBe("abc#def");
    expect(normalizePasteCode("abc\u0000#def")).toBe("abc#def");
    expect(normalizePasteCode("abcdef")).toBeUndefined();
    expect(normalizePasteCode("#def")).toBeUndefined();
    expect(normalizePasteCode("abc#")).toBeUndefined();
    expect(normalizePasteCode("ab c#def")).toBeUndefined();
  });

  test("classifies the CLI's answer to a paste", () => {
    const success = `${ESC}[2GYour${ESC}[7GOAuth token (valid for 1 year):\r\n\r\n${ESC}[2G${CLAUDE_TOKEN}\r\n\r\n${ESC}[2GStore this token securely.`;
    expect(classifyPasteOutput(success, false)).toEqual({
      kind: "ok",
      token: CLAUDE_TOKEN,
    });
    expect(
      classifyPasteOutput(
        "That doesn't look like the full code. Copy all of it",
        false
      )
    ).toEqual({ kind: "incomplete" });
    expect(
      classifyPasteOutput(
        `${ESC}[31m✘ OAuth error: That code wasn't accepted.${ESC}[39m\r\n\r\nPress Enter to retry`,
        false
      )
    ).toEqual({ kind: "rejected", reason: "That code wasn't accepted." });
    expect(classifyPasteOutput("Finishing sign-in…", false)).toBeUndefined();
    expect(classifyPasteOutput("", true)?.kind).toBe("rejected");
  });
});

describe("setup-token", () => {
  test("extracts the token after the success marker", () => {
    const output = `Your OAuth token (valid for 1 year):\r\n${CLAUDE_TOKEN}\r\nStore it.`;
    expect(extractSetupToken(output)).toBe(CLAUDE_TOKEN);
  });

  test("waits for the whole token (PTY chunks split it)", () => {
    const partial = `Your OAuth token (valid for 1 year):\r\n${CLAUDE_TOKEN.slice(0, 40)}`;
    expect(extractSetupToken(partial)).toBeUndefined();
  });

  test("ignores a token-shaped string before the marker", () => {
    expect(extractSetupToken(`${CLAUDE_TOKEN}\r\n`)).toBeUndefined();
  });
});

describe("tokens", () => {
  test("accepts a Claude setup-token and strips paste noise", () => {
    expect(normalizeToken("claude-code", `  ${CLAUDE_TOKEN}\r\n`)).toEqual({
      ok: true,
      token: CLAUDE_TOKEN,
    });
    const wrapped = `${CLAUDE_TOKEN.slice(0, 50)}\n${CLAUDE_TOKEN.slice(50)}`;
    expect(normalizeToken("claude-code", wrapped)).toEqual({
      ok: true,
      token: CLAUDE_TOKEN,
    });
  });

  test("rejects the wrong shapes, without echoing them", () => {
    const cases = [
      ["claude-code", "sk-ant-api03-notASubscriptionTokenAtAll1234"],
      ["claude-code", "sk-ant-oat01-short"],
      ["github-copilot", "ghp_classicclassicclassicclassic1234"],
      ["github-copilot", "gho_oauthoauthoauthoauthoauth1234"],
      ["cursor", "github_pat_11AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"],
      ["cursor", "short"],
      ["cursor", "has.dots/and+slashes=not-a-cursor-key"],
      ["cursor", ""],
    ] as const;
    for (const [harness, token] of cases) {
      const result = normalizeToken(harness, token);
      expect(result.ok).toBe(false);
      if (!result.ok && token.length > 0) {
        expect(result.message).not.toContain(token);
      }
    }
    expect(normalizeToken("cursor", "x".repeat(600)).ok).toBe(false);
  });

  test("accepts a fine-grained PAT and a Cursor key", () => {
    const pat = "github_pat_11ABCDEFG0abcdefghijklmn_opqrstuvwxyz0123456789";
    expect(normalizeToken("github-copilot", pat)).toEqual({
      ok: true,
      token: pat,
    });
    const key = `key_${"a1".repeat(32)}`;
    expect(normalizeToken("cursor", key)).toEqual({ ok: true, token: key });
  });

  test("injects the token as its CLI's env var and keeps it set", () => {
    const env = probeEnv("github-copilot", "github_pat_x");
    expect(env[TOKEN_ENV["github-copilot"]]).toBe("github_pat_x");
    const cmd = probeCommand("github-copilot");
    expect(cmd).toContain("GH_TOKEN");
    expect(cmd).not.toContain("COPILOT_GITHUB_TOKEN");
    expect(probeCommand("cursor")).not.toContain("CURSOR_API_KEY");
    expect(probeCommand("claude-code")).not.toContain(
      "CLAUDE_CODE_OAUTH_TOKEN"
    );
    expect(withCleanEnv(["claude", "setup-token"])).toContain(
      "CLAUDE_CODE_OAUTH_TOKEN"
    );
  });
});

describe("codex", () => {
  test("reads email/plan/account from the id_token", () => {
    const authJson = JSON.stringify({
      auth_mode: "chatgpt",
      tokens: {
        id_token: fakeJwt({
          email: "dev@example.com",
          "https://api.openai.com/auth": {
            chatgpt_plan_type: "plus",
            chatgpt_account_id: "acct_1",
          },
        }),
        account_id: "acct_fallback",
      },
    });
    expect(parseCodexAuth(authJson)).toEqual({
      email: "dev@example.com",
      plan: "plus",
      accountId: "acct_1",
    });
  });

  test("falls back to the profile claim for email", () => {
    const authJson = JSON.stringify({
      tokens: {
        id_token: fakeJwt({
          "https://api.openai.com/profile": { email: "p@example.com" },
        }),
      },
    });
    expect(parseCodexAuth(authJson).email).toBe("p@example.com");
    expect(decodeJwtPayload("garbage")).toBeUndefined();
  });

  test("maps device-code-disabled errors", () => {
    expect(
      codexError(
        "device code login is not enabled for this Codex server. Use the browser login"
      ).code
    ).toBe("device_code_disabled");
    expect(codexError("network down").code).toBe("internal");
  });
});

describe("crypto", () => {
  const context = {
    orgId: "org_1",
    userId: "user_1",
    provider: "codex",
    credId: "cred_1",
  };
  const secret = toBase64(crypto.getRandomValues(new Uint8Array(32)));

  test("round-trips a record", async () => {
    const kek = await importKek(secret);
    const record = await encryptRecord(kek, '{"secret":true}', context);
    expect(record.ciphertext).not.toContain("secret");
    expect(await decryptRecord(kek, record, context)).toBe('{"secret":true}');
  });

  test("rejects a record moved to another user (AAD)", async () => {
    const kek = await importKek(secret);
    const record = await encryptRecord(kek, "x", context);
    await expect(
      decryptRecord(kek, record, { ...context, userId: "user_2" })
    ).rejects.toThrow();
  });

  test("rejects a wrong-sized key", () => {
    expect(() => importKek(toBase64(new Uint8Array(16)))).toThrow();
  });
});

describe("redact", () => {
  test("hides Claude tokens and JWTs", () => {
    const text = `token sk-ant-oat01-AbC_d-123 and ${fakeJwt({ a: 1 })} end`;
    const clean = redact(text);
    expect(clean).not.toContain("sk-ant-oat01");
    expect(clean).not.toContain("eyJ");
    expect(clean).toContain("end");
  });

  test("hides GitHub and Cursor tokens", () => {
    const text =
      "pat github_pat_11ABCDEFG0abcdefghijklmn gho_abcdefghijklmnop ghp_abcdefghijklmnop key_0123456789abcdef0123 ok";
    const clean = redact(text);
    expect(clean).not.toContain("github_pat_");
    expect(clean).not.toContain("gho_");
    expect(clean).not.toContain("ghp_");
    expect(clean).not.toContain("key_0123");
    expect(clean).toContain("ok");
  });

  test("hides an exact secret of any shape", () => {
    expect(redactSecret("a SeCrEt-Value-99 b", "SeCrEt-Value-99")).toBe(
      "a [redacted] b"
    );
    expect(redactSecret("short abc", "abc")).toBe("short abc");
  });
});

describe("OutputBuffer", () => {
  test("waits for a pattern after mark()", async () => {
    const buffer = new OutputBuffer();
    buffer.append("old LOGIN ");
    buffer.mark();
    const found = buffer.wait(
      (text) => (text.includes("LOGIN") ? "yes" : undefined),
      1000
    );
    buffer.append("new LOGIN");
    expect(await found).toBe("yes");
  });

  test("resolves undefined on close or timeout", async () => {
    const buffer = new OutputBuffer();
    const closed = buffer.wait(() => undefined, 1000);
    buffer.close();
    expect(await closed).toBeUndefined();
    expect(await new OutputBuffer().wait(() => undefined, 10)).toBeUndefined();
  });
});
