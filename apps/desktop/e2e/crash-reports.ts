/**
 * Desktop e2e for the opt-in crash reports (host/src/crash-reports.ts): the
 * built host on a fake computer, sending to a stand-in Sentry on 127.0.0.1
 * (`HANDOFF_CRASH_REPORTS_DSN`, as a release build has built in).
 *
 * 1. Off (a fresh install): a web UI error (thrown in the window, and posted
 *    to the route by hand), a host exception (`POST /desktop/e2e/crash`,
 *    `HANDOFF_E2E_CRASH=1`) and a real Rust panic through the shell's panic
 *    hook (`cargo test … e2e_panic_writes_a_report_when_enabled`, which
 *    writes no file while off) reach the fake endpoint zero times.
 * 2. On, from Settings > About & updates ("Send crash reports", with "What
 *    we send" open; a 2x screenshot): the same three errors arrive as three
 *    envelopes with the per-install id, the app's own frames and nothing
 *    from the error messages (a path, an email, a token).
 * 3. Off again: nothing more arrives.
 *
 * Run: bun apps/desktop/e2e/crash-reports.ts (after `bun run build:resources`;
 * the Rust step needs cargo, or E2E_SKIP_RUST=1). E2E_SHOTS: where the
 * screenshot goes.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { RUNTIME_URL } from "../host/src/config.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { startHost, WEB } from "./lib/host.ts";

const STEP_TIMEOUT_MS = 180_000;
const UI_TIMEOUT_MS = 30_000;
/** The host picks up the shell's panic files every 10 s. */
const PENDING_WAIT_MS = 13_000;
const ARRIVE_TIMEOUT_MS = 30_000;
const POLL_MS = 250;
const WINDOW = { width: 1280, height: 860 };
const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-crash-"));
const SHOTS = process.env.E2E_SHOTS ?? join(OUT, "shots");
const TAURI = resolve(import.meta.dir, "..", "src-tauri");
const SKIP_RUST = process.env.E2E_SKIP_RUST === "1";
const INSTALL_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** In the errors' messages; none may reach the endpoint. */
const PRIVATE = [
  "dana",
  "example.com",
  "sk-e2e",
  "/home",
  "notes.txt",
  "private",
  "secret",
];

const step = (text: string) => {
  process.stdout.write(`\n▶ ${text}\n`);
};

// ---- the stand-in Sentry -----------------------------------------------------
const received: { body: string; url: string }[] = [];
const sentry = createServer((request, response) => {
  let body = "";
  request.setEncoding("utf8");
  request.on("data", (chunk: string) => {
    body += chunk;
  });
  request.on("end", () => {
    received.push({ url: request.url ?? "", body });
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });
});
await new Promise<void>((done) => sentry.listen(0, "127.0.0.1", done));
const { port } = sentry.address() as AddressInfo;
const DSN = `http://e2ecrashkey@127.0.0.1:${port}/7`;

// ---- the host ----------------------------------------------------------------
const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const hostLog: string[] = [];
const host = startHost(
  dataDir,
  {
    ...hostEnvironment(),
    HANDOFF_CRASH_REPORTS_DSN: DSN,
    HANDOFF_E2E_CRASH: "1",
    HANDOFF_APP_VERSION: "0.1.99",
  },
  hostLog
);

const finishOnboarding = async (page: Page) => {
  await page.waitForURL(
    (url) => url.pathname === "/onboarding" || url.pathname === "/dashboard",
    { timeout: STEP_TIMEOUT_MS }
  );
  if (new URL(page.url()).pathname !== "/onboarding") {
    return;
  }
  await page
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.keyboard.press("Enter");
  const name = page.getByLabel("Your name");
  await name.fill("Crash");
  await page.getByLabel("Email").fill("crash@example.org");
  await name.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  await page
    .getByRole("button", { name: "Use Claude" })
    .click({ timeout: 60_000 });
  await page
    .getByRole("button", { name: "Open Handoff" })
    .click({ timeout: UI_TIMEOUT_MS });
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
};

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A web UI error: thrown in the window, and posted to the route by hand. */
const webError = async (page: Page) => {
  await page.evaluate(() => {
    setTimeout(() => {
      throw new TypeError(
        "e2e web crash in /home/dana/private/notes.txt for dana@example.com?token=sk-e2e-web"
      );
    }, 0);
  });
  // The route itself (as if the window posted while off): the host drops it.
  const status = await page.evaluate(async () => {
    const response = await fetch("/api/desktop/crash-reports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "error",
        errorType: "RangeError",
        stack:
          "RangeError: dana@example.com\n    at boom (http://127.0.0.1:14000/assets/e2e-crash.js:3:7)\n    at /home/dana/private/x.js:1:1",
      }),
    });
    return response.status;
  });
  if (status !== 202) {
    throw new Error(`the crash report route answered ${status}`);
  }
};

const hostError = async () => {
  const response = await fetch(`${RUNTIME_URL}/desktop/e2e/crash`, {
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(`the e2e crash route answered ${response.status}`);
  }
};

const pendingDir = join(dataDir, "crash-reports", "pending");
const pendingFiles = (): string[] =>
  existsSync(pendingDir) ? readdirSync(pendingDir) : [];

/** A real panic through the shell's hook, on this data dir. */
const rustPanic = (): void => {
  if (SKIP_RUST) {
    process.stdout.write("  (E2E_SKIP_RUST=1: no Rust panic)\n");
    return;
  }
  const result = spawnSync(
    "cargo",
    [
      "test",
      "--offline",
      "--lib",
      "crash::tests::e2e_panic_writes_a_report_when_enabled",
      "--",
      "--ignored",
      "--exact",
    ],
    {
      cwd: TAURI,
      encoding: "utf8",
      env: { ...process.env, HANDOFF_CRASH_E2E_DIR: dataDir },
      timeout: 20 * 60_000,
    }
  );
  if (result.status !== 0) {
    throw new Error(
      `the Rust panic test failed (${result.status}):\n${(result.stdout + result.stderr).slice(-4000)}`
    );
  }
};

const settingsFile = () =>
  JSON.parse(readFileSync(join(dataDir, "crash-reports.json"), "utf8")) as {
    enabled: boolean;
    installId?: string;
  };

const toggle = async (page: Page, on: boolean) => {
  const control = page.getByRole("switch", { name: "Send crash reports" });
  await control.waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await control.getAttribute("aria-checked")) !== String(on)) {
    await control.click();
  }
  await page
    .getByRole("switch", { name: "Send crash reports", checked: on })
    .waitFor({ timeout: UI_TIMEOUT_MS });
};

/** Every event item of the envelopes received so far. */
const events = (): Record<string, unknown>[] =>
  received.map(({ body }) => {
    const [, , item] = body.split("\n");
    return JSON.parse(item ?? "{}") as Record<string, unknown>;
  });

const sourceOf = (event: Record<string, unknown>): string =>
  (event.tags as Record<string, string> | undefined)?.source ?? "";

const waitForSources = async (sources: string[]) => {
  const deadline = Date.now() + ARRIVE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const seen = new Set(events().map(sourceOf));
    if (sources.every((source) => seen.has(source))) {
      return;
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling
    await sleep(POLL_MS);
  }
  throw new Error(
    `expected reports from ${sources.join(", ")}; got ${JSON.stringify(events().map(sourceOf))}`
  );
};

const expectScrubbed = (installId: string) => {
  for (const { url, body } of received) {
    if (!url.startsWith("/api/7/envelope/")) {
      throw new Error(`unexpected request ${url}`);
    }
    for (const word of [...PRIVATE, OUT]) {
      if (body.includes(word)) {
        throw new Error(`a report contains "${word}":\n${body}`);
      }
    }
  }
  for (const event of events()) {
    const user = event.user as { id?: string } | undefined;
    if (user?.id !== installId || Object.keys(user).length !== 1) {
      throw new Error(`a report's user is ${JSON.stringify(user)}`);
    }
    if ("message" in event || "request" in event || "breadcrumbs" in event) {
      throw new Error(
        `a report has more than the allowlist: ${JSON.stringify(event)}`
      );
    }
  }
  const text = (source: string) =>
    JSON.stringify(events().filter((event) => sourceOf(event) === source));
  if (!text("host").includes('"filename":"host.js"')) {
    throw new Error(`the host report has no host.js frame: ${text("host")}`);
  }
  if (!text("web").includes('"filename":"assets/e2e-crash.js"')) {
    throw new Error(`the web report has no app frame: ${text("web")}`);
  }
  if (!(SKIP_RUST || text("rust").includes('"filename":"src/crash.rs"'))) {
    throw new Error(
      `the Rust report has no src/crash.rs frame: ${text("rust")}`
    );
  }
};

// ---- run -----------------------------------------------------------------------
let exitCode = 1;
const browser = await chromium.launch();
try {
  const openUrl = await host.ready;
  const context = await browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await finishOnboarding(page);

  step("off by default: web, host and Rust errors send nothing");
  await webError(page);
  await hostError();
  rustPanic();
  if (pendingFiles().length > 0) {
    throw new Error(
      `a panic file was written while off: ${pendingFiles().join(", ")}`
    );
  }
  await sleep(PENDING_WAIT_MS);
  if (received.length > 0) {
    throw new Error(
      `${received.length} requests reached the endpoint while off`
    );
  }
  process.stdout.write("  0 requests\n");

  step("turn crash reports on in Settings > About & updates");
  await page.goto(`${WEB}/settings/updates`);
  await toggle(page, true);
  await page.getByRole("button", { name: "What we send" }).click();
  await page.getByText("An example report").waitFor({ timeout: UI_TIMEOUT_MS });
  mkdirSync(SHOTS, { recursive: true });
  const section = page.locator("section", {
    has: page.getByRole("heading", { name: "Crash reports" }),
  });
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(SHOTS, "crash-reports-settings.png") });
  await section.screenshot({ path: join(SHOTS, "crash-reports-section.png") });
  const { enabled, installId } = settingsFile();
  if (!(enabled && installId && INSTALL_ID.test(installId))) {
    throw new Error(`the setting is ${JSON.stringify(settingsFile())}`);
  }

  step("on: web, host and Rust errors arrive scrubbed");
  await webError(page);
  await hostError();
  rustPanic();
  await waitForSources(SKIP_RUST ? ["web", "host"] : ["web", "host", "rust"]);
  expectScrubbed(installId);
  process.stdout.write(
    `  ${received.length} reports: ${events().map(sourceOf).join(", ")}\n`
  );
  writeFileSync(join(OUT, "received.json"), JSON.stringify(events(), null, 2));

  step("off again: nothing more is sent");
  await toggle(page, false);
  const before = received.length;
  await webError(page);
  await hostError();
  rustPanic();
  await sleep(PENDING_WAIT_MS);
  if (received.length !== before) {
    throw new Error(
      `${received.length - before} requests after turning it off`
    );
  }
  if (settingsFile().installId) {
    throw new Error("the install id was kept after turning reports off");
  }
  exitCode = 0;
  step(`PASS (screenshots in ${SHOTS})`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
  const [open] = browser.contexts().flatMap((context) => context.pages());
  await open?.screenshot({ path: join(OUT, "failure.png") }).catch(() => 0);
} finally {
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  await browser.close();
  host.process.kill("SIGTERM");
  await host.exited;
  sentry.close();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
