/**
 * Desktop e2e: from the moment a message is sent until the reply lands, the
 * chat always shows that Handoff is on it, without a gap and without
 * starting over (a person's report: "when you start a new chat and send a
 * message, it animates the logo, then it disappears and 'thinking' appears
 * again", and "if you open the settings, it disappears too, until you close
 * the settings").
 *
 * The built host on a fake computer and a scripted model that takes its
 * time before it answers, then streams its words. A probe in the page reads
 * the chat on every animation frame (DOM, not screenshots): is a "thinking"
 * indicator there and visible (Handoff's logo flying from the Home hero,
 * the thinking row it lands in, or the answerer's live row), which element
 * is it, how opaque its least visible part is (the row's logo, name and
 * label each), and where the logo is. Scenarios:
 * - fresh: a new chat's first message, a slow model (6 s).
 * - quick: the same, a model that answers in under a second.
 * - reduced: the slow one with reduced motion.
 * - next / next-quick: a second message in a chat that already has a reply
 *   (slow, and under a second).
 * - settings: a new chat's first message, then Settings (Ctrl+,) opened
 *   and closed while Handoff works.
 *
 * It fails when, between the send and the reply:
 * - a frame has no visible indicator (a gap) before the reply begins (its
 *   words streaming in): the flying logo counts until the row has it,
 * - once the logo has landed, a frame shows the indicator below 0.9
 *   opacity (it fades out, or fades in again: a second intro),
 * - the logo is mounted again after it landed (it would jump or replay),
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
const REPLY = "Continuity reply";
/**
 * How long the model thinks before it answers, per scenario mark. The first
 * key found in the conversation wins: a follow-up's mark comes before its
 * chat's first one (CONT-SEED).
 */
const THINK_MS: Record<string, number> = {
  "CONT-NEXT-SLOW": 6000,
  "CONT-NEXT-QUICK": 600,
  "CONT-FRESH": 6000,
  "CONT-QUICK": 700,
  "CONT-REDUCED": 6000,
  "CONT-SETTINGS": 16_000,
  "CONT-SEED": 300,
};
/** The reply streams in like a model's: a few words at a time. */
const STREAM = { ms: 60, words: 3 };
/** The logo has landed once it stayed put this many frames. */
const STILL_FRAMES = 4;
/** Settings stays open this long. */
const SETTINGS_OPEN_MS = 3000;
/** Thinking shows with the message sent: in its frame, or a few after. */
const SHOWS_WITHIN_MS = 50;
/** Below this opacity once the logo landed: the indicator fades (out, or in again). */
const FADED = 0.9;
const SHOWN = 0.99;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-continuity-"));
const SHOTS = process.env.E2E_SHOTS ?? join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });
const SCENARIOS = (
  process.env.E2E_SCENARIOS || "fresh,quick,reduced,next,next-quick,settings"
)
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
  return stepResponse(
    request,
    {
      text: `${REPLY} (${mark}). It took a moment to think it through, and here is the rest of the answer.`,
      slow: STREAM,
    },
    signal
  );
});

const { dataDir, hostEnvironment } = makeFakeComputer(OUT, "path");
const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);

/** One look at the chat (one animation frame). */
interface Frame {
  /** What the indicator says ("Handoff Thinking"), for the frames file. */
  label: string;
  /** Handoff's logo in the indicator (or flying), numbered like `node`; 0: none. */
  logo: number;
  /** Where that logo is (its top-left), to tell when it has landed. */
  logoAt: string;
  /** The indicator's element, numbered as first seen (a new number: it was mounted again). */
  node: number;
  /** Its least visible part's opacity (logo, name, label), ancestors included. */
  opacity: number;
  replied: boolean;
  /** The message just sent is on screen. */
  sent: boolean;
  settings: boolean;
  /** Since the probe started, in ms. */
  t: number;
  /**
   * "flight": Handoff's logo on its way from the Home hero; "row": the
   * thinking row; "live": the answerer's live row; "": none.
   */
  what: string;
}

declare global {
  interface Window {
    __continuity?: { frames: Frame[]; stop: () => void };
    __continuityShot?: (name: string) => Promise<void>;
  }
}

/**
 * Starts the probe in the page: on every animation frame it records whether
 * a thinking indicator is there and visible. Screenshots the first gap and
 * the first change of element (exposed binding), so the strip has pictures.
 */
const startProbe = async (tab: Page, reply: string, sent: string) => {
  await tab.evaluate(
    ({ replyText, sentText }) => {
      const ids = new WeakMap<Element, number>();
      let next = 1;
      const frames: Frame[] = [];
      const started = performance.now();
      let lastNode = 0;
      let seen = false;
      let shotGap = false;
      let shotSwap = false;
      let running = true;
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
      /** The least visible of the indicator's parts (its direct children). */
      const faintest = (element: Element): number => {
        const parts = [...element.children].filter(
          (part) => part.getBoundingClientRect().width > 0
        );
        return Math.min(
          opacityOf(element),
          ...parts.map((part) => opacityOf(part))
        );
      };
      const logoIn = (root: ParentNode): Element | undefined =>
        [...root.querySelectorAll("[data-lead-logo]")].find(visible);
      const find = ():
        | { element: Element; logo?: Element; what: string }
        | undefined => {
        const live = [
          ...document.querySelectorAll('[data-slot="agent-typing"]'),
        ].find(visible);
        if (live) {
          return { element: live, logo: logoIn(live), what: "live" };
        }
        const row = [
          ...document.querySelectorAll('[role="status"][aria-label]'),
        ].find(
          (element) =>
            (element.getAttribute("aria-label") ?? "").endsWith(
              "is thinking"
            ) && visible(element)
        );
        if (row) {
          return { element: row, logo: logoIn(row), what: "row" };
        }
        // Before the row is up: Handoff's logo on its way down from the hero.
        const flying = logoIn(document);
        return flying
          ? { element: flying, logo: flying, what: "flight" }
          : undefined;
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
      // The message just sent is on screen (a new chat's first message, or
      // a follow-up's bubble, pending or saved).
      const isSent = () =>
        [...document.querySelectorAll("p, div, span")].some(
          (element) =>
            element.childElementCount === 0 &&
            (element.textContent ?? "").trim() === sentText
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
      // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: runs in the page, so it can't share helpers with this file; one frame's sample.
      const look = () => {
        const found = find();
        const node = found ? idOf(found.element) : 0;
        const box = found?.logo?.getBoundingClientRect();
        const frame: Frame = {
          label: (found?.element.textContent ?? "").trim().slice(0, 60),
          logo: found?.logo ? idOf(found.logo) : 0,
          logoAt: box ? `${Math.round(box.left)},${Math.round(box.top)}` : "",
          node,
          opacity: found ? faintest(found.element) : 0,
          replied: replied(),
          sent: isSent(),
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
      const tick = () => {
        if (!running) {
          return;
        }
        look();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      window.__continuity = {
        frames,
        stop: () => {
          running = false;
        },
      };
    },
    { replyText: reply, sentText: sent }
  );
};

const stopProbe = async (tab: Page): Promise<Frame[]> =>
  await tab.evaluate(() => {
    window.__continuity?.stop();
    return window.__continuity?.frames ?? [];
  });

interface Verdict {
  /** Frames after the logo landed with the indicator below FADED. */
  faintFrames: Frame[];
  /** Frames with no indicator between the send and the reply. */
  gapFrames: Frame[];
  /** Times it faded in again once fully shown. */
  intros: number;
  /** When the logo landed (stayed put STILL_FRAMES frames), ms after send. */
  landedAt?: number;
  /** Logo elements seen once it landed (more than one: it was mounted again). */
  logosAfterLanding: number;
  /** Distinct indicator elements. */
  nodes: number;
  replied: boolean;
  /** When the message just sent showed, ms after the send. */
  sentAt?: number;
  shownAt?: number;
}

/** Index of the frame where the logo has stayed put STILL_FRAMES frames. */
const landingIndex = (frames: Frame[], from: number, end: number): number => {
  let still = 0;
  for (let index = Math.max(from, 1); index < end; index += 1) {
    const frame = frames[index];
    const before = frames[index - 1];
    const resting =
      frame !== undefined &&
      frame.what !== "flight" &&
      frame.logoAt !== "" &&
      frame.logoAt === before?.logoAt;
    still = resting ? still + 1 : 0;
    if (still >= STILL_FRAMES) {
      return index - STILL_FRAMES;
    }
  }
  // No logo to follow (someone else answers, or reduced motion): landed
  // when the row is first there.
  return frames.findIndex(
    (frame, index) => index >= from && index < end && frame.what !== "flight"
  );
};

const judge = (frames: Frame[]): Verdict => {
  const first = frames.findIndex((frame) => frame.what !== "");
  const sentAt = frames.findIndex((frame) => frame.sent);
  const replyAt = frames.findIndex((frame) => frame.replied);
  const end = replyAt === -1 ? frames.length : replyAt;
  // From the send (the probe starts just before Enter) to the reply.
  const sent = frames.slice(0, end);
  const span = first === -1 ? [] : frames.slice(first, end);
  const landed = first === -1 ? -1 : landingIndex(frames, first, end);
  const afterLanding = landed === -1 ? [] : frames.slice(landed, end);
  // While the logo flies in, the row's name and label fade in beside it
  // (chat-flight.ts): that is its arrival. From the landing on, any fade is
  // the indicator going away or starting over.
  let full = false;
  let intros = 0;
  let faded = false;
  for (const frame of afterLanding) {
    if (frame.opacity >= SHOWN) {
      full = true;
      faded = false;
    } else if (full && !faded && frame.opacity < FADED) {
      intros += 1;
      faded = true;
    }
  }
  return {
    // The message is on screen with nothing saying Handoff is on it, or a
    // hole once the indicator showed.
    gapFrames: sent.filter(
      (frame, index) =>
        frame.what === "" && (first === -1 || frame.sent || index >= first)
    ),
    sentAt: frames[sentAt]?.t,
    faintFrames: afterLanding.filter((frame) => frame.opacity < FADED),
    intros,
    landedAt: frames[landed]?.t,
    logosAfterLanding: new Set(
      afterLanding
        .filter((frame) => frame.what === "row")
        .map((frame) => frame.logo)
        .filter(Boolean)
    ).size,
    nodes: new Set(span.map((frame) => frame.node).filter(Boolean)).size,
    replied: replyAt !== -1,
    shownAt: frames[first]?.t,
  };
};

const COLORS: Record<string, string> = {
  flight: "#8b5cf6",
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
  const { landedAt } = judge(frames);
  const cells = frames
    .map((frame) => {
      const color = frame.replied ? "#a3a3a3" : COLORS[frame.what];
      const border = frame.settings ? "border-top:4px solid #f59e0b;" : "";
      const landing = frame.t === landedAt ? "border-left:2px solid #000;" : "";
      return `<i title="${frame.t}ms" style="background:${color};opacity:${Math.max(0.25, frame.opacity).toFixed(2)};${border}${landing}"></i>`;
    })
    .join("");
  const page = await context.newPage();
  await page.setViewportSize({ width: 1200, height: 260 });
  await page.setContent(`<!doctype html><html><body style="font:13px system-ui;margin:16px;background:#fff;color:#111">
<b>${title}</b><div style="margin:6px 0 10px;color:#555">one cell per animation frame (~16 ms), from send to reply · violet: logo flying from the hero · blue: thinking row · green: live row · red: nothing shown · grey: replied · amber top: Settings open · faded: below full opacity · black line: the logo landed</div>
<div style="display:flex;flex-wrap:wrap;gap:1px">${cells}</div>
<style>i{display:block;width:3px;height:28px;box-sizing:border-box}</style></body></html>`);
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
  await startProbe(tab, REPLY, text);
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
    verdict.shownAt !== undefined &&
      verdict.shownAt <= (verdict.sentAt ?? 0) + SHOWS_WITHIN_MS,
    `${name}: thinking shows with the message (thinking at ${verdict.shownAt ?? "never"} ms after send, the message at ${verdict.sentAt ?? "?"} ms)`
  );
  check(
    gaps.length === 0,
    `${name}: never missing between send and reply (${gaps.length} empty frames${gaps.length ? `, at ${gaps[0]?.t}-${gaps.at(-1)?.t} ms` : ""})`
  );
  check(
    verdict.intros === 0,
    `${name}: no second intro once shown (${verdict.intros} fade-ins)`
  );
  const faint = verdict.faintFrames;
  check(
    faint.length === 0,
    `${name}: fully shown once the logo landed at ${verdict.landedAt ?? "?"} ms (${faint.length} frames below ${FADED}${faint.length ? `, at ${faint[0]?.t}-${faint.at(-1)?.t} ms, lowest ${Math.min(...faint.map((frame) => frame.opacity)).toFixed(2)}` : ""})`
  );
  check(
    verdict.logosAfterLanding <= 1,
    `${name}: the logo that landed stays (${verdict.logosAfterLanding} logo elements after landing)`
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
  step(
    `${name}: a new chat's first message, thinking until the reply (model ${THINK_MS[mark]} ms)`
  );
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
    verdict.nodes <= 3,
    `${name}: the indicator is one element per phase: flight, row, live (${verdict.nodes} elements)`
  );
  await drawStrip(
    context,
    frames,
    `${name}: new chat, first message`,
    join(SHOTS, `${name}-strip.png`)
  );
  await tab.close();
};

/** A second message in a chat that already has a reply. */
const followUp = async (
  context: BrowserContext,
  name: string,
  mark: string
) => {
  step(
    `${name}: a second message in a chat with a reply (model ${THINK_MS[mark]} ms)`
  );
  const tab = await scenarioTab(context, name);
  await tab.goto(`${WEB}/dashboard`);
  const message = tab.getByLabel("Message Handoff");
  await message.waitFor({ timeout: STEP_TIMEOUT_MS });
  for (let left = 10; left > 0; left -= 1) {
    // biome-ignore lint/performance/noAwaitInLoops: retried in order.
    await message.fill("Hello there CONT-SEED");
    await sleep(300);
    if ((await message.inputValue()) === "Hello there CONT-SEED") {
      break;
    }
  }
  await message.press("Enter");
  await waitForReply(tab, "CONT-SEED");
  // The first reply has settled (its stream done, the chat idle).
  await tab
    .getByText("here is the rest of the answer.")
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS });
  await sleep(1500);
  await message.fill(`And one more ${mark}`);
  await startProbe(tab, `${REPLY} (${mark})`, `And one more ${mark}`);
  await message.press("Enter");
  await sleep(300);
  await tab.screenshot({ path: join(SHOTS, `${name}-sent.png`) });
  await waitForReply(tab, mark);
  const frames = await stopProbe(tab);
  const verdict = judge(frames);
  report(name, verdict, frames);
  await drawStrip(
    context,
    frames,
    `${name}: second message in a chat`,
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
  if (SCENARIOS.includes("quick")) {
    await fresh(context, "quick", "CONT-QUICK");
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
  if (SCENARIOS.includes("next")) {
    await followUp(context, "next", "CONT-NEXT-SLOW");
  }
  if (SCENARIOS.includes("next-quick")) {
    await followUp(context, "next-quick", "CONT-NEXT-QUICK");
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
