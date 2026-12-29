/**
 * The Handoff window's bookkeeping with a stand-in Chrome (a loopback
 * server that answers like Chrome's DevTools endpoint): which window is
 * ours, reusing one already open, what "Open browser" opens, a Chrome that
 * hands its window to one already open, and the proxy's refusals.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BROWSER_MCP_PATH } from "../src/browser-spec.ts";
import { BrowserService, browserToken } from "../src/local/browser.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "handoff-window-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/**
 * A stand-in Chrome DevTools endpoint; records the requests it gets.
 * `slowVersions`: how many of the first `/json/version` answers take
 * `slowMs` (a busy Chrome).
 */
const fakeChrome = async (id: string, slowVersions = 0, slowMs = 0) => {
  const requests: string[] = [];
  let versions = 0;
  const server: Server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader("content-type", "application/json");
    if (request.url === "/json/version") {
      versions += 1;
      const answer = JSON.stringify({
        Browser: "Chrome/150",
        webSocketDebuggerUrl: `ws://127.0.0.1/devtools/browser/${id}`,
      });
      setTimeout(
        () => response.end(answer),
        versions <= slowVersions ? slowMs : 0
      );
      return;
    }
    if (request.url?.startsWith("/json/new?")) {
      response.end(JSON.stringify({ id: "tab-1" }));
      return;
    }
    response.end("{}");
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  cleanups.push(() => server.close());
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { port, requests };
};

const serviceWith = (state: Record<string, unknown>) => {
  const dataDir = tempDir();
  mkdirSync(join(dataDir, "browser"), { recursive: true });
  writeFileSync(join(dataDir, "browser", "state.json"), JSON.stringify(state));
  const service = new BrowserService({
    dataDir,
    serviceSecret: "s",
    executablePath: null,
    ownBrowsers: [],
  });
  return { dataDir, service };
};

describe("the Handoff window", () => {
  test("is the browser Handoff started, not another program on its port", async () => {
    const chrome = await fakeChrome("handoff-window");
    const ours = serviceWith({
      cdpPort: chrome.port,
      browserId: "handoff-window",
    });
    expect(await ours.service.running()).toBe(true);

    const other = serviceWith({
      cdpPort: chrome.port,
      browserId: "an-old-window",
    });
    expect(await other.service.running()).toBe(false);
  });

  test("a window open from before the runtime restarted is reused and remembered", async () => {
    const chrome = await fakeChrome("left-open");
    // Saved before ids were kept: the port alone.
    const { dataDir, service } = serviceWith({ cdpPort: chrome.port });
    expect(await service.running()).toBe(true);
    expect(
      JSON.parse(readFileSync(join(dataDir, "browser", "state.json"), "utf8"))
    ).toEqual({ cdpPort: chrome.port, browserId: "left-open" });
    // Already open: Open browser adds a tab there, it starts no second one.
    await service.open();
    expect(
      chrome.requests.some((line) => line.startsWith("PUT /json/new?"))
    ).toBe(true);
  });

  test("Open browser shows the start page, and keeps a link's & and #", async () => {
    const chrome = await fakeChrome("w");
    const { service } = serviceWith({ cdpPort: chrome.port, browserId: "w" });
    service.setRuntimeUrl("http://127.0.0.1:14337");
    await service.open();
    await service.open("https://shop.example/?a=1&b=2#reviews");
    const opened = chrome.requests
      .filter((line) => line.startsWith("PUT /json/new?"))
      .map((line) => decodeURIComponent(line.slice("PUT /json/new?".length)));
    expect(opened).toEqual([
      "http://127.0.0.1:14337/browser/start",
      "https://shop.example/?a=1&b=2#reviews",
    ]);
    // And brings that tab to the front.
    expect(chrome.requests).toContain("GET /json/activate/tab-1");
  });

  test.skipIf(process.platform === "win32")(
    "a busy window that answers slowly is still the open one: no second Chrome",
    async () => {
      // Slower than the quick look, twice: the first call's look and the
      // look before starting a window.
      const chrome = await fakeChrome("busy", 2, 2000);
      const dir = tempDir();
      mkdirSync(join(dir, "browser"), { recursive: true });
      writeFileSync(
        join(dir, "browser", "state.json"),
        JSON.stringify({ cdpPort: chrome.port, browserId: "busy" })
      );
      const started = join(dir, "started");
      const fake = join(dir, "chrome");
      writeFileSync(fake, `#!/bin/sh\ntouch "${started}"\nexit 0\n`);
      chmodSync(fake, 0o755);
      const service = new BrowserService({
        dataDir: dir,
        serviceSecret: "s",
        executablePath: fake,
        headless: true,
        ownBrowsers: [],
      });
      await service.open();
      expect(existsSync(started)).toBe(false);
      expect(
        chrome.requests.some((line) => line.startsWith("PUT /json/new?"))
      ).toBe(true);
      expect(
        JSON.parse(readFileSync(join(dir, "browser", "state.json"), "utf8"))
      ).toEqual({ cdpPort: chrome.port, browserId: "busy" });
    },
    { timeout: 30_000 }
  );

  test.skipIf(process.platform === "win32")(
    "a Chrome that hands its window to one already open without the agents' connection says so",
    async () => {
      const dir = tempDir();
      const fake = join(dir, "chrome");
      // What Chrome does when its profile is open already: passes the URL
      // over and exits 0.
      writeFileSync(fake, "#!/bin/sh\nexit 0\n");
      chmodSync(fake, 0o755);
      const service = new BrowserService({
        dataDir: dir,
        serviceSecret: "s",
        executablePath: fake,
        headless: true,
        ownBrowsers: [],
      });
      await expect(service.open()).rejects.toThrow(
        "Close every Handoff browser window"
      );
      expect((await service.status()).lastError).toContain("already open");
    },
    { timeout: 30_000 }
  );
});

describe("the agents' endpoint", () => {
  const post = (service: BrowserService, token: string, body: unknown) =>
    service.handle(
      new Request(`http://127.0.0.1:1${BROWSER_MCP_PATH}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(body),
      })
    );
  const click = {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: {
      name: "browser_click",
      arguments: {
        element: "Continue",
        effect: "change",
        summary: "pay for the order",
        ask_first: "Paying for anything",
      },
    },
  };

  test("refuses unknown tokens, and refuses before opening any window", async () => {
    const { service } = serviceWith({});
    expect((await post(service, "nope", click))?.status).toBe(401);

    const look = await post(service, browserToken("s", "look"), click);
    const refusal = (await look?.json()) as {
      id: number;
      result: { content: { text: string }[]; isError: boolean };
    };
    expect(refusal.id).toBe(4);
    expect(refusal.result.isError).toBe(true);
    expect(refusal.result.content[0]?.text).toContain("may only look");

    const act = await post(service, browserToken("s", "act"), click);
    const asked = (await act?.json()) as {
      result: { content: { text: string }[] };
    };
    expect(asked.result.content[0]?.text).toContain("Ask me first");
    // Nothing was started for a refused call.
    expect(await service.running()).toBe(false);
  });

  test("each access level has its own token; the default is the old one", () => {
    const tokens = new Set(
      (["look", "act", "approved"] as const).map((access) =>
        browserToken("s", access)
      )
    );
    expect(tokens.size).toBe(3);
    expect(browserToken("s")).toBe(browserToken("s", "act"));
  });

  test("the start page answers only on loopback names", async () => {
    const { service } = serviceWith({});
    const page = await service.handle(
      new Request("http://127.0.0.1:1/browser/start")
    );
    expect(page?.status).toBe(200);
    const html = (await page?.text()) ?? "";
    expect(html).toContain("Agents use this window.");
    expect(html).toContain(
      "Sign in to the sites you want them to use (Instagram, Gmail…); they stay signed in."
    );
    expect(html).toContain("You can watch them work here.");
    const rebound = await service.handle(
      new Request("http://evil.example:1/browser/start")
    );
    expect(rebound?.status).toBe(403);
    const state = await service.handle(
      new Request("http://localhost:1/browser/start/state")
    );
    expect(await state?.json()).toEqual({ connected: false, agent: null });
    const tryIt = await service.handle(
      new Request("http://127.0.0.1:1/browser/start/try", { method: "POST" })
    );
    expect(tryIt?.status).toBe(403);
  });
});
