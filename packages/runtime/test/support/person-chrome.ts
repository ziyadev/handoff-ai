/**
 * The Browser in tests: the person's own Chrome (Chrome for Testing or
 * Chromium, which load an unpacked extension from the command line) with
 * Handoff's extension, paired with a runtime started here. Every real-Chrome
 * browser test drives agents through it, as on a person's computer.
 */
import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { refNames } from "../../src/browser-guard.ts";
import { BROWSER_MCP_PATH } from "../../src/browser-spec.ts";
import type { BrowserReport } from "../../src/local/browser.ts";
import { browserCandidates, browserToken } from "../../src/local/browser.ts";
import { EXTENSION_IDS } from "../../src/local/browser-extension.ts";
import type { RuntimeOptions } from "../../src/local/index.ts";
import { startRuntime } from "../../src/local/index.ts";

const REPO = join(import.meta.dir, "..", "..", "..", "..");
export const EXTENSION_DIR = join(REPO, "apps", "extension");
export const SECRET = "service-secret-for-tests";

/** Playwright's own Chromium (Chrome for Testing), as `@playwright/mcp` pins it. */
const playwrightChromium = (): string | undefined => {
  try {
    const load = createRequire(
      import.meta.resolve("@playwright/mcp/package.json")
    );
    const core = load("playwright-core") as {
      chromium: { executablePath: () => string };
    };
    return core.chromium.executablePath();
  } catch {
    return undefined;
  }
};

const BRANDED = /^(?:Google Chrome|Microsoft Edge|Brave Browser) \d/u;

/**
 * A Chrome that loads an unpacked extension from the command line. Branded
 * Google Chrome and Edge 137+ ignore `--load-extension` (people load it from
 * the extensions page, which a test can't click), so: the browser in
 * HANDOFF_TEST_EXTENSION_CHROME, else Playwright's Chrome for Testing, else
 * an installed Chromium or Chrome for Testing. None: the test fails and says
 * how to get one (CI installs it, .github/workflows/ci.yml).
 */
export const findChrome = (): string => {
  const candidates = [
    process.env.HANDOFF_TEST_EXTENSION_CHROME,
    playwrightChromium(),
    ...browserCandidates(process.platform, process.env).map(
      (candidate) => candidate.path
    ),
  ].filter((path): path is string => Boolean(path) && existsSync(path ?? ""));
  const found = candidates.find((path) => {
    const version = spawnSync(path, ["--version"], { encoding: "utf8" });
    return !BRANDED.test((version.stdout ?? "").trim());
  });
  if (!found) {
    throw new Error(
      "This test needs a Chrome that loads unpacked extensions (Chromium or Chrome for Testing): run `bun run --filter @handoff/runtime install:test-chrome`, or set HANDOFF_TEST_EXTENSION_CHROME."
    );
  }
  return found;
};

/** Builds the extension (apps/extension/dist). */
export const buildExtension = (): void => {
  const built = spawnSync("bun", ["scripts/build.ts"], {
    cwd: EXTENSION_DIR,
    encoding: "utf8",
  });
  if (built.status !== 0) {
    throw new Error(`The extension didn't build: ${built.stderr}`);
  }
};

/** The test's own handle on the person's Chrome (DevTools, not the agent's way). */
export const devtools = (port: number) => {
  const targets = async () =>
    (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
      type: string;
      url: string;
      webSocketDebuggerUrl: string;
    }[];
  return {
    open: async (url: string) => {
      await fetch(
        `http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`,
        { method: "PUT" }
      );
    },
    /** Runs `expression` in Handoff's extension (its service worker). */
    inExtension: async (expression: string): Promise<unknown> => {
      const worker = (await targets()).find(
        (target) =>
          target.type === "service_worker" &&
          target.url.startsWith(`chrome-extension://${EXTENSION_IDS[0]}/`)
      );
      if (!worker) {
        throw new Error("Handoff's extension isn't running.");
      }
      const socket = new WebSocket(worker.webSocketDebuggerUrl);
      await new Promise((resolve) => socket.addEventListener("open", resolve));
      const answer = new Promise<unknown>((resolve) => {
        socket.addEventListener("message", (event) => {
          const message = JSON.parse(String(event.data)) as {
            id?: number;
            result?: { result?: { value?: unknown } };
          };
          if (message.id === 1) {
            resolve(message.result?.result?.value);
          }
        });
      });
      socket.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        })
      );
      const value = await answer;
      socket.close();
      return value;
    },
    pages: async () =>
      (await targets()).filter((target) => target.type === "page"),
  };
};

export interface ToolResult {
  isError: boolean;
  /** `_meta` of the result (the Browser not connected). */
  meta?: Record<string, unknown>;
  text: string;
}

/** An agent's MCP client on `/browser/mcp`. */
export const mcpClient = (
  url: string,
  token: string,
  headers: Record<string, string> = {}
) => {
  let sessionId: string | undefined;
  let id = 0;
  const post = async (body: Record<string, unknown>) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
    sessionId = response.headers.get("mcp-session-id") ?? sessionId;
    return await response.text();
  };
  const call = async (
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<ToolResult> => {
    id += 1;
    const text = await post({
      id,
      method: "tools/call",
      params: { name, arguments: args },
    });
    const line =
      text
        .split("\n")
        .find((item) => item.startsWith("data: "))
        ?.slice("data: ".length) ?? text;
    const { result } = JSON.parse(line) as {
      result?: {
        _meta?: Record<string, unknown>;
        content?: { text?: string }[];
        isError?: boolean;
      };
    };
    return {
      isError: result?.isError === true,
      text: (result?.content ?? []).map((item) => item.text ?? "").join("\n"),
      ...(result?._meta ? { meta: result._meta } : {}),
    };
  };
  const refOf = async (name: string) => {
    const { text } = await call("browser_snapshot");
    return [...refNames(text)].find(([, item]) => item === name)?.[0];
  };
  return {
    initialize: async () => {
      id += 1;
      await post({
        id,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "handoff-test", version: "1" },
        },
      });
      await post({ method: "notifications/initialized" });
    },
    /** `tools/list` (works with no Browser). */
    list: async (): Promise<string> => {
      id += 1;
      return await post({ id, method: "tools/list", params: {} });
    },
    call,
    refOf,
    session: () => sessionId,
  };
};

export type McpClient = ReturnType<typeof mcpClient>;

/** The person's Chrome, with Handoff's extension (unpacked) loaded. */
export const launchPersonChrome = async (input: {
  debugPort: number;
  profileDir: string;
}): Promise<ChildProcess> => {
  const dist = join(EXTENSION_DIR, "dist");
  const chrome = spawn(
    findChrome(),
    [
      "--headless=new",
      `--user-data-dir=${input.profileDir}`,
      `--load-extension=${dist}`,
      `--disable-extensions-except=${dist}`,
      `--remote-debugging-port=${input.debugPort}`,
      "--no-first-run",
      "--no-default-browser-check",
      // As Playwright launches Chromium: CI runners (Ubuntu 24.04) and
      // root in dev containers leave Chrome for Testing no sandbox.
      "--no-sandbox",
      "about:blank",
    ],
    { stdio: "ignore" }
  );
  const person = devtools(input.debugPort);
  for (let tries = 0; tries < 50; tries += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: waiting for Chrome
    const ready = await person.pages().catch(() => undefined);
    if (ready) {
      break;
    }
    await sleep(200);
  }
  return chrome;
};

/**
 * A runtime and the person's Chrome, its extension paired (Connect) unless
 * `paired: false`. What the runtime reports to Convex is kept in `reports`.
 */
export const startWithBrowser = async (input: {
  browser?: RuntimeOptions["browser"];
  dataDir: string;
  /** Leave the Browser unpaired (the test connects it later). */
  paired?: boolean;
  profileDir: string;
}) => {
  buildExtension();
  const debugPort = 19_000 + Math.floor(Math.random() * 900);
  const person = devtools(debugPort);
  const reports: BrowserReport[] = [];
  let chrome: ChildProcess | undefined;
  const runtime = await startRuntime({
    port: 0,
    dataDir: input.dataDir,
    serviceSecret: SECRET,
    credKey: Buffer.alloc(32, 7).toString("base64"),
    convexSiteUrl: "http://127.0.0.1:9",
    skipToolInstall: true,
    hostLogins: false,
    llmGateway: { handle: () => Promise.resolve(undefined) },
    log: (message) => process.env.BROWSER_TEST_LOG && console.log(message),
    browser: {
      openInBrowser: async (url) => {
        await person.open(url);
        return true;
      },
      report: (report) => {
        reports.push(report);
        return Promise.resolve();
      },
      ...input.browser,
    },
  });
  const route = async (path: string, body: Record<string, unknown> = {}) =>
    (await (
      await fetch(`${runtime.url}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${SECRET}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      })
    ).json()) as Record<string, unknown>;
  const startChrome = async () => {
    chrome = await launchPersonChrome({
      debugPort,
      profileDir: input.profileDir,
    });
  };
  /** Connect (Settings): pairs and waits until the Browser is connected. */
  const connect = async (): Promise<boolean> => {
    const paired = await route("/browser/extension/pair");
    if (paired.opened !== true) {
      return false;
    }
    for (let tries = 0; tries < 50; tries += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: waiting for the extension
      await sleep(200);
      if ((await route("/browser/status")).connected === true) {
        return true;
      }
    }
    return false;
  };
  if (input.paired !== false) {
    await startChrome();
    if (!(await connect())) {
      throw new Error("The Browser didn't connect.");
    }
  }
  const agent = (headers: Record<string, string> = {}, access?: "look") =>
    mcpClient(
      `${runtime.url}${BROWSER_MCP_PATH}`,
      browserToken(SECRET, access),
      headers
    );
  return {
    agent,
    chrome: () => chrome,
    connect,
    person,
    reports,
    route,
    runtime,
    startChrome,
    stop: async () => {
      chrome?.kill();
      chrome = undefined;
      await runtime.stop();
    },
    stopChrome: () => {
      chrome?.kill();
      chrome = undefined;
    },
  };
};
