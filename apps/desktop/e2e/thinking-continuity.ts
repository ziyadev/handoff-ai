/**
 * Desktop e2e: from the moment a message is sent until the reply lands, the
 * chat always shows that Handoff is on it, without a gap and without
 * starting over (a person's report: "when you start a new chat and send a
 * message, it animates the logo, then it disappears and 'thinking' appears
 * again", and "if you open the settings, it disappears too, until you close
 * the settings").
 *
 * The built host on a fake computer and a scripted model that takes its
 * time before it answers. A probe in the page reads the chat every 50 ms
 * (DOM, not screenshots): is a "thinking" indicator there and visible (the
 * thinking row, or the answerer's live row), which element is it, how
 * opaque. Scenarios:
 * - fresh: a new chat's first message.
 * - reduced: the same with reduced motion.
 * - settings: a new chat's first message, then Settings (Ctrl+,) opened
 *   and closed while Handoff works.
 *
 * It fails when, between the first time the indicator shows and the reply:
 * - a frame has no visible indicator (a gap) before the reply begins (its
 *   words streaming in), or
 * - the indicator fades in again once it was fully shown (a second intro),
 * - Settings opening or closing replaces the indicator's element (the chat
 *   behind Settings was mounted again and its indicator replays).
 *
 * On a build without the fix: the fresh chat drops the thinking row for
 * about half a second when Handoff's turn starts, then fades its live row
 * in; Settings mounts a second chat behind its window.
 *
 * Run: bun apps/desktop/e2e/thinking-continuity.ts (after `bun run
 * build:resources`). E2E_SHOTS: where the 2x screenshots and frame strips
 * go. E2E_SCENARIOS=fresh,settings to pick.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { BrowserContext, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import {
  finishOnboarding,
  STEP_TIMEOUT_MS,
  WINDOW,
} from "./lib/browser-e2e.ts";
import { makeFakeComputer } from "./lib/fake-computer.ts";
import { adminKeyOf, startHost, streamFunctionLogs, WEB } from "./lib/host.ts";
import {
  conversationText,
  serveChatCompletions,
  stepResponse,
  textJson,
} from "./lib/openai-fake.ts";

const FAKE_LLM_PORT = 14_996;
const TITLE_PROMPT_START = "You name chat conversations.";
const PROBE_MS = 50;
const REPLY = "Continuity reply";
/** How long the model thinks before it answers, per scenario mark. */
const THINK_MS: Record<string, number> = {
  "CONT-FRESH": 6000,
  "CONT-REDUCED": 6000,
  "CONT-SETTINGS": 16_000,
};
/** Settings stays open this long. */
const SETTINGS_OPEN_MS = 3000;
/** An opacity this low, after the indicator was fully shown, is a new intro. */
const FADED = 0.9;
const SHOWN = 0.99;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-continuity-"));
const SHOTS = process.env.E2E_SHOTS ?? join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });
const SCENARIOS = (process.env.E2E_SCENARIOS ?? "fresh,reduced,settings")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);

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

const llm = serveChatCompletions(FAKE_LLM_PORT, async (request, signal) => {
  const system = String(request.messages[0]?.content ?? "");
  if (system.startsWith(TITLE_PROMPT_START)) {
    return textJson(request, JSON.stringify("Continuity"));
  }
  const asked = conversationText(request.messages);
  const mark = Object.keys(THINK_MS).find((key) => asked.includes(key));
  if (!mark) {
    return stepResponse(request, { text: "Nothing to do." }, signal);
  }
  await sleep(THINK_MS[mark] ?? 0, undefined, { signal }).catch(
    () => undefined
  );
  return stepResponse(request, { text: `${REPLY} (${mark}).` }, signal);
});

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

/** One look at the chat. */
interface Frame {
  /** The indicator's element, numbered as first seen (a new number: it was mounted again). */
  node: number;
  /** Its opacity, ancestors included. */
  opacity: number;
  replied: boolean;
  settings: boolean;
  /** Since the probe started, in ms. */
  t: number;
  /** "row": the thinking row; "live": the answerer's live row; "": none. */
  what: string;
}

declare global {
  interface Window {
    __continuity?: { frames: Frame[]; stop: () => void };
    __continuityShot?: (name: string) => Promise<void>;
  }
}

/**
 * Starts the probe in the page: every PROBE_MS it records whether a thinking
 * indicator is there and visible. Screenshots the first gap and the first
 * change of element (exposed binding), so the strip has pictures.
 */
const startProbe = async (tab: Page, reply: string) => {
  await tab.evaluate(
    ({ every, replyText }) => {
      const ids = new WeakMap<Element, number>();
      let next = 1;
      const frames: Frame[] = [];
      const started = performance.now();
      let lastNode = 0;
      let seen = false;
      let shotGap = false;
      let shotSwap = false;
      const opacityOf = (element: Element): number => {
        let value = 1;
        for (
          let node: Element | null = element;
          node;
          node = node.parentElement
        ) {
          value *= Number.parseFloat(getComputedStyle(node).opacity || "1");
        }
        return value;
      };
      const visible = (element: Element): boolean => {
        const box = element.getBoundingClientRect();
        if (box.height < 4 || box.width < 4) {
          return false;
        }
        for (
          let node: Element | null = element;
          node;
          node = node.parentElement
        ) {
          const style = getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden") {
            return false;
          }
        }
        return opacityOf(element) > 0.05;
      };
      const find = (): { element: Element; what: string } | undefined => {
        const live = [
          ...document.querySelectorAll('[data-slot="agent-typing"]'),
        ].find(visible);
        if (live) {
          return { element: live, what: "live" };
        }
        const row = [
          ...document.querySelectorAll('[role="status"][aria-label]'),
        ].find(
          (element) =>
            (element.getAttribute("aria-label") ?? "").endsWith(
              "is thinking"
            ) && visible(element)
        );
        return row ? { element: row, what: "row" } : undefined;
      };
      // The reply has begun (its row is in the timeline, its words on their
      // way), or it is posted.
      const replied = () =>
        document.querySelector('[data-slot="draft"]') !== null ||
        [...document.querySelectorAll("p, div")].some(
          (element) =>
            element.childElementCount === 0 &&
            (element.textContent ?? "").includes(replyText)
        );
      const idOf = (element: Element): number => {
        const known = ids.get(element);
        if (known) {
          return known;
        }
        const id = next;
        next += 1;
        ids.set(element, id);
        return id;
      };
      const look = () => {
        const found = find();
        const node = found ? idOf(found.element) : 0;
        const frame: Frame = {
          node,
          opacity: found ? opacityOf(found.element) : 0,
          replied: replied(),
          settings: document.querySelector("[data-settings-window]") !== null,
          t: Math.round(performance.now() - started),
          what: found?.what ?? "",
        };
        frames.push(frame);
        if (seen && !found && !frame.replied && !shotGap) {
          shotGap = true;
          window.__continuityShot?.("gap").catch(() => undefined);
        }
        if (seen && found && node !== lastNode && !shotSwap) {
          shotSwap = true;
          window.__continuityShot?.("swap").catch(() => undefined);
        }
        if (found) {
          seen = true;
          lastNode = node;
        }
      };
      const timer = window.setInterval(look, every);
      window.__continuity = {
        frames,
        stop: () => window.clearInterval(timer),
      };
    },
    { every: PROBE_MS, replyText: reply }
  );
};

const stopProbe = async (tab: Page): Promise<Frame[]> =>
  await tab.evaluate(() => {
    window.__continuity?.stop();
    return window.__continuity?.frames ?? [];
  });

interface Verdict {
  /** Frames with no indicator between its first showing and the reply. */
  gapFrames: Frame[];
  /** Times it faded in again once fully shown. */
  intros: number;
  /** Distinct indicator elements. */
  nodes: number;
  replied: boolean;
  shownAt?: number;
}

const judge = (frames: Frame[]): Verdict => {
  const first = frames.findIndex((frame) => frame.what !== "");
  const end = frames.findIndex((frame) => frame.replied);
  const span =
    first === -1 ? [] : frames.slice(first, end === -1 ? undefined : end);
  let full = false;
  let intros = 0;
  let faded = false;
  for (const frame of span) {
    if (frame.opacity >= SHOWN) {
      full = true;
      faded = false;
    } else if (full && !faded && frame.opacity < FADED) {
      intros += 1;
      faded = true;
    }
  }
  return {
    gapFrames: span.filter((frame) => frame.what === ""),
    intros,
    nodes: new Set(span.map((frame) => frame.node).filter(Boolean)).size,
    replied: end !== -1,
    shownAt: frames[first]?.t,
  };
};

const COLORS: Record<string, string> = {
  row: "#3b82f6",
  live: "#16a34a",
  "": "#dc2626",
};

/** The frames as a strip (one cell per 50 ms), screenshotted at 2x. */
const drawStrip = async (
  context: BrowserContext,
  frames: Frame[],
  title: string,
  path: string
) => {
  const cells = frames
    .map((frame) => {
      const color = frame.replied ? "#a3a3a3" : COLORS[frame.what];
      const border = frame.settings ? "border-top:4px solid #f59e0b;" : "";
      return `<i title="${frame.t}ms" style="background:${color};opacity:${Math.max(0.25, frame.opacity).toFixed(2)};${border}"></i>`;
    })
    .join("");
  const page = await context.newPage();
  await page.setViewportSize({ width: 1200, height: 260 });
  await page.setContent(`<!doctype html><html><body style="font:13px system-ui;margin:16px;background:#fff;color:#111">
<b>${title}</b><div style="margin:6px 0 10px;color:#555">one cell per ${PROBE_MS} ms, from send to reply · blue: thinking row · green: live row · red: nothing shown · grey: replied · amber top: Settings open · faded: fading in</div>
<div style="display:flex;flex-wrap:wrap;gap:1px">${cells}</div>
<style>i{display:block;width:7px;height:28px;box-sizing:border-box}</style></body></html>`);
  await page.screenshot({ path, fullPage: true });
  await page.close();
};

const sendFirst = async (tab: Page, text: string) => {
  await tab.goto(`${WEB}/dashboard`);
  const message = tab.getByLabel("Message Handoff");
  await message.waitFor({ timeout: STEP_TIMEOUT_MS });
  // A fill before the page hydrates is lost: fill until it holds.
  for (let left = 10; left > 0; left -= 1) {
    // biome-ignore lint/performance/noAwaitInLoops: retried in order.
    await message.fill(text);
    await sleep(300);
    if ((await message.inputValue()) === text) {
      break;
    }
  }
  await sleep(500);
  await startProbe(tab, REPLY);
  await message.press("Enter");
};

const waitForReply = async (tab: Page, mark: string) => {
  await tab
    .getByText(`${REPLY} (${mark}).`)
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await sleep(300);
};

const report = (name: string, verdict: Verdict, frames: Frame[]) => {
  writeFileSync(
    join(OUT, `${name}-frames.json`),
    JSON.stringify(frames, null, 1)
  );
  const gaps = verdict.gapFrames;
  check(verdict.replied, `${name}: the reply landed`);
  check(
    verdict.shownAt !== undefined && verdict.shownAt < 1000,
    `${name}: thinking shows at once (${verdict.shownAt ?? "never"} ms after send)`
  );
  check(
    gaps.length === 0,
    `${name}: never missing between send and reply (${gaps.length} empty frames${gaps.length ? `, at ${gaps[0]?.t}-${gaps.at(-1)?.t} ms` : ""})`
  );
  check(
    verdict.intros === 0,
    `${name}: no second intro once shown (${verdict.intros} fade-ins)`
  );
};

/** A new context per scenario, so each chat starts from Home fresh. */
const scenarioTab = async (
  context: BrowserContext,
  name: string
): Promise<Page> => {
  const tab = await context.newPage();
  await tab.exposeBinding("__continuityShot", async (_source, shot: string) => {
    await tab.screenshot({ path: join(SHOTS, `${name}-${shot}.png`) });
  });
  return tab;
};

const fresh = async (context: BrowserContext, name: string, mark: string) => {
  step(`${name}: a new chat's first message, thinking until the reply`);
  const tab = await scenarioTab(context, name);
  await sendFirst(tab, `Hello there ${mark}`);
  await sleep(400);
  await tab.screenshot({ path: join(SHOTS, `${name}-sent.png`) });
  await waitForReply(tab, mark);
  const frames = await stopProbe(tab);
  await tab.screenshot({ path: join(SHOTS, `${name}-replied.png`) });
  const verdict = judge(frames);
  report(name, verdict, frames);
  check(
    verdict.nodes <= 2,
    `${name}: the indicator is one element per phase (${verdict.nodes} elements)`
  );
  await drawStrip(
    context,
    frames,
    `${name}: new chat, first message`,
    join(SHOTS, `${name}-strip.png`)
  );
  await tab.close();
};

const nodeAt = (frames: Frame[], index: number) => frames[index]?.node ?? 0;

const settings = async (context: BrowserContext) => {
  const name = "settings";
  const mark = "CONT-SETTINGS";
  step("settings: Settings opened and closed while Handoff works");
  const tab = await scenarioTab(context, name);
  await sendFirst(tab, `Hello there ${mark}`);
  await tab.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  // Until its live row has taken over (or a few seconds).
  await tab
    .locator('[data-slot="agent-typing"]')
    .first()
    .waitFor({ timeout: 8000 })
    .catch(() => undefined);
  await sleep(800);
  await tab.screenshot({ path: join(SHOTS, `${name}-before.png`) });
  await tab.keyboard.press("Control+Comma");
  await tab
    .locator("[data-settings-window]")
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await sleep(SETTINGS_OPEN_MS / 2);
  await tab.screenshot({ path: join(SHOTS, `${name}-open.png`) });
  await sleep(SETTINGS_OPEN_MS / 2);
  await tab.keyboard.press("Escape");
  await tab
    .locator("[data-settings-window]")
    .waitFor({ state: "detached", timeout: STEP_TIMEOUT_MS });
  await sleep(300);
  await tab.screenshot({ path: join(SHOTS, `${name}-closed.png`) });
  await waitForReply(tab, mark);
  const frames = await stopProbe(tab);
  const verdict = judge(frames);
  report(name, verdict, frames);
  const opened = frames.findIndex((frame) => frame.settings);
  const closed = frames.findLastIndex((frame) => frame.settings);
  check(opened !== -1, "settings: the Settings window opened");
  const before = nodeAt(frames, opened - 1);
  const during = new Set(
    frames
      .slice(opened, closed + 1)
      .map((frame) => frame.node)
      .filter(Boolean)
  );
  const after = nodeAt(frames, closed + 1);
  check(
    during.size === 1 && during.has(before),
    `settings: the same indicator stays while Settings is open (before #${before}, during ${[...during].map((node) => `#${node}`).join(" ") || "none"})`
  );
  check(
    after === before,
    `settings: closing Settings keeps it, no replay (before #${before}, after #${after})`
  );
  await drawStrip(
    context,
    frames,
    "settings: Settings opened and closed mid-turn",
    join(SHOTS, `${name}-strip.png`)
  );
  await tab.close();
};

let exitCode = 1;
const browser = await chromium.launch();
let stopLogs: (() => void) | undefined;
try {
  const openUrl = await host.ready;
  const adminKey = adminKeyOf(dataDir);
  await setDeploymentEnv(adminKey, { LLM_GATEWAY_URL: llm.url });
  stopLogs = streamFunctionLogs(adminKey, join(OUT, "functions.log"));
  const context = await browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  const tab = await context.newPage();
  await tab.goto(openUrl);
  await finishOnboarding(tab);
  if (SCENARIOS.includes("fresh")) {
    await fresh(context, "fresh", "CONT-FRESH");
  }
  if (SCENARIOS.includes("reduced")) {
    const reduced = await browser.newContext({
      viewport: WINDOW,
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
      storageState: await context.storageState(),
    });
    await fresh(reduced, "reduced", "CONT-REDUCED");
    await reduced.close();
  }
  if (SCENARIOS.includes("settings")) {
    await settings(context);
  }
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
  stopLogs?.();
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  await browser.close();
  host.process.kill("SIGTERM");
  await host.exited;
  llm.stop();
}
process.stdout.write(`out: ${OUT}\n`);
process.exit(exitCode);
