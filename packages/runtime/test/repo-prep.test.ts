import { describe, expect, test } from "bun:test";
import {
  chunkStream,
  deletePrefix,
  stageMultipartUpload,
} from "../src/multipart.ts";
import type { PrepCallback } from "../src/repo-prep-spec.ts";
import {
  cleanLog,
  cloneCommand,
  fitCallback,
  gitAuthEnv,
  installCommandSpec,
  isGitHubCloneUrl,
  isSafeBranch,
  MAX_CALLBACK_BYTES,
  parseStartBody,
  repoPrepName,
  secretsOf,
  snapshotKey,
} from "../src/repo-prep-spec.ts";

const TOKEN = "ghs_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

const validBody = (): Record<string, unknown> => ({
  organizationId: "org_1",
  userId: "user-1",
  repositoryId: "repo1",
  prepId: "prep1",
  repo: {
    fullName: "octocat/Hello-World",
    cloneUrl: "https://github.com/octocat/Hello-World.git",
    branch: "master",
  },
  installCommand: "bun install",
  env: { NPM_TOKEN: "secret-value", _X: "" },
  token: TOKEN,
  instance: "basic",
});

const withRepo = (patch: Record<string, unknown>) => {
  const body = validBody();
  return { ...body, repo: { ...(body.repo as object), ...patch } };
};

describe("start body validation", () => {
  test("accepts a valid body", () => {
    const parsed = parseStartBody(validBody());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.instance).toBe("basic");
      expect(repoPrepName(parsed.value)).toBe("repo:org_1:repo1");
      expect(snapshotKey(parsed.value, "prep1")).toBe(
        "repo-snapshots/v1/org_1/repo1/prep1.tar.zst"
      );
    }
  });

  test("null or blank install command means none; empty token is allowed", () => {
    for (const installCommand of [null, "   "]) {
      const parsed = parseStartBody({ ...validBody(), installCommand });
      expect(parsed.ok && parsed.value.installCommand).toBe(null);
    }
    expect(parseStartBody({ ...validBody(), token: "" }).ok).toBe(true);
  });

  test("branches", () => {
    for (const branch of ["main", "feature/x-1", "release-2026.11", "a@b"]) {
      expect(isSafeBranch(branch)).toBe(true);
    }
    for (const branch of [
      "",
      "-x",
      "--upload-pack=evil",
      "has space",
      "tab\there",
      "nl\n",
      "nul\u0000",
      "x".repeat(256),
      42,
    ]) {
      expect(isSafeBranch(branch)).toBe(false);
      expect(parseStartBody(withRepo({ branch })).ok).toBe(false);
    }
  });

  test("clone URLs", () => {
    expect(isGitHubCloneUrl("https://github.com/a/b.git")).toBe(true);
    for (const cloneUrl of [
      "http://github.com/a/b.git",
      "https://github.com/a/b",
      "https://gitlab.com/a/b.git",
      "https://github.com.evil.com/a/b.git",
      "https://x@github.com/a/b.git",
      "https://github.com:8443/a/b.git",
      "https://github.com/a/b.git?x=1",
      "https://github.com/a/b/c.git",
      "https://github.com/a/../b.git",
      "ssh://git@github.com/a/b.git",
      "--upload-pack=x",
    ]) {
      expect(isGitHubCloneUrl(cloneUrl)).toBe(false);
      expect(parseStartBody(withRepo({ cloneUrl })).ok).toBe(false);
    }
  });

  test("env names, sizes and other fields", () => {
    const bad = (patch: Record<string, unknown>) =>
      parseStartBody({ ...validBody(), ...patch }).ok;
    expect(bad({ env: { lower: "x" } })).toBe(false);
    expect(bad({ env: { "1ABC": "x" } })).toBe(false);
    expect(bad({ env: { "A-B": "x" } })).toBe(false);
    expect(bad({ env: { A: 1 } })).toBe(false);
    expect(bad({ env: { A: "x\u0000" } })).toBe(false);
    expect(bad({ env: [] })).toBe(false);
    const many = Object.fromEntries(
      Array.from({ length: 101 }, (_, i) => [`V${i}`, "x"])
    );
    expect(bad({ env: many })).toBe(false);
    expect(bad({ instance: "lite" })).toBe(false);
    expect(bad({ token: "has space" })).toBe(false);
    expect(bad({ prepId: "a/b" })).toBe(false);
    expect(bad({ repositoryId: "" })).toBe(false);
    expect(bad({ organizationId: "a:b" })).toBe(false);
    expect(bad({ installCommand: 5 })).toBe(false);
  });
});

describe("git auth", () => {
  test("the token rides in a GIT_CONFIG header, never in argv", () => {
    const env = gitAuthEnv(TOKEN);
    expect(env.GIT_CONFIG_COUNT).toBe("1");
    expect(env.GIT_CONFIG_KEY_0).toBe("http.https://github.com/.extraheader");
    expect(env.GIT_TERMINAL_PROMPT).toBe("0");
    const value = String(env.GIT_CONFIG_VALUE_0);
    expect(value.startsWith("AUTHORIZATION: basic ")).toBe(true);
    expect(atob(value.slice("AUTHORIZATION: basic ".length))).toBe(
      `x-access-token:${TOKEN}`
    );
    const argv = cloneCommand({
      fullName: "a/b",
      cloneUrl: "https://github.com/a/b.git",
      branch: "main",
    }).join(" ");
    expect(argv).not.toContain(TOKEN);
    expect(argv).toContain(
      "--branch main --no-tags -- https://github.com/a/b.git /home/agent/work"
    );
  });

  test("an empty token clones without a header", () => {
    const env = gitAuthEnv("");
    expect(env.GIT_CONFIG_COUNT).toBeUndefined();
    expect(env.GIT_TERMINAL_PROMPT).toBe("0");
  });

  test("install never sees the token; fixed vars win over secrets", () => {
    const { cmd, env } = installCommandSpec("bun install", {
      HOME: "/x",
      GITHUB_TOKEN: "user-own",
      NPM_TOKEN: "abc",
    });
    expect(env.HOME).toBe("/home/agent");
    expect(env.CI).toBe("1");
    expect(env.NPM_TOKEN).toBe("abc");
    expect(JSON.stringify({ cmd, env })).not.toContain(TOKEN);
    expect(cmd.slice(-3)).toEqual(["sh", "-lc", "bun install"]);
    expect(cmd).toContain("CLAUDE_CODE_OAUTH_TOKEN");
    // A secret the user set on purpose is not unset.
    expect(cmd).not.toContain("GITHUB_TOKEN");
  });
});

const streamOf = (sizes: number[]): ReadableStream<Uint8Array> => {
  let next = 0;
  return new ReadableStream({
    pull(controller) {
      const size = sizes.shift();
      if (size === undefined) {
        controller.close();
        return;
      }
      const chunk = new Uint8Array(size);
      for (let i = 0; i < size; i += 1) {
        chunk[i] = next % 251;
        next += 1;
      }
      controller.enqueue(chunk);
    },
  });
};

const concat = (parts: Uint8Array[]): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
};

describe("multipart chunker", () => {
  test("re-chunks odd-sized chunks into equal parts plus a remainder", async () => {
    const parts: Uint8Array[] = [];
    for await (const part of chunkStream(
      streamOf([3, 17, 1, 40, 9, 0, 5]),
      16
    )) {
      parts.push(part.slice());
    }
    expect(parts.map((part) => part.byteLength)).toEqual([16, 16, 16, 16, 11]);
    const all = concat(parts);
    expect(all.byteLength).toBe(75);
    expect([...all].every((byte, i) => byte === i % 251)).toBe(true);
  });

  test("exact multiples have no empty tail; empty streams yield nothing", async () => {
    const sizes: number[] = [];
    for await (const part of chunkStream(streamOf([8, 8, 16]), 16)) {
      sizes.push(part.byteLength);
    }
    expect(sizes).toEqual([16, 16]);
    const none: number[] = [];
    for await (const part of chunkStream(streamOf([]), 16)) {
      none.push(part.byteLength);
    }
    expect(none).toEqual([]);
  });

  test("stages parts, completes only on request, aborts on failure", async () => {
    const events: string[] = [];
    const bucket = (failAt?: number) => ({
      createMultipartUpload: (key: string) =>
        Promise.resolve({
          key,
          uploadId: "u",
          uploadPart: (partNumber: number, value: Uint8Array) => {
            if (partNumber === failAt) {
              return Promise.reject(new Error("boom"));
            }
            events.push(`part ${partNumber}:${value.byteLength}`);
            return Promise.resolve({ partNumber, etag: `e${partNumber}` });
          },
          abort: () => {
            events.push("abort");
            return Promise.resolve();
          },
          complete: (parts: unknown[]) => {
            events.push(`complete ${parts.length}`);
            return Promise.resolve({});
          },
        }),
    });
    const staged = await stageMultipartUpload(
      bucket() as unknown as R2Bucket,
      "k",
      streamOf([10, 30]),
      16
    );
    expect(staged.sizeBytes).toBe(40);
    expect(events).toEqual(["part 1:16", "part 2:16", "part 3:8"]);
    await staged.complete();
    expect(events.at(-1)).toBe("complete 3");

    events.length = 0;
    await expect(
      stageMultipartUpload(
        bucket(2) as unknown as R2Bucket,
        "k",
        streamOf([40]),
        16
      )
    ).rejects.toThrow("boom");
    expect(events).toEqual(["part 1:16", "abort"]);
  });

  test("deletePrefix pages through the listing and keeps one key", async () => {
    const keys = ["p/a", "p/b", "p/c"];
    const deleted: string[] = [];
    const bucket = {
      list: ({ cursor }: { cursor?: string }) =>
        Promise.resolve(
          cursor
            ? { objects: [{ key: keys[2] }], truncated: false }
            : {
                objects: [{ key: keys[0] }, { key: keys[1] }],
                truncated: true,
                cursor: "c1",
              }
        ),
      delete: (batch: string[]) => {
        deleted.push(...batch);
        return Promise.resolve();
      },
    };
    const count = await deletePrefix(
      bucket as unknown as R2Bucket,
      "p/",
      "p/b"
    );
    expect(count).toBe(2);
    expect(deleted).toEqual(["p/a", "p/c"]);
  });
});

describe("log tail and redaction", () => {
  test("redacts secrets, token shapes and escapes, keeps the end", () => {
    const secrets = secretsOf(["supersecret", "short", TOKEN, ""]);
    expect(secrets).toEqual([TOKEN, "supersecret"]);
    const text = `start\n\u001b[31merror\u001b[0m: supersecret leaked, ${TOKEN}, ghp_ABCDEFGHIJKLMNOPQRSTUV\nprogress 10%\rprogress 100%\nend short`;
    const clean = cleanLog(text, secrets, 8000);
    expect(clean).not.toContain("supersecret");
    expect(clean).not.toContain(TOKEN);
    expect(clean).not.toContain("ghp_");
    expect(clean).not.toContain("\u001b");
    expect(clean).toContain("progress 100%\nend short");
    expect(clean).not.toContain("progress 10%");
    expect(clean).toContain("short"); // Under 6 chars: not treated as a secret.
    const tail = cleanLog(`${"x".repeat(9000)}supersecret!`, secrets, 100);
    expect(tail.length).toBe(100);
    expect(tail.endsWith("[redacted]!")).toBe(true);
  });

  test("fitCallback keeps the payload under the Convex cap", () => {
    const payload: PrepCallback = {
      kind: "repo-prep",
      organizationId: "o",
      userId: "u",
      repositoryId: "r",
      prepId: "p",
      status: "failed",
      error: "Install command exited with code 1.",
      logTail: "é\u0001".repeat(4000),
    };
    const fitted = fitCallback(payload);
    const bytes = new TextEncoder().encode(JSON.stringify(fitted)).byteLength;
    expect(bytes).toBeLessThanOrEqual(MAX_CALLBACK_BYTES);
    expect(fitted.logTail?.length).toBeGreaterThan(0);
    const small = { ...payload, logTail: "ok" };
    expect(fitCallback(small)).toEqual(small);
  });
});
