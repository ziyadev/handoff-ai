import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { refNames } from "../src/browser-guard.ts";
import { BROWSER_MCP_PATH } from "../src/browser-spec.ts";
import {
  BrowserService,
  browserCandidates,
  browserToken,
} from "../src/local/browser.ts";
import { startRuntime } from "../src/local/index.ts";

// Two agents in the browser at once, on the same page (docs/browser.md):
// the network check that holds back what a "look" call's page sends covers
// the calling agent's own tab only. One agent's look never holds another's
// allowed change, and one agent's change never lets another's held-back
// request through. Real Chrome, through the runtime's proxy.

const root = mkdtempSync(join(tmpdir(), "handoff-browser-agents-"));
const received: string[] = [];

const NOTES = `<!doctype html><html><head><title>Notes</title></head><body>
<h1>Notes</h1>
<button id="save">Save note</button>
<button id="later">Save later</button>
<button id="draft">Keep draft</button>
<p id="said"></p>
<a href="/slow">Slow report</a>
<script>
const said = (text) => { document.getElementById("said").textContent = text; };
const send = async (path) => {
  try {
    const answer = await fetch(path, { method: "POST", body: "note" });
    said(answer.ok ? "Saved" : "Not saved");
  } catch { said("Not saved"); }
};
document.getElementById("save").onclick = () => send("/notes/save");
document.getElementById("later").onclick = () => setTimeout(() => send("/notes/save-later"), 600);
document.getElementById("draft").onclick = () => said("Draft kept");
</script></body></html>`;

const site = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://site");
  if (request.method === "POST") {
    received.push(url.pathname);
    response.writeHead(201);
    response.end("ok");
    return;
  }
  if (url.pathname === "/slow") {
    setTimeout(() => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<title>Slow report</title><p>Slow report: 3 rows</p>");
    }, 3000);
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end(NOTES);
});

afterAll(() => {
  site.close();
  rmSync(root, { recursive: true, force: true });
});

const findChrome = (): string => {
  const found = browserCandidates(process.platform, process.env).find(
    (candidate) => existsSync(candidate.path)
  );
  if (!found) {
    throw new Error("This test needs Chrome, Edge or Chromium installed.");
  }
  return found.path;
};

const mcpClient = (url: string, token: string) => {
  let sessionId: string | undefined;
  let id = 0;
  const post = async (body: Record<string, unknown>) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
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
  const click = async (name: string, declared: Record<string, unknown>) => {
    const snapshot = await call("browser_snapshot");
    const target = [...refNames(snapshot)].find(
      ([, item]) => item === name
    )?.[0];
    return await call("browser_click", { element: name, target, ...declared });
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
    click,
  };
};

const look = { effect: "look" };
const allowedChange = {
  effect: "change",
  summary: "Save the note",
  ask_first: "none",
};

describe("two agents in the browser at once (real Chrome)", () => {
  test(
    "each agent's request check covers its own tab only",
    async () => {
      await new Promise<void>((resolve) => {
        site.listen(0, "127.0.0.1", resolve);
      });
      const { port } = site.address() as { port: number };
      const notes = `http://127.0.0.1:${port}/notes`;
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
          executablePath: findChrome(),
          headless: true,
          ownBrowsers: [
            {
              name: "Google Chrome",
              channel: "chrome",
              dir: join(root, "no-user-chrome"),
            },
          ],
        },
      });
      const url = `${runtime.url}${BROWSER_MCP_PATH}`;
      const ana = mcpClient(url, browserToken(secret));
      const ben = mcpClient(url, browserToken(secret));
      try {
        await ana.initialize();
        await ben.initialize();
        await ana.call("browser_navigate", { url: notes });
        await ben.call("browser_navigate", { url: notes });

        // 1. Ana's "look" click on a slow link is still running when Ben
        // saves (an allowed change): Ben's save goes through.
        const anaSlow = ana.click("Slow report", look);
        await sleep(800);
        const benSave = await ben.click("Save note", allowedChange);
        expect(benSave).not.toContain("### Held back");
        await sleep(300);
        expect(received).toContain("/notes/save");
        expect(await ben.call("browser_snapshot")).toContain("Saved");
        expect(await anaSlow).not.toContain("### Held back");

        // 2. Ana's "look" click whose page sends a moment later is held,
        // even when Ben makes an allowed change meanwhile; Ana is told,
        // Ben isn't.
        await ana.call("browser_navigate", { url: notes });
        await ana.click("Save later", look);
        await ben.click("Keep draft", allowedChange);
        await sleep(1200);
        expect(received).not.toContain("/notes/save-later");
        expect(await ana.call("browser_snapshot")).toContain("Not saved");
        const benNext = await ben.click("Keep draft", allowedChange);
        expect(benNext).not.toContain("### Held back");
      } finally {
        await runtime.stop();
        // The Handoff window outlives the runtime: close it.
        await new BrowserService({
          dataDir: join(root, "data"),
          serviceSecret: secret,
        }).closeWindow();
      }
    },
    { timeout: 120_000 }
  );
});
