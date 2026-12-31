import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  BROWSER_NOT_CONNECTED,
  browserGroupHeaders,
} from "../src/browser-spec.ts";
import {
  EXTENSION_IDS,
  EXTENSION_PATH,
  EXTENSION_PORTS,
  WELCOME,
} from "../src/local/browser-extension.ts";
import { EXTENSION_DIR, startWithBrowser } from "./support/person-chrome.ts";

// The Browser (docs/browser.md): the person's own Chrome with Handoff's
// extension, paired with the runtime. Before it is connected an agent's
// call is refused, said so, and the thread hears of it; once connected the
// same call works. The Settings check fails, then passes; an agent's tabs
// open in a group titled after its task, with the person's sign-ins; it
// clicks and types there through the proxy and gate; the thread's tabs are
// reported and one can be brought to the front; it never reaches the
// person's other tabs nor the browser's cookies.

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

afterAll(() => {
  site.close();
  rmSync(root, { recursive: true, force: true });
});

/** A WebSocket's first answer (or its close code). */
const firstAnswer = (ws: WebSocket): Promise<string> =>
  new Promise((resolve) => {
    ws.addEventListener("message", (event) => resolve(String(event.data)));
    ws.addEventListener("close", (event) => resolve(`closed ${event.code}`));
    ws.addEventListener("error", () => resolve("error"));
  });

describe("the Browser: the person's own Chrome with Handoff's extension (real Chrome)", () => {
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
    "refused until connected, then pairs, checks, and an agent works in a named tab group with the person's sign-ins",
    async () => {
      await new Promise<void>((resolve) => {
        site.listen(0, "127.0.0.1", resolve);
      });
      const { port: sitePort } = site.address() as { port: number };
      const siteUrl = `http://127.0.0.1:${sitePort}`;
      const browser = await startWithBrowser({
        dataDir: join(root, "data"),
        profileDir: join(root, "person-profile"),
        paired: false,
        browser: { notConnectedWaitMs: 500 },
      });
      const { route, person, reports } = browser;
      const group = browserGroupHeaders({
        key: "thread-12",
        title: "HND-12 Post on X",
      });
      try {
        // 1. Before the person connects the Browser: Settings says so, the
        // check says what to do, and an agent's call is refused (tools are
        // still listed), with the thread told (its card).
        expect(await route("/browser/status")).toMatchObject({
          connected: false,
          paired: false,
        });
        const before = (await route("/browser/extension/check")).check as {
          ok: boolean;
          problem: string;
        };
        expect(before.ok).toBe(false);
        expect(before.problem).toContain("Click Connect");
        const early = browser.agent({
          ...group,
          "x-handoff-session": "session-12",
        });
        await early.initialize();
        expect(await early.list()).toContain("browser_navigate");
        const refused = await early.call("browser_navigate", {
          url: `${siteUrl}/composer`,
        });
        expect(refused.isError).toBe(true);
        expect(refused.text).toContain("The Browser isn't connected");
        expect(refused.meta?.[BROWSER_NOT_CONNECTED]).toBe(true);
        expect(reports).toContainEqual({
          kind: "not-connected",
          key: "thread-12",
          session: "session-12",
        });

        // The person's Chrome, with the extension loaded unpacked, and a
        // site they're signed in to.
        await browser.startChrome();
        await person.open(`${siteUrl}/login`);
        await sleep(1000);

        // 2. Connect: the pairing page opens there, the extension
        // connects, the check passes.
        expect(await browser.connect()).toBe(true);
        expect(await route("/browser/status")).toMatchObject({
          connected: true,
          paired: true,
        });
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

        // 3. The same agent tries again: its tab opens in a group titled
        // after the task, signed in as the person, and it posts there.
        const agent = early;
        const opened = await agent.call("browser_navigate", {
          url: `${siteUrl}/composer`,
        });
        expect(opened.isError).toBe(false);
        expect(opened.text).toContain("Composer");
        const shown = await agent.call("browser_snapshot");
        expect(shown.text).toContain("Signed in as Ana");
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
        expect(clicked.text).not.toContain("### Error");
        await sleep(500);
        expect(posted).toEqual(["ana: message=Fresh croissants at 9\r\n"]);
        expect((await agent.call("browser_snapshot")).text).toContain(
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
        expect(listed.text).toContain("/composer");
        expect(listed.text).not.toContain("/login");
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

        // 4. The thread's tabs, as Convex hears of them: the agent's tab,
        // its title and address, and the one it acted on last.
        await sleep(1000);
        const tabsReports = reports.filter(
          (report) => report.kind === "tabs" && report.key === "thread-12"
        );
        const latest = tabsReports.at(-1);
        if (latest?.kind !== "tabs") {
          throw new Error("No tabs report for the thread.");
        }
        expect(latest.tabs).toHaveLength(1);
        expect(latest.tabs[0]).toMatchObject({
          title: "Composer",
          url: `${siteUrl}/composer?posted=1`,
        });
        expect(latest.acted?.tabId).toBe(latest.tabs[0]?.tabId);
        // Clicking it in the thread brings it to the front.
        const focused = await route("/browser/tab/focus", {
          key: "thread-12",
          tabId: latest.tabs[0]?.tabId,
        });
        expect(focused).toMatchObject({ ok: true, found: true });
        const active = (await person.inExtension(
          "chrome.tabs.query({ active: true }).then((tabs) => tabs.map((tab) => tab.url))"
        )) as string[];
        expect(active).toContain(`${siteUrl}/composer?posted=1`);
        // Another thread's key can't reach it.
        expect(
          await route("/browser/tab/focus", {
            key: "thread-other",
            tabId: latest.tabs[0]?.tabId,
          })
        ).toMatchObject({ ok: true, found: false });

        // 5. The check fails, with what to fix, once the extension is gone;
        // an agent's call is refused again.
        browser.stopChrome();
        await sleep(1000);
        const after = (await route("/browser/extension/check")).check as {
          ok: boolean;
          problem: string;
        };
        expect(after.ok).toBe(false);
        expect(after.problem).toContain("Turn on the Handoff extension");
        const gone = await agent.call("browser_snapshot");
        expect(gone.meta?.[BROWSER_NOT_CONNECTED]).toBe(true);
      } finally {
        await browser.stop();
      }
    },
    { timeout: 180_000 }
  );
});
