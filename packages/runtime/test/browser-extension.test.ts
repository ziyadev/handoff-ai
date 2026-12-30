import { afterAll, describe, expect, test } from "bun:test";
import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { refNames } from "../src/browser-guard.ts";
import { BROWSER_MCP_PATH, browserGroupHeaders } from "../src/browser-spec.ts";
import { browserCandidates, browserToken } from "../src/local/browser.ts";
import {
  EXTENSION_IDS,
  EXTENSION_PATH,
  EXTENSION_PORTS,
  WELCOME,
} from "../src/local/browser-extension.ts";
import { startRuntime } from "../src/local/index.ts";

// The person's own browser through Handoff's extension (docs/browser.md
// "Your own browser"): real Chrome with the unpacked extension, paired with
// the runtime. The Settings check fails, then passes; an agent's tabs open
// in a group titled after its task, with the person's sign-ins; it clicks
// and types there through the same proxy and gate as every agent; it never
// reaches the person's other tabs nor the browser's cookies.

const REPO = join(import.meta.dir, "..", "..", "..");
const EXTENSION_DIR = join(REPO, "apps", "extension");
const root = mkdtempSync(join(tmpdir(), "handoff-browser-extension-"));
const posted: string[] = [];

const page = (title: string, body: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;

const site = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://site");
  const signedIn = (request.headers.cookie ?? "").includes("session=ana");
  if (url.pathname === "/login") {
    response.writeHead(200, {
      "content-type": "text/html",
      "set-cookie": "session=ana; Path=/; HttpOnly; SameSite=Lax",
    });
    response.end(page("Signed in", "<p>Welcome back, Ana</p>"));
    return;
  }
  if (request.method === "POST" && url.pathname === "/post") {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      posted.push(signedIn ? `ana: ${body}` : `anonymous: ${body}`);
      response.writeHead(303, { location: "/composer?posted=1" });
      response.end();
    });
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end(
    page(
      "Composer",
      `<p>${signedIn ? "Signed in as Ana" : "Please sign in"}</p>
       <p>${url.searchParams.get("posted") ? "Your post is live" : ""}</p>
       <form method="post" action="/post" enctype="text/plain">
         <label>Message <input name="message"></label>
         <button>Post</button>
       </form>`
    )
  );
});

let chrome: ChildProcess | undefined;

afterAll(() => {
  chrome?.kill();
  site.close();
  rmSync(root, { recursive: true, force: true });
});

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
    // No Playwright here: the installed browsers below.
  }
};

const BRANDED = /^(?:Google Chrome|Microsoft Edge|Brave Browser) \d/u;

/**
 * A Chrome that loads an unpacked extension from the command line. Branded
 * Google Chrome and Edge 137+ ignore `--load-extension` (people still load it
 * from the extensions page, which a test can't click), so: the browser in
 * HANDOFF_TEST_EXTENSION_CHROME, else Playwright's Chrome for Testing, else
 * an installed Chromium or Chrome for Testing. None: the test fails and says
 * how to get one (CI installs it, .github/workflows/ci.yml).
 */
const findChrome = (): string => {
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

/** The test's own handle on the person's Chrome (DevTools, not the agent's way). */
const devtools = (port: number) => ({
  open: async (url: string) => {
    await fetch(
      `http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`,
      { method: "PUT" }
    );
  },
  /** Runs `expression` in Handoff's extension (its service worker). */
  inExtension: async (expression: string): Promise<unknown> => {
    const targets = (await (
      await fetch(`http://127.0.0.1:${port}/json/list`)
    ).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
    const worker = targets.find(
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
    (
      (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
        type: string;
        url: string;
      }[]
    ).filter((target) => target.type === "page"),
});

const mcpClient = (
  url: string,
  token: string,
  headers: Record<string, string>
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
  ): Promise<string> => {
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
      result?: { content?: { text?: string }[] };
    };
    return (result?.content ?? []).map((item) => item.text ?? "").join("\n");
  };
  const refOf = async (name: string) => {
    const snapshot = await call("browser_snapshot");
    return [...refNames(snapshot)].find(([, item]) => item === name)?.[0];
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
    call,
    refOf,
  };
};

/** A WebSocket's first answer (or its close code). */
const firstAnswer = (ws: WebSocket): Promise<string> =>
  new Promise((resolve) => {
    ws.addEventListener("message", (event) => resolve(String(event.data)));
    ws.addEventListener("close", (event) => resolve(`closed ${event.code}`));
    ws.addEventListener("error", () => resolve("error"));
  });

describe("Handoff's extension: the person's own browser (real Chrome)", () => {
  test("the extension's protocol matches the runtime's", () => {
    const protocol = readFileSync(
      join(EXTENSION_DIR, "src", "protocol.ts"),
      "utf8"
    );
    const ports = EXTENSION_PORTS.map((port) =>
      port.toLocaleString("en-US").replace(",", "_")
    ).join(", ");
    expect(protocol).toContain(`EXTENSION_PORTS = [${ports}]`);
    expect(protocol).toContain(`EXTENSION_PATH = "${EXTENSION_PATH}"`);
    expect(protocol).toContain(`WELCOME = "${WELCOME}"`);
    const manifest = JSON.parse(
      readFileSync(join(EXTENSION_DIR, "static", "manifest.json"), "utf8")
    ) as { key: string; permissions: string[] };
    // The manifest key gives the unpacked copy the id the runtime allows.
    const der = Buffer.from(manifest.key, "base64");
    const hash = createHash("sha256").update(der).digest("hex");
    const id = [...hash.slice(0, 32)]
      .map((char) => String.fromCodePoint(97 + Number.parseInt(char, 16)))
      .join("");
    expect(EXTENSION_IDS).toContain(id);
    // Never cookies: no permission that reads them.
    expect(manifest.permissions).not.toContain("cookies");
  });

  test(
    "pairs, checks, and an agent works in a named tab group with the person's sign-ins",
    async () => {
      const built = spawnSync("bun", ["scripts/build.ts"], {
        cwd: EXTENSION_DIR,
        encoding: "utf8",
      });
      expect(built.status).toBe(0);
      await new Promise<void>((resolve) => {
        site.listen(0, "127.0.0.1", resolve);
      });
      const { port: sitePort } = site.address() as { port: number };
      const siteUrl = `http://127.0.0.1:${sitePort}`;
      const debugPort = 19_000 + Math.floor(Math.random() * 500);
      const person = devtools(debugPort);
      const secret = "service-secret-for-tests";
      const runtime = await startRuntime({
        port: 0,
        dataDir: join(root, "data"),
        serviceSecret: secret,
        credKey: Buffer.alloc(32, 7).toString("base64"),
        convexSiteUrl: "http://127.0.0.1:9",
        skipToolInstall: true,
        hostLogins: false,
        llmGateway: { handle: () => Promise.resolve(undefined) },
        log: (message) => process.env.BROWSER_TEST_LOG && console.log(message),
        browser: {
          // The Handoff window must not be needed: no browser for it.
          executablePath: null,
          headless: true,
          ownBrowsers: [],
          openInBrowser: async (url) => {
            await person.open(url);
            return true;
          },
        },
      });
      const route = async (path: string, body: Record<string, unknown> = {}) =>
        (await (
          await fetch(`${runtime.url}${path}`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${secret}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(body),
          })
        ).json()) as Record<string, unknown>;
      try {
        // 1. Before the person connects their browser: the check says what to do.
        const before = (await route("/browser/extension/check")).check as {
          ok: boolean;
          problem: string;
        };
        expect(before.ok).toBe(false);
        expect(before.problem).toContain("Connect your browser");

        // The person's Chrome, with the extension loaded unpacked, and a
        // site they're signed in to.
        const dist = join(EXTENSION_DIR, "dist");
        chrome = spawn(
          findChrome(),
          [
            "--headless=new",
            `--user-data-dir=${join(root, "person-profile")}`,
            `--load-extension=${dist}`,
            `--disable-extensions-except=${dist}`,
            `--remote-debugging-port=${debugPort}`,
            "--no-first-run",
            "--no-default-browser-check",
            // As Playwright launches Chromium: CI runners (Ubuntu 24.04) and
            // root in dev containers leave Chrome for Testing no sandbox.
            "--no-sandbox",
            "about:blank",
          ],
          { stdio: "ignore" }
        );
        for (let tries = 0; tries < 50; tries += 1) {
          // biome-ignore lint/performance/noAwaitInLoops: waiting for Chrome
          const ready = await person.pages().catch(() => undefined);
          if (ready) {
            break;
          }
          await sleep(200);
        }
        await person.open(`${siteUrl}/login`);
        await sleep(1000);

        // 2. Connect your browser: the pairing page opens there, the
        // extension connects, the check passes.
        const paired = await route("/browser/extension/pair");
        expect(paired.opened).toBe(true);
        let status: { extension?: { connected?: boolean } } = {};
        for (
          let tries = 0;
          tries < 50 && !status.extension?.connected;
          tries += 1
        ) {
          // biome-ignore lint/performance/noAwaitInLoops: waiting for the extension
          await sleep(200);
          status = await route("/browser/status");
        }
        expect(status.extension?.connected).toBe(true);
        const check = (await route("/browser/extension/check")).check as {
          ok: boolean;
          steps: { id: string; ok: boolean }[];
        };
        expect(check.ok).toBe(true);
        expect(check.steps.map((step) => step.id)).toEqual([
          "connected",
          "group",
          "read",
          "signins",
        ]);

        // A website can't reach the bridge; a wrong token is turned away.
        const fromSite = await fetch(
          `http://127.0.0.1:${EXTENSION_PORTS[0]}${EXTENSION_PATH}`,
          { headers: { origin: siteUrl, upgrade: "websocket" } }
        );
        expect(fromSite.status).toBe(403);
        const stranger = new WebSocket(
          `ws://127.0.0.1:${EXTENSION_PORTS[0]}${EXTENSION_PATH}`,
          { headers: { origin: `chrome-extension://${EXTENSION_IDS[0]}` } }
        );
        stranger.addEventListener("open", () =>
          stranger.send(
            JSON.stringify({ type: "hello", token: "x".repeat(43) })
          )
        );
        expect(await firstAnswer(stranger)).toBe("closed 4003");

        // 3. An agent of task HND-12: its tab opens in a group titled after
        // the task, signed in as the person, and it posts there.
        const agent = mcpClient(
          `${runtime.url}${BROWSER_MCP_PATH}`,
          browserToken(secret),
          browserGroupHeaders({ key: "thread-12", title: "HND-12 Post on X" })
        );
        await agent.initialize();
        const opened = await agent.call("browser_navigate", {
          url: `${siteUrl}/composer`,
        });
        expect(opened).toContain("Composer");
        const shown = await agent.call("browser_snapshot");
        expect(shown).toContain("Signed in as Ana");
        await agent.call("browser_type", {
          element: "Message",
          target: await agent.refOf("Message"),
          text: "Fresh croissants at 9",
          effect: "change",
          summary: "Type the post",
          ask_first: "none",
        });
        const clicked = await agent.call("browser_click", {
          element: "Post",
          target: await agent.refOf("Post"),
          effect: "change",
          summary: "Post the message",
          ask_first: "none",
        });
        expect(clicked).not.toContain("### Error");
        await sleep(500);
        expect(posted).toEqual(["ana: message=Fresh croissants at 9\r\n"]);
        expect(await agent.call("browser_snapshot")).toContain(
          "Your post is live"
        );

        // The person's own tab is still there, untouched; the agent's is in
        // the person's browser (same Chrome).
        const pages = await person.pages();
        expect(pages.some((item) => item.url === `${siteUrl}/login`)).toBe(
          true
        );
        expect(
          pages.some((item) => item.url.startsWith(`${siteUrl}/composer`))
        ).toBe(true);
        // The agent sees its own group's tabs only, never the person's.
        const listed = await agent.call("browser_tabs", { action: "list" });
        expect(listed).toContain("/composer");
        expect(listed).not.toContain("/login");
        // The tab group, as the browser shows it: titled after the task,
        // holding the agent's tab; the person's tab is in no group.
        const groups = (await person.inExtension(`(async () => {
          const groups = await chrome.tabGroups.query({});
          const tabs = await chrome.tabs.query({});
          return {
            groups: groups.map((group) => ({
              title: group.title,
              urls: tabs.filter((tab) => tab.groupId === group.id).map((tab) => tab.url),
            })),
            login: tabs.find((tab) => tab.url.endsWith("/login"))?.groupId,
          };
        })()`)) as {
          groups: { title: string; urls: string[] }[];
          login: number;
        };
        expect(groups.groups).toEqual([
          { title: "HND-12 Post on X", urls: [`${siteUrl}/composer?posted=1`] },
        ]);
        expect(groups.login).toBe(-1);

        // 4. The check fails, with what to fix, once the extension is gone.
        chrome.kill();
        chrome = undefined;
        await sleep(1000);
        const after = (await route("/browser/extension/check")).check as {
          ok: boolean;
          problem: string;
        };
        expect(after.ok).toBe(false);
        expect(after.problem).toContain("Turn on the Handoff extension");
      } finally {
        await runtime.stop();
      }
    },
    { timeout: 180_000 }
  );
});
