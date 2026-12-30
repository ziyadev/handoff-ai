import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { refNames } from "../src/browser-guard.ts";
import {
  callDeadlineMs,
  downloadsWords,
  newTabs,
  newTabsWords,
  PDF_TEXT_IN_RESULT,
  pdfWords,
  stuckOf,
  stuckWords,
} from "../src/browser-notes.ts";
import { BROWSER_MCP_PATH } from "../src/browser-spec.ts";
import {
  BrowserService,
  browserCandidates,
  browserToken,
} from "../src/local/browser.ts";
import {
  BrowserDownloads,
  readPdf,
  safeFileName,
} from "../src/local/browser-downloads.ts";
import { startRuntime } from "../src/local/index.ts";

// ---- The words (pure) -------------------------------------------------------

describe("what the agent is told when a page misbehaves", () => {
  test("a navigation that timed out is a page that didn't load", () => {
    const stuck = stuckOf(
      '### Error\nTimeoutError: Timeout 30000ms exceeded.\nCall log:\n\u001b[2m  - navigating to "https://slow.example/", waiting until "domcontentloaded"\u001b[22m\n'
    );
    expect(stuck).toEqual({
      kind: "navigation",
      ms: 30_000,
      url: "https://slow.example/",
    });
    const words = stuck ? stuckWords(stuck) : undefined;
    expect(words?.isError).toBe(true);
    expect(words?.text).toContain(
      "https://slow.example/ didn't finish loading within 30 s"
    );
  });

  test("a click that went through while its page still loads isn't an error", () => {
    const stuck = stuckOf(
      "### Error\nTimeoutError: Timeout 5000ms exceeded.\nCall log:\n  - performing click action\n  - click action done\n  - waiting for scheduled navigations to finish\n"
    );
    expect(stuck).toMatchObject({
      kind: "pending-navigation",
      action: "click",
    });
    const words = stuck ? stuckWords(stuck) : undefined;
    expect(words?.isError).toBe(false);
    expect(words?.text).toContain("Don't do it again");
  });

  test("a click the page never answered, and a page that answers nothing", () => {
    expect(
      stuckOf(
        "### Error\nTimeoutError: Timeout 5000ms exceeded.\nCall log:\n  - scrolling into view if needed\n  - performing click action\n"
      )
    ).toMatchObject({ kind: "frozen-action", action: "click" });
    expect(
      stuckOf("### Error\nTimeoutError: Timeout 30000ms exceeded.")
    ).toEqual({ kind: "frozen", ms: 30_000 });
    // Not a timeout, or an element that isn't there: Playwright's own words.
    expect(stuckOf("### Error\nRef e9 not found")).toBeUndefined();
    expect(
      stuckOf(
        "### Error\nTimeoutError: Timeout 5000ms exceeded.\nCall log:\n  - waiting for locator('aria-ref=e3')\n"
      )
    ).toBeUndefined();
    expect(stuckOf("### Result\nTimeout 5000ms exceeded")).toBeUndefined();
  });

  test("the proxy waits longer only for a wait the agent asked for", () => {
    expect(callDeadlineMs("browser_snapshot", {})).toBe(60_000);
    expect(callDeadlineMs("browser_wait_for", { time: 120 })).toBe(135_000);
    expect(callDeadlineMs("browser_snapshot", {}, 5000)).toBe(5000);
  });

  test("a new tab is found by address and named with its index", () => {
    const before = [
      { index: 0, current: false, title: "Start", url: "http://a/start" },
      { index: 1, current: true, title: "Home", url: "http://a/" },
    ];
    const now = [
      ...before,
      { index: 2, current: false, title: "Popup", url: "http://a/popup" },
    ];
    const added = newTabs(before, now);
    expect(added.map((tab) => tab.url)).toEqual(["http://a/popup"]);
    expect(newTabsWords(added)).toContain("- 2: Popup (http://a/popup)");
    expect(newTabsWords(added)).toContain('browser_tabs (action "select"');
    // A tab that closed shifts the indexes; nothing new.
    expect(newTabs(now, [now[0], now[2]].filter(Boolean) as never)).toEqual([]);
    // A second tab on the same address is new.
    expect(
      newTabs(before, [...before, { ...before[1], index: 2 }])
    ).toHaveLength(1);
  });

  test("downloads say where the file is, and a PDF's text", () => {
    const words = downloadsWords([
      {
        bytes: 2048,
        name: "a.pdf",
        path: "/data/a.pdf",
        state: "done",
        url: "http://x/a.pdf",
        pdf: { pages: 2, text: "Hello", textPath: "/data/a.pdf.txt" },
      },
      {
        bytes: 10,
        name: "big.zip",
        path: "/data/big.zip",
        state: "downloading",
        url: "http://x/big.zip",
      },
      {
        bytes: 0,
        name: "gone.bin",
        path: "/data/gone.bin",
        state: "failed",
        url: "http://x/gone",
      },
    ]);
    expect(words).toContain("- a.pdf (2.0 KB): saved to /data/a.pdf");
    expect(words).toContain("All of its text is in /data/a.pdf.txt");
    expect(words).toContain("Hello");
    expect(words).toContain("big.zip: still downloading");
    expect(words).toContain("gone.bin (http://x/gone): the download failed");
    const long = pdfWords({
      pages: 1,
      text: "x".repeat(PDF_TEXT_IN_RESULT + 5),
    });
    expect(long.length).toBeLessThan(PDF_TEXT_IN_RESULT + 200);
    expect(pdfWords({ pages: 3, text: " " })).toContain("no text to read");
  });

  test("a file name from a site can't leave the folder", () => {
    expect(safeFileName("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(safeFileName('a<b>:"c".pdf')).toBe("a_b_c_.pdf");
    expect(safeFileName("...")).toBe("download");
    expect(safeFileName(`${"n".repeat(300)}.pdf`)).toHaveLength(120);
  });

  test("Chrome's temporary download names never stay in the folder", () => {
    // Whatever the Chrome build: a file under a download id (with or
    // without .crdownload) that no download in progress owns is Chrome's
    // leftover, and goes once a download finishes.
    const dir = mkdtempSync(join(tmpdir(), "handoff-downloads-"));
    try {
      const downloads = new BrowserDownloads({
        dir,
        personDir: join(dir, "person"),
        log: () => undefined,
      });
      const stray = "12b57a03-0d6f-43c0-940c-2da5698abf17";
      const partial = "ef7f334f-278b-4472-8204-d958f3f20f13.crdownload";
      writeFileSync(join(dir, stray), "a,b\n");
      writeFileSync(join(dir, partial), "a,");
      writeFileSync(join(dir, "notes.txt"), "kept");
      const running = "0f3c2c9e-6a51-4c47-9b1e-2f7c3f0d9a11";
      downloads.begin({ guid: running, url: "http://x/slow.zip" }, true);
      writeFileSync(join(dir, `${running}.crdownload`), "zz");
      const guid = "6a0e1d55-2b7e-4d0a-8f5d-0d1b9c2e7f44";
      downloads.begin(
        { guid, url: "http://x/report.csv", suggestedFilename: "report.csv" },
        true
      );
      writeFileSync(join(dir, guid), "a,b\n1,2\n");
      downloads.progress({ guid, state: "completed", receivedBytes: 8 });
      expect(readdirSync(dir).sort()).toEqual(
        ["notes.txt", "report.csv", `${running}.crdownload`].sort()
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---- A real browser on a local site that misbehaves -------------------------

/** A one-page PDF whose page says `text` (offsets computed, so it is valid). */
const pdfOf = (text: string): Buffer => {
  const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = out.length;
  const rows = offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
};

const HOME = (
  other: string
) => `<!doctype html><html><head><title>Home</title></head><body>
<h1>Robust home</h1>
<a href="/popup" target="_blank">Open popup</a>
<button onclick="window.open('/popup', 'w', 'width=400,height=300')">Open window</button>
<a href="/report.csv">Report</a>
<a href="/doc.pdf">Read the doc</a>
<a href="/attach.pdf">Invoice</a>
<a href="/hang">Stuck link</a>
<a href="${other}/busy">Busy page</a>
</body></html>`;

const root = mkdtempSync(join(tmpdir(), "handoff-robust-"));
const sockets = new Set<Socket>();
const site = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://x").pathname;
  const send = (type: string, body: string | Buffer, extra = {}) => {
    response.writeHead(200, { "content-type": type, ...extra });
    response.end(body);
  };
  if (path === "/hang") {
    // Never answers: a site that is down behind a load balancer.
    return;
  }
  if (path === "/doc.pdf") {
    send("application/pdf", pdfOf("Quarterly revenue 42"));
  } else if (path === "/attach.pdf") {
    send("application/pdf", pdfOf("Invoice total 99"), {
      "content-disposition": 'attachment; filename="invoice.pdf"',
    });
  } else if (path === "/report.csv") {
    send("text/csv", "a,b\n1,2\n", {
      "content-disposition": 'attachment; filename="report.csv"',
    });
  } else if (path === "/popup") {
    send("text/html", "<title>Popup page</title><h1>I am the popup</h1>");
  } else if (path === "/busy") {
    send(
      "text/html",
      '<title>Busy</title><h1>Busy</h1><button onclick="for(;;){}">Freeze</button>'
    );
  } else {
    const { port } = site.address() as { port: number };
    // The busy page is another site (localhost), so it has its own process.
    send("text/html", HOME(`http://localhost:${port}`));
  }
});
site.on("connection", (socket) => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
});

afterAll(() => {
  for (const socket of sockets) {
    socket.destroy();
  }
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

interface ToolResult {
  isError: boolean;
  text: string;
}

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
    call: async (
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
        result?: { content?: { text?: string }[]; isError?: boolean };
      };
      return {
        isError: result?.isError === true,
        text: (result?.content ?? []).map((item) => item.text ?? "").join("\n"),
      };
    },
  };
};

const look = { effect: "look" };
const TAB_INDEX =
  /^- (?<index>\d+): (?<current>\(current\) )?\[(?<title>[^\]]*)\]/gmu;
const tabIndex = (text: string, title: string): number | undefined => {
  for (const match of text.matchAll(TAB_INDEX)) {
    if (match.groups?.title === title) {
      return Number(match.groups.index);
    }
  }
  return undefined;
};
const currentTitle = (text: string): string | undefined =>
  [...text.matchAll(TAB_INDEX)].find((match) => match.groups?.current)?.groups
    ?.title;

describe("the agent's browser on pages that misbehave (real Chrome)", () => {
  test(
    "a page that hangs, popups, downloads and PDFs",
    async () => {
      await new Promise<void>((resolve) => {
        site.listen(0, "127.0.0.1", resolve);
      });
      const { port } = site.address() as { port: number };
      const home = `http://127.0.0.1:${port}/`;
      const dataDir = join(root, "data");
      const personDir = join(root, "person-downloads");
      const secret = "service-secret-for-tests";
      const runtime = await startRuntime({
        port: 0,
        dataDir,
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
          navigationTimeoutMs: 4000,
          callDeadlineMs: 8000,
          personDownloadsDir: personDir,
          ownBrowsers: [
            {
              name: "Google Chrome",
              channel: "chrome",
              dir: join(root, "no-user-chrome"),
            },
          ],
        },
      });
      const downloads = join(dataDir, "presented", "browser", "downloads");
      const client = mcpClient(
        `${runtime.url}${BROWSER_MCP_PATH}`,
        browserToken(secret)
      );
      const refOf = async (name: string): Promise<string | undefined> => {
        const { text } = await client.call("browser_snapshot");
        return [...refNames(text)].find(([, item]) => item === name)?.[0];
      };
      const click = async (name: string) =>
        await client.call("browser_click", {
          element: name,
          target: await refOf(name),
          ...look,
        });
      try {
        await client.initialize();
        expect(
          (await client.call("browser_navigate", { url: home })).text
        ).toContain("Page Title: Home");

        // 1. A page that never answers: a bounded wait, a plain answer, and
        // the tab back on the page before (the load is stopped).
        const started = Date.now();
        const hung = await client.call("browser_navigate", {
          url: `${home}hang`,
        });
        expect(Date.now() - started).toBeLessThan(15_000);
        expect(hung.isError).toBe(true);
        expect(hung.text).toContain("### Page didn't load");
        expect(hung.text).toContain(
          `${home}hang didn't finish loading within 4 s`
        );
        expect(hung.text).not.toContain("TimeoutError");
        const tabs = await client.call("browser_tabs", { action: "list" });
        expect(currentTitle(tabs.text)).toBe("Home");
        expect((await client.call("browser_snapshot")).text).toContain(
          "Robust home"
        );

        // A click whose page never loads went through: not an error, and
        // not to be done again.
        const stuckClick = await click("Stuck link");
        expect(stuckClick.isError).toBe(false);
        expect(stuckClick.text).toContain("The click went through");
        await client.call("browser_navigate", { url: home });

        // 2. A popup (target=_blank) and a window.open: named, with the
        // index to switch to, and they really are there.
        const popup = await click("Open popup");
        expect(popup.text).toContain("### New tab");
        expect(popup.text).toContain("Popup page");
        const popupIndex = tabIndex(popup.text, "Popup page");
        expect(popupIndex).toBeNumber();
        const homeIndex = tabIndex(popup.text, "Home");
        await client.call("browser_tabs", {
          action: "select",
          index: popupIndex,
        });
        expect((await client.call("browser_snapshot")).text).toContain(
          "I am the popup"
        );
        await client.call("browser_tabs", {
          action: "select",
          index: homeIndex,
        });
        const opened = await click("Open window");
        expect(opened.text).toContain("### New tab");
        expect(opened.text).toContain("Popup page");
        // Nothing new: no note.
        expect((await client.call("browser_snapshot")).text).not.toContain(
          "### New tab"
        );

        // 3. Downloads: into Handoff's folder, the path given back.
        const report = await click("Report");
        expect(report.text).toContain("### Downloads");
        expect(report.text).toContain(
          `report.csv (8 bytes): saved to ${join(downloads, "report.csv")}`
        );
        expect(readFileSync(join(downloads, "report.csv"), "utf8")).toBe(
          "a,b\n1,2\n"
        );
        // Opened as an address: a file, not an error.
        const direct = await client.call("browser_navigate", {
          url: `${home}report.csv`,
        });
        expect(direct.isError).toBe(false);
        expect(direct.text).toContain("is a file, not a page");
        expect(direct.text).toContain(join(downloads, "report (2).csv"));
        expect(existsSync(join(downloads, "report (2).csv"))).toBe(true);
        // Chrome's own temporary names don't stay behind.
        expect(
          readdirSync(downloads).filter((name) => !name.includes("."))
        ).toEqual([]);

        // 4. A PDF link: the viewer has no snapshot, so its text is read.
        await client.call("browser_tabs", {
          action: "select",
          index: homeIndex,
        });
        const doc = await click("Read the doc");
        const pdfNote = doc.text.includes("### PDF")
          ? doc.text
          : (await client.call("browser_snapshot")).text;
        expect(pdfNote).toContain("### PDF");
        expect(pdfNote).toContain("Quarterly revenue 42");
        expect(pdfNote).toContain(`Saved to ${join(downloads, "doc.pdf")}`);
        expect(readFileSync(join(downloads, "doc.pdf.txt"), "utf8")).toContain(
          "Quarterly revenue 42"
        );
        // A PDF attachment: downloaded and read.
        await client.call("browser_navigate", { url: home });
        const invoice = await click("Invoice");
        expect(invoice.text).toContain(join(downloads, "invoice.pdf"));
        expect(invoice.text).toContain("Invoice total 99");
        expect(
          readFileSync(join(downloads, "invoice.pdf.txt"), "utf8")
        ).toContain("Invoice total 99");

        // 5. A page that freezes: the click and the next call answer in
        // bounded time, and the agent goes on in a new tab.
        await client.call("browser_navigate", {
          url: `http://localhost:${port}/busy`,
        });
        const frozen = await click("Freeze");
        expect(frozen.isError).toBe(true);
        expect(frozen.text).toContain("### Page not responding");
        const frozenStart = Date.now();
        const after = await client.call("browser_snapshot");
        expect(Date.now() - frozenStart).toBeLessThan(15_000);
        expect(after.isError).toBe(true);
        expect(after.text).toContain("didn't answer within 8 s: it froze");
        expect(after.text).toContain("Handoff closed that tab");
        // The agent goes on in the fresh tab it was given.
        expect(
          (await client.call("browser_navigate", { url: home })).text
        ).toContain("Page Title: Home");
        const left = await client.call("browser_tabs", { action: "list" });
        expect(left.text).not.toContain("Busy");

        // The person's own download in the Handoff window goes to their
        // Downloads folder, never to an agent.
        const admin = await fetch(`${runtime.url}/browser/open`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${secret}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ url: `${home}report.csv` }),
        });
        expect(admin.status).toBe(200);
        const deadline = Date.now() + 10_000;
        while (
          !existsSync(join(personDir, "report.csv")) &&
          Date.now() < deadline
        ) {
          // biome-ignore lint/performance/noAwaitInLoops: polling
          await sleep(100);
        }
        expect(readFileSync(join(personDir, "report.csv"), "utf8")).toBe(
          "a,b\n1,2\n"
        );
        expect((await client.call("browser_snapshot")).text).not.toContain(
          "### Downloads"
        );
      } finally {
        await runtime.stop();
        await new BrowserService({
          dataDir,
          serviceSecret: secret,
        }).closeWindow();
      }
    },
    { timeout: 180_000 }
  );

  test("readPdf reads a PDF's text and page count, and says when it can't", async () => {
    const dir = mkdtempSync(join(root, "pdf-"));
    const read = await readPdf(
      new Uint8Array(pdfOf("Hello PDF")),
      join(dir, "a.txt")
    );
    expect(read).toMatchObject({ pages: 1, textPath: join(dir, "a.txt") });
    expect(read.text).toContain("Hello PDF");
    expect(readFileSync(join(dir, "a.txt"), "utf8")).toContain("Hello PDF");
    const broken = await readPdf(new Uint8Array(Buffer.from("%PDF-1.4 nope")));
    expect(broken.error).toBeString();
  });
});
