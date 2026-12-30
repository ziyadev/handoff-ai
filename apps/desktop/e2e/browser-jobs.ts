/**
 * Desktop e2e: the jobs a newcomer hands an agent that needs the browser
 * (docs/browser.md), end to end. The built host on a fake computer, a
 * scripted orchestrator, and the stand-in `claude` (stub-claude.mjs
 * `BROWSER-DRIVE:<plan>`) making real MCP calls through the runtime's proxy
 * to the bundled Playwright MCP, attached to the Chrome window Handoff
 * opened, against real pages. Each job is handed off from New task, and the
 * thread must show its result in plain words, never stuck:
 *
 * 1. facts (E2E_REAL_SITES=1, needs the internet): a Wikipedia article and
 *    a shop's product page; the facts reach the chat.
 * 2. form: a three-step catering request (each step posts), filled in and
 *    sent; the shop receives every field and the reference reaches the chat.
 * 3. files: a CSV and a PDF downloaded by click, a PDF shown in the
 *    browser; all three read, saved in Handoff's own folder (never the
 *    person's Downloads), with nothing half-written left.
 * 4. popup: a link that opens a new tab and a button that opens a popup;
 *    the agent is told of each, switches and reads it.
 * 5. hang: a page that never loads answers in bounded time, a page whose
 *    script freezes is closed, and the agent goes on.
 * 6. two agents at once, on the same page: each keeps its own tab; one's
 *    allowed change isn't held because of the other's "look" click; a new
 *    turn of one doesn't take the other's tab while it is thinking.
 * 7. Open browser afterwards shows a real page in front, and the agents
 *    left no empty tabs behind.
 *
 * Run: bun apps/desktop/e2e/browser-jobs.ts (after `bun run build:resources`).
 * E2E_CLI=pinned|path as run.ts; E2E_SHOTS: where the screenshots go (2x);
 * E2E_JOBS=form,files,...: only those jobs.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import {
  finishOnboarding,
  handOff,
  handoffWindow,
  STEP_TIMEOUT_MS,
  shootTab,
  WINDOW,
  waitFor,
  windowPages,
  windowPort,
} from "./lib/browser-e2e.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, tableRows, WEB } from "./lib/host.ts";
import type { ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  calledTools,
  conversationText,
  serveChatCompletions,
  stepName,
  stepResponse,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_996;
const RUNTIME = "http://127.0.0.1:14337";
const ROLE = "fixer";
/** Same as stub-claude.mjs BROWSER_DRIVE. */
const DRIVE_MARK = "BROWSER-DRIVE";
const REAL_SITES = process.env.E2E_REAL_SITES === "1";
const ONLY = (process.env.E2E_JOBS ?? "").split(",").filter(Boolean);

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-browser-jobs-"));
const SHOTS = process.env.E2E_SHOTS ?? join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });
const CLI_SOURCE = process.env.E2E_CLI ?? "path";

const step = (text: string) => {
  process.stdout.write(`\n▶ ${text}\n`);
};
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  process.stdout.write(`  ${ok ? "ok" : "✗"}: ${what}\n`);
  if (!ok) {
    failures.push(what);
  }
};

// ---- the shop's site ----------------------------------------------------------
const STYLE = `<style>body{font-family:system-ui;margin:0;background:#f6f1e9;color:#2b2118}
header{background:#2b2118;color:#f6f1e9;padding:18px 36px;font-size:20px;font-weight:600}
main{padding:28px 36px;display:grid;gap:14px;max-width:560px}
input,select,textarea{font:inherit;padding:8px 10px;border:1px solid #c9b8a3;border-radius:6px}
label{display:grid;gap:4px}
button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #2b2118;background:#fff;cursor:pointer;justify-self:start}
</style>`;

const escapeHtml = (text: string) =>
  text.replace(/[<>&"]/gu, (sign) => `&#${sign.charCodeAt(0)};`);

const pageOf = (title: string, body: string) =>
  `<!doctype html><html><head><title>${escapeHtml(title)}</title>${STYLE}</head><body><header>Fern Coffee</header><main>${body}</main></body></html>`;

/** A one-page PDF whose text is `lines` (Helvetica, no compression). */
const pdfOf = (lines: readonly string[]): Buffer => {
  const text = lines
    .map((line) => `(${line.replace(/[()\\]/gu, (sign) => `\\${sign}`)}) Tj T*`)
    .join(" ");
  const content = `BT /F1 16 Tf 72 720 Td 22 TL ${text} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
};

const SALES_CSV =
  "day,item,amount\nMon,oat latte,120\nTue,flat white,95\nWed,croissant,64\n";
const SALES_TOTAL = 279;
const INVOICE_PDF = pdfOf([
  "Invoice 2026-118",
  "Bean Bros Roasters",
  "Total due: $412.50",
]);
const PRICE_PDF = pdfOf([
  "Fern Coffee price list",
  "Oat latte $4.50",
  "Flat white $4.00",
]);

/** What the shop received: each form step, and the notes saved. */
const received: { path: string; fields: Record<string, string> }[] = [];

const readBody = async (request: IncomingMessage): Promise<string> => {
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
  }
  return body;
};

const FORM_ONE = pageOf(
  "Catering request · Step 1 of 3",
  `<h1>Catering request</h1><p>Step 1 of 3: who you are</p>
<form method="post" action="/form/1">
<label>Full name<input name="name" required></label>
<label>Email<input name="email" type="email" required></label>
<button>Next</button></form>`
);
const FORM_TWO = pageOf(
  "Catering request · Step 2 of 3",
  `<h1>Catering request</h1><p>Step 2 of 3: the event</p>
<form method="post" action="/form/2">
<label>Guests<select name="guests"><option>Up to 20</option><option>20 to 50</option><option>Over 50</option></select></label>
<fieldset><legend>How it gets to you</legend>
<label><input type="radio" name="how" value="pickup" checked> Pick-up</label>
<label><input type="radio" name="how" value="delivery"> Delivery</label></fieldset>
<label><input type="checkbox" name="vegan" value="yes"> Vegan options</label>
<button>Next</button></form>`
);

/** The form's answers so far (one person, one request). */
const formAnswers: Record<string, string> = {};

const formRoute = async (
  request: IncomingMessage,
  url: URL,
  response: ServerResponse
): Promise<boolean> => {
  if (!url.pathname.startsWith("/form/")) {
    return false;
  }
  const send = (status: number, body: string, headers = {}) => {
    response.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      ...headers,
    });
    response.end(body);
  };
  if (request.method === "POST") {
    const fields = Object.fromEntries(
      new URLSearchParams(await readBody(request))
    );
    received.push({ path: url.pathname, fields });
    Object.assign(formAnswers, fields);
    const next: Record<string, string> = {
      "/form/1": "/form/2",
      "/form/2": "/form/3",
      "/form/3": "/form/done",
    };
    send(303, "", { location: next[url.pathname] ?? "/form/1" });
    return true;
  }
  if (url.pathname === "/form/2") {
    send(200, FORM_TWO);
  } else if (url.pathname === "/form/3") {
    const rows = Object.entries(formAnswers)
      .map(
        ([key, value]) => `<li>${escapeHtml(key)}: ${escapeHtml(value)}</li>`
      )
      .join("");
    send(
      200,
      pageOf(
        "Catering request · Step 3 of 3",
        `<h1>Catering request</h1><p>Step 3 of 3: check and send</p><ul>${rows}</ul>
<form method="post" action="/form/3"><button>Send request</button></form>`
      )
    );
  } else if (url.pathname === "/form/done") {
    send(
      200,
      pageOf(
        "Request received",
        `<h1>Thank you, ${escapeHtml(formAnswers.name || "")}</h1><p>Your reference: REQ-4821</p>`
      )
    );
  } else {
    send(200, FORM_ONE);
  }
  return true;
};

const FILES_PAGE = pageOf(
  "Fern Coffee · Files",
  `<h1>Files</h1>
<a href="/files/sales.csv">Download sales.csv</a>
<a href="/files/invoice.pdf">Download invoice</a>
<a href="/files/prices.pdf">Open the price list</a>`
);

const filesRoute = (url: URL, response: ServerResponse): boolean => {
  const files: Record<string, { body: Buffer | string; headers: object }> = {
    "/files/sales.csv": {
      body: SALES_CSV,
      headers: {
        "content-type": "text/csv",
        "content-disposition": 'attachment; filename="sales.csv"',
      },
    },
    "/files/invoice.pdf": {
      body: INVOICE_PDF,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": 'attachment; filename="invoice-2026-118.pdf"',
      },
    },
    "/files/prices.pdf": {
      body: PRICE_PDF,
      headers: { "content-type": "application/pdf" },
    },
  };
  const file = files[url.pathname];
  if (url.pathname === "/files") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(FILES_PAGE);
    return true;
  }
  if (!file) {
    return false;
  }
  response.writeHead(200, file.headers);
  response.end(file.body);
  return true;
};

const LINKS_PAGE = pageOf(
  "Fern Coffee · Links",
  `<h1>Links</h1>
<a href="/menu-tab" target="_blank">Open the menu in a new tab</a>
<button onclick="window.open('/delivery', 'delivery', 'width=420,height=320')">Show delivery times</button>`
);

const NOTES_PAGE = pageOf(
  "Fern notes",
  `<h1>Notes</h1>
<label>Your note<input id="note"></label>
<button id="keep">Keep draft</button><p id="draft"></p>
<button id="save">Save note</button><p id="saved"></p>
<a href="/slow">Slow report</a>
<script>
document.getElementById("keep").onclick = () => {
  document.getElementById("draft").textContent = "Draft: " + document.getElementById("note").value;
};
document.getElementById("save").onclick = async () => {
  const note = document.getElementById("note").value;
  try {
    const sent = await fetch("/notes/save", { method: "POST", body: note });
    document.getElementById("saved").textContent = sent.ok ? "Saved: " + note : "Not saved";
  } catch { document.getElementById("saved").textContent = "Not saved"; }
};
</script>`
);

const simplePages: Record<string, string> = {
  "/links": LINKS_PAGE,
  "/menu-tab": pageOf(
    "Menu",
    "<h1>Menu</h1><p>Seasonal menu: pumpkin spice latte $5.20</p>"
  ),
  "/delivery": pageOf("Delivery times", "<p>Delivery: weekdays 8 to 11 am</p>"),
  "/menu": pageOf("Our menu", "<h1>Our menu</h1><p>Latte · Flat white</p>"),
  "/frozen": pageOf(
    "Freezer",
    `<h1>Freezer</h1><button onclick="for(;;){}">Freeze the page</button>`
  ),
  "/notes": NOTES_PAGE,
};

/** Requests to /hang never get an answer (closed when the test ends). */
const hanging = new Set<ServerResponse>();

const serveSite = async () => {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://shop");
    if (await formRoute(request, url, response)) {
      return;
    }
    if (filesRoute(url, response)) {
      return;
    }
    if (url.pathname === "/hang") {
      hanging.add(response);
      return;
    }
    if (url.pathname === "/slow") {
      await new Promise((done) => setTimeout(done, 6000));
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(pageOf("Slow report", "<p>Slow report: 3 rows</p>"));
      return;
    }
    if (request.method === "POST" && url.pathname === "/notes/save") {
      received.push({
        path: url.pathname,
        fields: { note: await readBody(request) },
      });
      response.writeHead(201);
      response.end("ok");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(simplePages[url.pathname] ?? simplePages["/menu"]);
  });
  await new Promise<void>((done) => {
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
};

// ---- the orchestrator ------------------------------------------------------
const DRIVE = /BROWSER-DRIVE:[a-z]+:[^\s"'\\]+/u;
/** The worker's report in the orchestrator's new events. */
const WORKER_REPORT =
  /@fixer finished \(done\): (?<text>.+?)(?: · findings:|\n|$)/u;
const DONE_PREFIX = "Done: ";

/** Delegates the person's ask (its BROWSER-DRIVE), waits, relays the result. */
const nextCall = (request: ChatRequest): Step => {
  const asked = conversationText(request.messages);
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: ROLE,
      summary: "Do it in the browser",
      task: `Use the browser for this. ${DRIVE.exec(asked)?.[0] ?? ""}`,
    });
  }
  if (turn.includes("delegate")) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${ROLE}`,
      reason: `@${ROLE} to report`,
    });
  }
  if (!all.includes("post_message")) {
    const result = WORKER_REPORT.exec(asked)?.groups?.text ?? "no result";
    return toolCall("post_message", { text: `${DONE_PREFIX}${result}` });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

const calls: string[] = [];
const llm = serveChatCompletions(FAKE_LLM_PORT, (request, signal) => {
  const next = nextCall(request);
  calls.push(stepName(next));
  return stepResponse(request, next, signal);
});

// ---- host --------------------------------------------------------------------
const { bin, dataDir, hostEnvironment } = makeFakeComputer(OUT, CLI_SOURCE);
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

const stubLog = (): string => {
  try {
    return readFileSync(join(bin, "stub-claude.log"), "utf8");
  } catch {
    return "";
  }
};

/** The value the stub noted for `key` (`browser <key>: <value>`), last one. */
const noted = (key: string): string | undefined => {
  const prefix = ` browser ${key}: `;
  const line = stubLog()
    .split("\n")
    .filter((item) => item.includes(prefix))
    .at(-1);
  return line?.slice(line.indexOf(prefix) + prefix.length);
};

/** The thread's "Done: …" line, once the orchestrator relays it. */
const resultOf = async (page: Page): Promise<string> => {
  const line = page.getByText(DONE_PREFIX, { exact: false }).first();
  await line.waitFor({ timeout: STEP_TIMEOUT_MS });
  // The line can still be filling in: read it once it holds still.
  let said = "";
  await waitFor("the result line to finish", async () => {
    const now = ((await line.textContent()) ?? "").trim();
    const done = now === said && now.length > DONE_PREFIX.length;
    said = now;
    return done;
  });
  return said;
};

const shoot = async (page: Page, name: string) => {
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

/** Hands off a browser job; resolves with the result the thread shows. */
const job = async (
  page: Page,
  name: string,
  ask: string,
  plan: string,
  url: string
): Promise<string> => {
  await handOff(page, `${ask} ${DRIVE_MARK}:${plan}:${url}`);
  const said = await resultOf(page);
  process.stdout.write(`  thread: ${said}\n`);
  await page.getByText(DONE_PREFIX).first().scrollIntoViewIfNeeded();
  await shoot(page, `thread-${name}`);
  return said;
};

// ---- the jobs ------------------------------------------------------------------
const facts = async (page: Page) => {
  const said = await job(
    page,
    "facts",
    "What's espresso, and what does A Light in the Attic cost on Books to Scrape?",
    "facts",
    "-"
  );
  check(
    said.includes("A Light in the Attic costs £51.77"),
    "the product page's price reached the chat"
  );
  check(said.includes("In stock"), "its stock reached the chat");
  check(
    WIKI_FACT.test(said) && !said.includes("not found"),
    "a fact from the Wikipedia article reached the chat"
  );
};

const form = async (page: Page, site: string) => {
  const said = await job(
    page,
    "form",
    "Fill in the catering request for Friday: 20 to 50 guests, delivered, vegan options.",
    "form",
    `${site}/form/1`
  );
  check(noted("form filled") === "true", "the agent filled in step 1");
  check(
    said.includes("reference REQ-4821"),
    "the reference number reached the chat"
  );
  const last = received.filter((item) => item.path.startsWith("/form/"));
  check(
    last.map((item) => item.path).join(",") === "/form/1,/form/2,/form/3",
    `the shop received all three steps (${last.map((item) => item.path).join(",")})`
  );
  check(
    formAnswers.name === "Dana Fern" &&
      formAnswers.email === "dana@fern.coffee" &&
      formAnswers.guests === "20 to 50" &&
      formAnswers.how === "delivery" &&
      formAnswers.vegan === "yes",
    `every field arrived (${JSON.stringify(formAnswers)})`
  );
};

const files = async (page: Page, site: string, home: string) => {
  const said = await job(
    page,
    "files",
    "Download this week's sales and the roaster's invoice, and check the price list.",
    "files",
    `${site}/files`
  );
  check(
    said.includes(`Sales total ${SALES_TOTAL}`),
    "the CSV was downloaded and read"
  );
  check(said.includes("Total due: $412.50"), "the PDF invoice was read");
  check(said.includes("Oat latte $4.50"), "the PDF shown in the tab was read");
  const saved = join(dataDir, "presented", "browser", "downloads");
  const names = existsSync(saved) ? readdirSync(saved) : [];
  check(
    names.includes("sales.csv") && names.includes("invoice-2026-118.pdf"),
    `saved under their own names in Handoff's folder (${names.join(", ")})`
  );
  check(
    !names.some((name) => name.endsWith(".crdownload")),
    "no half-written downloads left"
  );
  const personal = join(home, "Downloads");
  check(
    !(existsSync(personal) && readdirSync(personal).length > 0),
    "nothing landed in the person's Downloads folder"
  );
};

const popup = async (page: Page, site: string) => {
  const said = await job(
    page,
    "popup",
    "What's on the seasonal menu and when do you deliver?",
    "popup",
    `${site}/links`
  );
  check(noted("popup new tab told") !== "no", "the agent was told of the tab");
  check(noted("popup window told") !== "no", "the agent was told of the popup");
  check(
    said.includes("Seasonal menu: pumpkin spice latte $5.20"),
    "the new tab was read"
  );
  check(said.includes("Delivery: weekdays 8 to 11 am"), "the popup was read");
};

const LEADING_SECONDS = /^(?<s>\d+) s/u;
const WIKI_FACT = /Espresso \(Wikipedia\): \S/u;

const hang = async (page: Page, site: string) => {
  const said = await job(
    page,
    "hang",
    "Check the menu (the old page is slow).",
    "hang",
    `${site}/menu`
  );
  const navSeconds = Number(
    LEADING_SECONDS.exec(noted("hang answered") ?? "")?.groups?.s ?? 999
  );
  check(
    navSeconds < 60 && (noted("hang answered") ?? "").endsWith("true"),
    `a page that never loads answered in plain words (${navSeconds} s)`
  );
  const frozen = noted("hang frozen answered") ?? "";
  const frozenSeconds = Number(LEADING_SECONDS.exec(frozen)?.groups?.s ?? 999);
  check(
    frozenSeconds <= 90,
    `a frozen page answered in bounded time (${frozenSeconds} s)`
  );
  check(noted("hang recovered") === "true", "the agent went on afterwards");
  check(said.includes("went on and read the menu"), "the thread says so");
};

const twins = async (page: Page, site: string) => {
  // Ben starts first, so ana's tab is the newest one in the window (where
  // a new session starts).
  const second = await page.context().newPage();
  await handOff(
    second,
    `Write ben's note. ${DRIVE_MARK}:twin:${site}/notes?who=ben`
  );
  await waitFor("ben on the page", () => existsSync(join(bin, "twin-ben-on")));
  await handOff(
    page,
    `Write ana's note. ${DRIVE_MARK}:twin:${site}/notes?who=ana`
  );
  const ana = page.url();
  await waitFor(
    "both agents typed",
    () =>
      existsSync(join(bin, "twin-ana-typed")) &&
      existsSync(join(bin, "twin-ben-typed"))
  );
  const window = await handoffWindow(dataDir);
  try {
    const notes = windowPages(window).filter((tab) =>
      tab.url().endsWith("/notes")
    );
    check(
      notes.length === 2,
      `each agent has its own tab on the same page (${notes.length})`
    );
    const [front] = notes;
    if (front) {
      await front.bringToFront();
      await shootTab(front, join(SHOTS, "two-agents-tab.png"));
    }
  } finally {
    await window.close();
  }
  writeFileSync(join(bin, "twin-looked"), "go");
  await waitFor(
    "both agents read their tab",
    () =>
      noted("twin ana own tab") !== undefined &&
      noted("twin ben own tab") !== undefined
  );
  check(noted("twin ana own tab") === "true", "ana's tab shows ana's draft");
  check(noted("twin ben own tab") === "true", "ben's tab shows ben's draft");
  await resultOf(second);
  await shoot(second, "thread-two-agents-ben");
  await page.goto(ana);
  await resultOf(page);
  await shoot(page, "thread-two-agents-ana");
  await second.close();
  check(
    noted("twin ben save held") === "false" &&
      noted("twin ben saved") === "true",
    "ben's allowed save went through while ana's look click ran"
  );
  check(
    received.some(
      (item) =>
        item.path === "/notes/save" && item.fields.note === "note by ben"
    ),
    "the shop received ben's note"
  );
  check(
    noted("twin ana slow held") === "false",
    "ana's answer didn't report ben's request as hers"
  );
  check(
    noted("twin ana kept her tab") === "true",
    "ben's next turn didn't take ana's tab while she was thinking"
  );
};

/** The window's tabs, the one in front first (Chrome lists them so). */
const tabsInFront = async (): Promise<string[]> => {
  const listed = (await fetch(
    `http://127.0.0.1:${windowPort(dataDir)}/json/list`
  ).then((response) => response.json())) as { type: string; url: string }[];
  return listed.filter((item) => item.type === "page").map((item) => item.url);
};

const openBrowserAfter = async (page: Page) => {
  await page.goto(`${WEB}/settings/connections#browser`);
  const row = page.locator("#browser");
  await row.getByRole("button", { name: "Open browser" }).click();
  await row
    .getByText("Ready: agents can use this browser", { exact: false })
    .waitFor({ timeout: 90_000 });
  const tabs = await tabsInFront();
  const [front] = tabs;
  check(
    front !== undefined && front !== "about:blank",
    `Open browser shows a real page in front (${front})`
  );
  check(
    !tabs.includes("about:blank"),
    `no empty tabs left behind (${tabs.join(", ")})`
  );
  const window = await handoffWindow(dataDir);
  try {
    const shown = windowPages(window).find((tab) => tab.url() === front);
    if (shown) {
      await shootTab(shown, join(SHOTS, "open-browser-after.png"));
    }
  } finally {
    await window.close();
  }
};

// ---- run ---------------------------------------------------------------------------
const wanted = (name: string) => ONLY.length === 0 || ONLY.includes(name);

let exitCode = 1;
const browser = await chromium.launch();
let served: Awaited<ReturnType<typeof serveSite>> | undefined;
try {
  const openUrl = await host.ready;
  await setDeploymentEnv(adminKeyOf(dataDir), { LLM_GATEWAY_URL: llm.url });
  const context = await browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await finishOnboarding(page);
  served = await serveSite();
  const site = served.url;
  const home = join(OUT, "home");

  if (REAL_SITES && wanted("facts")) {
    step("facts from real sites: Wikipedia and a shop's product page");
    await facts(page);
  }
  if (wanted("form")) {
    step("a three-step form, filled in and sent");
    await form(page, site);
  }
  if (wanted("files")) {
    step("a CSV and a PDF downloaded, a PDF in the tab, all read");
    await files(page, site, home);
  }
  if (wanted("popup")) {
    step("a new tab and a popup");
    await popup(page, site);
  }
  if (wanted("hang")) {
    step("a page that never loads, a page that freezes, then on");
    await hang(page, site);
  }
  if (wanted("twin")) {
    step("two agents at once, on the same page");
    await twins(page, site);
  }
  if (wanted("open")) {
    step("Open browser afterwards");
    await openBrowserAfter(page);
  }
  const activities = await tableRows(
    adminKeyOf(dataDir),
    "threadActivities",
    500
  );
  process.stdout.write(
    `  browser lines: ${activities
      .map((row) => String(row.text ?? ""))
      .filter((text) => text.startsWith("used the browser"))
      .join(" | ")}\n`
  );
  exitCode = failures.length === 0 ? 0 : 1;
  step(
    exitCode === 0
      ? `PASS (screenshots in ${SHOTS})`
      : `FAIL: ${failures.join("; ")}`
  );
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = browser.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: join(OUT, "failure.png") }).catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  writeFileSync(join(OUT, "stub-claude.log"), stubLog());
  writeFileSync(join(OUT, "model-calls.log"), calls.join("\n"));
  for (const response of hanging) {
    response.destroy();
  }
  served?.server.close();
  await fetch(`${RUNTIME}/health`).catch(() => undefined);
  await browser.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
