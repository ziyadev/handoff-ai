import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { browserGroupHeaders } from "../src/browser-spec.ts";
import type { McpClient } from "./support/person-chrome.ts";
import { startWithBrowser } from "./support/person-chrome.ts";

// Two agents in the Browser at once, on the same page (docs/browser.md):
// the network check that holds back what a "look" call's page sends covers
// the calling agent's own tab only. One agent's look never holds another's
// allowed change, and one agent's change never lets another's held-back
// request through. Real Chrome with Handoff's extension, through the
// runtime's proxy.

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

/** A click by the element's name, with what the agent declared. */
const clicker =
  (agent: McpClient) =>
  async (name: string, declared: Record<string, unknown>): Promise<string> => {
    const target = await agent.refOf(name);
    return (
      await agent.call("browser_click", { element: name, target, ...declared })
    ).text;
  };

const look = { effect: "look" };
const allowedChange = {
  effect: "change",
  summary: "Save the note",
  ask_first: "none",
};

describe("two agents in the Browser at once (real Chrome)", () => {
  test(
    "each agent's request check covers its own tab only",
    async () => {
      await new Promise<void>((resolve) => {
        site.listen(0, "127.0.0.1", resolve);
      });
      const { port } = site.address() as { port: number };
      const notes = `http://127.0.0.1:${port}/notes`;
      const browser = await startWithBrowser({
        dataDir: join(root, "data"),
        profileDir: join(root, "person-profile"),
      });
      // Two agents of one thread: one tab group, a tab each.
      const group = browserGroupHeaders({
        key: "thread-notes",
        title: "Notes",
      });
      const anaClient = browser.agent(group);
      const benClient = browser.agent(group);
      const ana = {
        ...anaClient,
        call: async (name: string, args: Record<string, unknown> = {}) =>
          (await anaClient.call(name, args)).text,
        click: clicker(anaClient),
      };
      const ben = {
        ...benClient,
        call: async (name: string, args: Record<string, unknown> = {}) =>
          (await benClient.call(name, args)).text,
        click: clicker(benClient),
      };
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
        await browser.stop();
      }
    },
    { timeout: 120_000 }
  );
});
