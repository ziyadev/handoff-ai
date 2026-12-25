import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  asksForCode,
  GEMINI_ACP_LOGIN,
  geminiAcpOutcome,
  lastMessage,
  signInUrl,
  startCliInstall,
  startCliLogin,
} from "../src/local/google-cli-login.ts";

const AUTH_URL =
  "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=x.apps.googleusercontent.com&redirect_uri=http%3A%2F%2Flocalhost%3A38373%2Fauth%2Fcallback&state=abc";

/** What `agy login` 1.6.4 prints without a terminal (captured). */
const AGY_OUTPUT = `Opening your browser to sign in with Google...
If the browser doesn't open automatically, visit:

  ${AUTH_URL}

Waiting for sign-in to complete...
`;

/** What `gemini --acp` 0.74.1 prints with no browser to open (captured). */
const GEMINI_CODE_OUTPUT =
  "\u001B[?1049h\u001B[2J\u001B[HPlease visit the following URL to authorize the application:\n\nhttps://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fcodeassist.google.com%2Fauthcode&state=a9\n\n\u001B[1G\u001B[0JEnter the authorization code: \u001B[31G";

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "handoff-cli-login-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A stand-in CLI: `body` is the script, run by this test's runtime. */
const fakeCli = (dir: string, body: string): string => {
  const script = join(dir, "cli.mjs");
  writeFileSync(script, body);
  return script;
};

const loginWith = (dir: string, script: string, extra = {}) => {
  const marker = join(dir, "signed-in");
  const login = startCliLogin({
    program: process.execPath,
    args: [script, marker],
    cwd: dir,
    env: { ...(process.env as Record<string, string>) },
    shell: false,
    pollMs: 50,
    timeoutMs: 10_000,
    signedIn: () => Promise.resolve(existsSync(marker)),
    ...extra,
  });
  return { login, marker };
};

const waitFor = async (
  condition: () => boolean,
  timeoutMs = 5000
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error("timed out");
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling a condition.
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe("reading a CLI's sign-in output", () => {
  test("finds Google's sign-in URL in agy's and Gemini CLI's output", () => {
    expect(signInUrl(AGY_OUTPUT)).toBe(AUTH_URL);
    expect(signInUrl(GEMINI_CODE_OUTPUT)).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fcodeassist.google.com%2Fauthcode&state=a9"
    );
    expect(signInUrl("Waiting for sign-in to complete...")).toBeUndefined();
  });

  test("knows when it asks for the code from the browser", () => {
    expect(asksForCode(GEMINI_CODE_OUTPUT)).toBe(true);
    expect(asksForCode("Paste the authorization code: ")).toBe(true);
    expect(asksForCode(AGY_OUTPUT)).toBe(false);
  });

  test("the last line worth showing when it fails", () => {
    expect(
      lastMessage(
        `${AGY_OUTPUT}Could not open a browser automatically.\nError: login cancelled\n`
      )
    ).toBe("Error: login cancelled");
    expect(lastMessage(AGY_OUTPUT)).toBeUndefined();
  });

  test("Gemini CLI's ACP answer to `authenticate`", () => {
    expect(GEMINI_ACP_LOGIN.map((line) => JSON.parse(line).method)).toEqual([
      "initialize",
      "authenticate",
    ]);
    expect(geminiAcpOutcome('{"jsonrpc":"2.0","id":2,"result":null}')).toBe(
      "done"
    );
    expect(
      geminiAcpOutcome(
        '{"jsonrpc":"2.0","id":2,"error":{"code":-32000,"message":"Authentication cancelled by user."}}'
      )
    ).toEqual({ error: "Authentication cancelled by user." });
    expect(
      geminiAcpOutcome('{"jsonrpc":"2.0","id":1,"result":{"authMethods":[]}}')
    ).toBeUndefined();
    expect(geminiAcpOutcome("Enter the authorization code:")).toBeUndefined();
  });
});

describe("running a CLI's sign-in", () => {
  test("agy login: shows its URL, done once `--status` says signed in", async () => {
    const dir = tempDir();
    const script = fakeCli(
      dir,
      `import { writeFileSync } from "node:fs";
process.stdout.write(${JSON.stringify(AGY_OUTPUT)});
setTimeout(() => { writeFileSync(process.argv[2], "1"); }, 300);
setTimeout(() => { process.stdout.write("Signed in.\\n"); }, 400);
`
    );
    const { login } = loginWith(dir, script);
    await waitFor(() => login.view().url !== undefined);
    expect(login.view()).toEqual({
      status: "pending",
      needsCode: false,
      url: AUTH_URL,
    });
    await login.finished;
    expect(login.view().status).toBe("done");
  });

  test("a failed sign-in says why", async () => {
    const dir = tempDir();
    const script = fakeCli(
      dir,
      `process.stdout.write(${JSON.stringify(AGY_OUTPUT)});
process.stderr.write("Error: login cancelled\\n");
process.exit(1);
`
    );
    const { login } = loginWith(dir, script);
    await login.finished;
    expect(login.view()).toMatchObject({
      status: "error",
      message: "Error: login cancelled",
    });
  });

  test("gemini --acp: the ACP sign-in, then the process is stopped", async () => {
    const dir = tempDir();
    const script = fakeCli(
      dir,
      `import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const request = JSON.parse(line);
  if (request.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { protocolVersion: 1 } }) + "\\n");
  }
  if (request.method === "authenticate" && request.params.methodId === "oauth-personal") {
    setTimeout(() => {
      writeFileSync(process.argv[2], "1");
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: null }) + "\\n");
    }, 200);
  }
});
`
    );
    const { login, marker } = loginWith(dir, script, {
      input: GEMINI_ACP_LOGIN,
      onLine: geminiAcpOutcome,
      pollMs: 60_000,
    });
    await login.finished;
    expect(login.view().status).toBe("done");
    expect(existsSync(marker)).toBe(true);
  });

  test("no browser: the pasted code goes to the CLI", async () => {
    const dir = tempDir();
    const script = fakeCli(
      dir,
      `import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
process.stdout.write(${JSON.stringify(GEMINI_CODE_OUTPUT)});
const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (line === "4/0Ab-code") { writeFileSync(process.argv[2], "1"); }
});
`
    );
    const { login } = loginWith(dir, script);
    await waitFor(() => login.view().needsCode);
    expect(login.view().url).toStartWith("https://accounts.google.com/");
    login.submitCode(" 4/0Ab-code ");
    await login.finished;
    expect(login.view().status).toBe("done");
  });

  test("cancel stops the CLI", async () => {
    const dir = tempDir();
    const script = fakeCli(dir, "setInterval(() => undefined, 1000);\n");
    const { login } = loginWith(dir, script);
    login.cancel();
    await login.finished;
    expect(login.view()).toMatchObject({
      status: "error",
      message: "Sign-in cancelled",
    });
  });
});

describe("running a CLI's installer", () => {
  const installWith = (dir: string, body: string, download?: () => never) => {
    const target = join(dir, "bin", "agy");
    const script = join(dir, "install.mjs");
    writeFileSync(script, body);
    return {
      target,
      install: startCliInstall({
        script: download ?? (() => Promise.resolve(script)),
        command: (path) => ({
          program: process.execPath,
          args: [path, target],
        }),
        cwd: dir,
        env: { ...(process.env as Record<string, string>) },
        installed: () => existsSync(target),
        timeoutMs: 10_000,
      }),
    };
  };

  test("its progress while it runs, done once the CLI is there", async () => {
    const dir = tempDir();
    const { install } = installWith(
      dir,
      `import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const target = process.argv[2];
console.log("Downloading agy 1.6.4 for linux_amd64...");
await new Promise((resolve) => setTimeout(resolve, 300));
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, "#!/bin/sh");
console.log("Installed agy to " + target);
`
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(install.view()).toMatchObject({
      status: "pending",
      progress: "Downloading agy 1.6.4 for linux_amd64...",
    });
    await install.finished;
    expect(install.view()).toEqual({
      status: "done",
      needsCode: false,
      message: "Installed",
    });
  });

  test("a failing installer: its last line is the error", async () => {
    const dir = tempDir();
    const { install } = installWith(
      dir,
      `console.error("Error: checksum mismatch for agy.tar.gz");
process.exit(1);
`
    );
    await install.finished;
    expect(install.view()).toMatchObject({
      status: "error",
      message: "Error: checksum mismatch for agy.tar.gz",
    });
  });

  test("an installer that ends without the CLI is an error", async () => {
    const dir = tempDir();
    const { install } = installWith(dir, "console.log('done');\n");
    await install.finished;
    expect(install.view().message).toBe(
      "The installer finished, but the CLI isn't where it said."
    );
  });

  test("a download that fails says so", async () => {
    const dir = tempDir();
    const { install } = installWith(dir, "", () => {
      throw new Error("https://antigravity.google/cli/install.sh answered 503");
    });
    await install.finished;
    expect(install.view()).toMatchObject({
      status: "error",
      message:
        "Couldn't download the installer: https://antigravity.google/cli/install.sh answered 503",
    });
  });
});
