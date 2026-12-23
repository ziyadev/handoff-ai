/**
 * Stress runs for the thread chat, against a production build.
 *
 *   cd apps/web && bun run build && PORT=4100 bun .output/server/index.mjs
 *   ORG=<organizationId> USER_ID=<userId> node scripts/perf-chat.ts [run ...]
 *
 * Runs: open switch stream7 stream40 scroll typing agents marks toggles burst tabs phone
 * leak latency (default: all; each takes up to about a minute). One line of
 * JSON per result.
 *
 * It needs the local stack (Convex :3210, scripts/fake-openrouter.ts, a member
 * account), Playwright (`PLAYWRIGHT=<path to the package>` when it isn't
 * installed here) and Node 22+ (it runs TypeScript directly). It seeds its own
 * threads with devSeed:longThread and scripts the live rows with devSeed:live,
 * so streaming needs no model; `burst` and `latency` run real turns.
 *
 *   BASE      the build under test          http://localhost:4100
 *   ORIGIN    the deployment's SITE_URL     http://localhost:4000
 *   EMAIL, PASSWORD                         the member to sign in as
 *   CPU       CPU throttle rate             1
 *   ITEMS     entries in the seeded thread  500
 *   WORDS, SECONDS                          reply length and stream time: 4000, 20
 *   PROFILE   where `switch` writes a CPU profile
 *   HEADLESS=0 shows the browser
 *
 * What it reports: `p95`/`max` are gaps between animation frames (ms); `late`
 * is the share of gaps that missed a frame (%, p95 reads 33 above 5); `long`
 * counts main-thread tasks over 50 ms; `script`, `style`, `layout` and `task`
 * are main-thread ms per second of the run (Chrome's Performance domain), the
 * numbers to compare across machines, since a headless browser paints in
 * software. `rows` is how many timeline rows changed in the DOM.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

interface Cdp {
  send: (method: string, params?: unknown) => Promise<unknown>;
}
interface Locator {
  boundingBox: () => Promise<{ x: number; y: number } | null>;
  click: (options?: unknown) => Promise<void>;
  count: () => Promise<number>;
  fill: (text: string) => Promise<void>;
  first: () => Locator;
  nth: (index: number) => Locator;
  waitFor: (options?: unknown) => Promise<void>;
}
interface Page {
  close: () => Promise<void>;
  context: () => Context;
  evaluate: <R, A = undefined>(
    run: ((arg: A) => R) | string,
    arg?: A
  ) => Promise<Awaited<R>>;
  goto: (url: string, options?: unknown) => Promise<unknown>;
  keyboard: {
    press: (key: string) => Promise<void>;
    type: (text: string, options?: { delay?: number }) => Promise<void>;
  };
  locator: (selector: string) => Locator;
  mouse: {
    move: (x: number, y: number) => Promise<void>;
    wheel: (x: number, y: number) => Promise<void>;
  };
  on: (event: string, listener: (value: Error) => void) => void;
  waitForTimeout: (ms: number) => Promise<void>;
}
interface Context {
  addInitScript: (run: () => void) => Promise<void>;
  close: () => Promise<void>;
  newCDPSession: (page: Page) => Promise<Cdp>;
  newPage: () => Promise<Page>;
  request: {
    post: (
      url: string,
      options: unknown
    ) => Promise<{ ok: () => boolean; text: () => Promise<string> }>;
  };
  storageState: () => Promise<unknown>;
}
interface Browser {
  close: () => Promise<void>;
  newContext: (options: unknown) => Promise<Context>;
}

const { env } = process;
const BASE = env.BASE ?? "http://localhost:4100";
const ORIGIN = env.ORIGIN ?? "http://localhost:4000";
const EMAIL = env.EMAIL ?? "dana@example.com";
const PASSWORD = env.PASSWORD ?? "correct-horse-9";
const CPU = Number(env.CPU ?? 1);
const ITEMS = Number(env.ITEMS ?? 500);
const WORDS = Number(env.WORDS ?? 4000);
const SECONDS = Number(env.SECONDS ?? 20);
const S = 1000;
/** A frame gap over this means at least one 60 Hz frame was missed. */
const LATE_MS = 20;
const COMPOSER = 'textarea[data-slot="composer-textarea"]';
const ROW = "[data-activity-id]";

const require = createRequire(import.meta.url);
const { chromium } = require(env.PLAYWRIGHT ?? "playwright") as {
  chromium: { launch: (options: unknown) => Promise<Browser> };
};

const backendEnv = readFileSync(
  join(import.meta.dirname, "../../../packages/backend/.env.local"),
  "utf-8"
);
const backendVar = (name: string) =>
  new RegExp(`^${name}=["']?(?<value>[^"'\\n]+)`, "mu").exec(backendEnv)?.groups
    ?.value;
const convex = new ConvexHttpClient(
  backendVar("CONVEX_SELF_HOSTED_URL") ?? "http://127.0.0.1:3210"
);
const adminKey = backendVar("CONVEX_SELF_HOSTED_ADMIN_KEY") ?? env.CONVEX_KEY;
(convex as unknown as { setAdminAuth: (key: string) => void }).setAdminAuth(
  adminKey ?? ""
);
const mutate = async <T = null>(name: string, args: Record<string, unknown>) =>
  (await convex.mutation(makeFunctionReference<"mutation">(name), args)) as T;
const read = async <T>(name: string, args: Record<string, unknown>) =>
  (await convex.query(makeFunctionReference<"query">(name), args)) as T;

interface Thread {
  key: string;
  threadId: string;
}
const seed = async (items: number) =>
  await mutate<Thread>("devSeed:longThread", {
    organizationId: env.ORG,
    userId: env.USER_ID,
    items,
  });

const report = (run: string, result: Record<string, unknown>) =>
  process.stdout.write(`${JSON.stringify({ run, cpu: CPU, ...result })}\n`);

/** Runs in the page: frame gaps, long tasks, changed rows, on `window.perf`. */
const installProbe = () => {
  const state: Probe = {
    frames: [],
    long: [],
    rows: new Set(),
    last: 0,
    on: false,
  };
  const tick = (now: number) => {
    if (state.on && state.last > 0) {
      state.frames.push(now - state.last);
    }
    state.last = now;
    window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
  new PerformanceObserver((list) => {
    if (state.on) {
      state.long.push(...list.getEntries().map((entry) => entry.duration));
    }
  }).observe({ entryTypes: ["longtask"] });
  new MutationObserver((records) => {
    if (!state.on) {
      return;
    }
    for (const { target } of records) {
      const element = target instanceof Element ? target : target.parentElement;
      const row = element?.closest('ol[aria-label="Thread activity"] > li');
      if (row) {
        state.rows.add(row);
      }
    }
  }).observe(document, { childList: true, characterData: true, subtree: true });
  Object.assign(window, { perf: state });
};

interface Probe {
  frames: number[];
  last: number;
  long: number[];
  on: boolean;
  rows: Set<Element>;
}

const browser = await chromium.launch({
  headless: env.HEADLESS !== "0",
  args: ["--enable-precise-memory-info"],
});
let signedIn: unknown;
const DESKTOP = { width: 1360, height: 850 };
const PHONE = { width: 390, height: 844 };

const newContext = async (small = false) => {
  const context = await browser.newContext({
    viewport: small ? PHONE : DESKTOP,
    isMobile: small,
    hasTouch: small,
    storageState: signedIn,
  });
  await context.addInitScript(installProbe);
  if (!signedIn) {
    const answer = await context.request.post(
      `${BASE}/api/auth/sign-in/email`,
      {
        data: { email: EMAIL, password: PASSWORD },
        headers: { origin: ORIGIN },
      }
    );
    if (!answer.ok()) {
      throw new Error(`Sign-in failed: ${await answer.text()}`);
    }
    signedIn = await context.storageState();
  }
  return context;
};

const keyOf = (thread: Thread) => thread.key.toLowerCase();

const openThread = async (thread: Thread, small = false) => {
  const context = await newContext(small);
  const page = await context.newPage();
  page.on("pageerror", (error) =>
    process.stderr.write(`page error: ${error.message}\n`)
  );
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  await page.goto(`${BASE}/threads/${keyOf(thread)}`);
  await page
    .locator(ROW)
    .first()
    .waitFor({ timeout: 60 * S });
  await page.waitForTimeout(2 * S);
  return { cdp, context, page };
};

const counters = async (cdp: Cdp) => {
  const { metrics } = (await cdp.send("Performance.getMetrics")) as {
    metrics: { name: string; value: number }[];
  };
  return new Map(metrics.map(({ name, value }) => [name, value]));
};

const quantile = (values: readonly number[], at: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * at))];
};
const median = (values: readonly (number | undefined)[]) =>
  quantile(
    values.filter((value) => value !== undefined),
    0.5
  );
const round = (value: number | undefined, digits = 1) =>
  value === undefined ? undefined : Number(value.toFixed(digits));

/** Runs `work` while the probe records, and sums it up. */
const measure = async (
  { cdp, page }: { cdp: Cdp; page: Page },
  work: () => Promise<unknown>
) => {
  const before = await counters(cdp);
  await page.evaluate(() => {
    const { perf } = window as unknown as { perf: Probe };
    Object.assign(perf, { frames: [], long: [], last: 0, on: true });
    perf.rows.clear();
  });
  const start = Date.now();
  await work();
  const seconds = (Date.now() - start) / S;
  const probe = await page.evaluate(() => {
    const { perf } = window as unknown as { perf: Probe };
    perf.on = false;
    return { frames: perf.frames, long: perf.long, rows: perf.rows.size };
  });
  const after = await counters(cdp);
  const perSecond = (name: string) =>
    round((((after.get(name) ?? 0) - (before.get(name) ?? 0)) * S) / seconds);
  return {
    p50: round(quantile(probe.frames, 0.5)),
    p95: round(quantile(probe.frames, 0.95)),
    p99: round(quantile(probe.frames, 0.99)),
    max: round(Math.max(...probe.frames)),
    late: round(
      (100 * probe.frames.filter((gap) => gap > LATE_MS).length) /
        probe.frames.length
    ),
    long: probe.long.length,
    longest: round(Math.max(0, ...probe.long)),
    script: perSecond("ScriptDuration"),
    style: perSecond("RecalcStyleDuration"),
    layout: perSecond("LayoutDuration"),
    task: perSecond("TaskDuration"),
    rows: probe.rows,
  };
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Streams `text` as the lead's draft at `rate` writes a second, then posts it. */
const stream = async (
  thread: Thread,
  text: string,
  { rate, seconds }: { rate: number; seconds: number }
) => {
  const chunks = Math.round(rate * seconds);
  const start = Date.now();
  let writing: Promise<unknown> = Promise.resolve();
  for (let index = 1; index <= chunks; index += 1) {
    writing = mutate("devSeed:live", {
      threadId: thread.threadId,
      draft: text.slice(0, Math.ceil((text.length * index) / chunks)),
      phase: "writing",
      label: "Writing a message",
    });
    // biome-ignore lint/performance/noAwaitInLoops: paced writes
    await sleep(Math.max(0, start + (index * S) / rate - Date.now()));
  }
  await writing;
  await mutate("devSeed:live", { threadId: thread.threadId, post: text });
};

const replyOf = async (words: number) =>
  await read<string>("devSeed:replyText", { words });

const streaming = async (rate: number) => {
  const thread = await seed(ITEMS);
  const text = await replyOf(WORDS);
  const view = await openThread(thread);
  const result = await measure(view, async () => {
    await stream(thread, text, { rate, seconds: SECONDS });
    await sleep(S);
  });
  report(`stream${rate}`, { items: ITEMS, ...result });
  await view.context.close();
};

const scrollArea = async (page: Page) => {
  const box = await page.locator('ol[aria-label="Thread activity"]').first();
  await box.waitFor({ state: "attached" });
  await page.mouse.move(500, 420);
};

const scroll = async () => {
  const thread = await seed(ITEMS);
  const view = await openThread(thread);
  await scrollArea(view.page);
  const result = await measure(view, async () => {
    for (let step = 0; step < 240; step += 1) {
      // Up for most of it, then back down.
      // biome-ignore lint/performance/noAwaitInLoops: paced wheel events
      await view.page.mouse.wheel(0, step < 160 ? -400 : 600);
      await sleep(16);
    }
  });
  report("scroll", { items: ITEMS, ...result });
  await view.context.close();
};

const SENTENCE =
  "Could you also check that the code still works after midnight in every time zone? ";

/** Runs in the page: ms from each input event to the frame after it. */
const watchInput = () => {
  const gaps: number[] = [];
  document.addEventListener(
    "keydown",
    (event) => {
      const at = event.timeStamp;
      window.requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => gaps.push(performance.now() - at);
        channel.port2.postMessage(null);
      });
    },
    true
  );
  Object.assign(window, { inputGaps: gaps });
};
const inputGaps = async (page: Page) =>
  await page.evaluate(
    () => (window as unknown as { inputGaps: number[] }).inputGaps
  );

const typing = async () => {
  const thread = await seed(ITEMS);
  const text = await replyOf(WORDS);
  const view = await openThread(thread);
  await view.page.evaluate(watchInput);
  await view.page.locator(COMPOSER).click();
  const result = await measure(view, async () => {
    await Promise.all([
      stream(thread, text, { rate: 7, seconds: SECONDS }),
      view.page.keyboard.type(SENTENCE.repeat(3), { delay: 60 }),
    ]);
  });
  const gaps = await inputGaps(view.page);
  report("typing", {
    items: ITEMS,
    keyP50: round(quantile(gaps, 0.5)),
    keyP95: round(quantile(gaps, 0.95)),
    ...result,
  });
  await view.context.close();
};

/** Navigation inside the app, from the thread list, like a click on a row. */
const open = async () => {
  const thread = await seed(Number(env.OPEN_ITEMS ?? 2000));
  const context = await newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(`${BASE}/threads`);
  const link = page.locator(`a[href*="${keyOf(thread)}"]`).first();
  await link.waitFor({ timeout: 60 * S });
  await page.waitForTimeout(2 * S);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  let ms = 0;
  const result = await measure({ cdp, page }, async () => {
    ms = await page.evaluate(async (key: string) => {
      const start = performance.now();
      document.querySelector<HTMLElement>(`a[href*="${key}"]`)?.click();
      return await new Promise<number>((resolve) => {
        const check = () => {
          if (document.querySelector("[data-activity-id]")) {
            window.requestAnimationFrame(() =>
              resolve(performance.now() - start)
            );
          } else {
            window.requestAnimationFrame(check);
          }
        };
        check();
      });
    }, keyOf(thread));
    await sleep(S);
  });
  const nodes = (await counters(cdp)).get("Nodes");
  report("open", { items: 2000, openMs: round(ms), nodes, ...result });
  await context.close();
};

const agents = async () => {
  const thread = await seed(ITEMS);
  const view = await openThread(thread);
  const result = await measure(view, async () => {
    for (let step = 0; step < 60; step += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: paced writes
      await mutate("devSeed:live", {
        threadId: thread.threadId,
        agents: 5,
        label: `Reading file ${step}`,
        phase: step % 3 === 0 ? "thinking" : "tool",
      });
      await sleep(200);
    }
  });
  await mutate("devSeed:live", { threadId: thread.threadId, agents: 5 });
  report("agents", { items: ITEMS, ...result });
  await view.context.close();
};

const CREW = 20;

/** A reply streams while a crew of agents is on screen, all of them moving and changing state together. */
const marks = async () => {
  const thread = await seed(ITEMS);
  const crew = (phase: "thinking" | "tool") =>
    mutate("devSeed:live", {
      threadId: thread.threadId,
      agents: CREW,
      label: phase === "tool" ? "Editing a file" : "Thinking",
      phase,
    });
  await crew("thinking");
  const view = await openThread(thread);
  await view.page
    .locator("button:has([data-mark-id])")
    .first()
    .waitFor({ timeout: 20 * S });
  await view.page.evaluate(() => {
    for (const button of document.querySelectorAll("button")) {
      if (button.getAttribute("aria-label")?.includes("in this thread")) {
        button.click();
      }
    }
  });
  await sleep(S);
  const text = await replyOf(WORDS);
  const result = await measure(view, async () => {
    let step = 0;
    const flips = setInterval(() => {
      step += 1;
      crew(step % 2 ? "tool" : "thinking");
    }, 1500);
    await stream(thread, text, { rate: 40, seconds: SECONDS });
    clearInterval(flips);
  });
  const seen = await view.page.evaluate(
    () =>
      [...document.querySelectorAll("[data-mark-id]")].filter((mark) => {
        const { bottom, top, width } = mark.getBoundingClientRect();
        return width > 0 && bottom > 0 && top < window.innerHeight;
      }).length
  );
  await mutate("devSeed:live", { threadId: thread.threadId, agents: CREW });
  report("marks", { items: ITEMS, marks: seen, ...result });
  await view.context.close();
};

const toggles = async () => {
  const thread = await seed(ITEMS);
  const view = await openThread(thread);
  const { page } = view;
  const result = await measure(view, async () => {
    for (let round_ = 0; round_ < 12; round_ += 1) {
      // The brief, the panel (its `]` shortcut), one after the other.
      // biome-ignore lint/performance/noAwaitInLoops: one interaction at a time
      await page.evaluate(() => {
        const triggers = [
          ...document.querySelectorAll<HTMLElement>(
            'ol[aria-label="Thread activity"] [aria-expanded], ol[aria-label="Thread activity"] summary'
          ),
        ].slice(-4);
        for (const trigger of triggers) {
          trigger.click();
        }
      });
      await sleep(250);
      await page.keyboard.press("]");
      await sleep(250);
    }
  });
  report("toggles", { items: ITEMS, ...result });
  await view.context.close();
};

const burst = async () => {
  const thread = await seed(ITEMS);
  const view = await openThread(thread);
  const { page } = view;
  await page.locator(COMPOSER).click();
  const result = await measure(view, async () => {
    for (let index = 0; index < 30; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one message at a time
      await page.keyboard.type(`quick note ${index}`);
      await page.keyboard.press("Enter");
      await sleep(120);
    }
    await sleep(3 * S);
  });
  const shown = await page.evaluate(
    () =>
      [...document.querySelectorAll("[data-activity-id]")].filter((row) =>
        row.textContent?.includes("quick note")
      ).length
  );
  report("burst", { items: ITEMS, shown, ...result });
  await view.context.close();
};

const tabs = async () => {
  const thread = await seed(ITEMS);
  const text = await replyOf(1000);
  const [first, second] = [await openThread(thread), await openThread(thread)];
  const [result, other] = await Promise.all([
    measure(first, async () => {
      await stream(thread, text, { rate: 7, seconds: 10 });
      await sleep(S);
    }),
    measure(second, async () => {
      await second.page.locator(COMPOSER).click();
      await second.page.keyboard.type(SENTENCE.repeat(2), { delay: 50 });
    }),
  ]);
  report("tabs", { items: ITEMS, ...result, otherP95: other.p95 });
  await first.context.close();
  await second.context.close();
};

const phone = async () => {
  const thread = await seed(ITEMS);
  const text = await replyOf(1000);
  const view = await openThread(thread, true);
  const result = await measure(view, async () => {
    await stream(thread, text, { rate: 7, seconds: 10 });
    await sleep(S);
  });
  report("phone", { items: ITEMS, ...result });
  await view.context.close();
};

/** Clicks a sidebar thread; when its header and its first messages are painted. */
const switchTo = async (key: string) => {
  const known = new Set(document.querySelectorAll("[data-activity-id]"));
  const painted = (ready: () => boolean) =>
    new Promise<number>((resolve) => {
      const check = () => {
        if (ready() || performance.now() - start > 8000) {
          // The frame after this one's paint.
          window.requestAnimationFrame(() =>
            resolve(Math.round(performance.now() - start))
          );
        } else {
          window.requestAnimationFrame(check);
        }
      };
      window.requestAnimationFrame(check);
    });
  const link = document.querySelector<HTMLElement>(
    `a[data-thread-row="${key}"]`
  );
  const title = link?.getAttribute("title") ?? "";
  const start = performance.now();
  link?.click();
  const [header, messages] = await Promise.all([
    painted(
      () => document.querySelector("h1")?.textContent?.includes(title) ?? false
    ),
    painted(() =>
      [...document.querySelectorAll("[data-activity-id]")].some(
        (row) => !known.has(row)
      )
    ),
  ]);
  return { header, messages };
};

/** Sidebar clicks between threads: first visit after a hover, then again. */
const switching = async () => {
  const view = await openThread(await seed(Math.min(ITEMS, 500)));
  const { cdp, page } = view;
  const keys = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("a[data-thread-row]")]
      .filter((row) => row.getAttribute("aria-current") !== "page")
      .slice(0, 5)
      .map((row) => row.dataset.threadRow ?? "")
  );
  const visits: { header: number; key: string; messages: number }[][] = [];
  if (env.PROFILE) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.start");
  }
  for (let pass = 0; pass < 3; pass += 1) {
    visits[pass] = [];
    for (const key of keys) {
      const row = page.locator(`a[data-thread-row="${key}"]`).first();
      // biome-ignore lint/performance/noAwaitInLoops: one switch at a time
      const box = await row.boundingBox();
      await page.mouse.move((box?.x ?? 0) + 40, (box?.y ?? 0) + 10);
      await sleep(700);
      visits[pass]?.push({ key, ...(await page.evaluate(switchTo, key)) });
      await sleep(S);
    }
  }
  if (env.PROFILE) {
    const { profile } = (await cdp.send("Profiler.stop")) as {
      profile: unknown;
    };
    writeFileSync(env.PROFILE, JSON.stringify(profile));
  }
  const middle = (rounds: typeof visits, what: "header" | "messages") =>
    median(rounds.flat().map((visit) => visit[what]));
  report("switch", {
    hoverHeaderMs: middle(visits.slice(0, 1), "header"),
    hoverMessagesMs: middle(visits.slice(0, 1), "messages"),
    againHeaderMs: middle(visits.slice(1), "header"),
    againMessagesMs: middle(visits.slice(1), "messages"),
    visits,
  });
  await view.context.close();
};

const settled = async (cdp: Cdp) => {
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const all = await counters(cdp);
  return {
    heapMb: round((all.get("JSHeapUsedSize") ?? 0) / 1e6),
    listeners: all.get("JSEventListeners"),
    nodes: all.get("Nodes"),
  };
};

/** 200 short streams that never post: what stays behind is a leak. */
const leak = async () => {
  const thread = await seed(50);
  const view = await openThread(thread);
  const text = await replyOf(20);
  const once = async () => {
    for (let part = 1; part <= 4; part += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: paced writes
      await mutate("devSeed:live", {
        threadId: thread.threadId,
        draft: text.slice(0, part * 60),
        phase: "writing",
      });
      await sleep(30);
    }
    await mutate("devSeed:live", { threadId: thread.threadId });
    await sleep(60);
  };
  for (let index = 0; index < 20; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: warm up first
    await once();
  }
  await sleep(2 * S);
  const before = await settled(view.cdp);
  for (let index = 0; index < 200; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one stream at a time
    await once();
  }
  await sleep(2 * S);
  report("leak", { before, after: await settled(view.cdp) });
  await view.context.close();
};

/** Runs in the page: time from Enter to each thing the sender waits for. */
const timeSend = async (text: string) => {
  const start = performance.now();
  const found: Record<string, number> = {};
  const tests: Record<string, () => boolean> = {
    own: () =>
      [...document.querySelectorAll('ol[aria-label="Thread activity"] > li')]
        .slice(-3)
        .some((row) => row.textContent?.includes(text)),
    thinking: () =>
      document.querySelector('[data-slot="agent-typing"]') !== null ||
      [...document.querySelectorAll("main div.h-8")].some((row) =>
        // biome-ignore lint/performance/useTopLevelRegex: this function runs in the page, without this module
        /Thinking|Looking|Reading|Writing|Working|Composing|Running|Waiting/u.test(
          row.textContent ?? ""
        )
      ),
    firstToken: () =>
      [
        ...document.querySelectorAll(
          '[data-slot="draft"], .draft-caret, [data-streaming]'
        ),
      ].some((draft) => draft.textContent !== ""),
  };
  return await new Promise<Record<string, number>>((resolve) => {
    const check = () => {
      for (const [name, test] of Object.entries(tests)) {
        if (found[name] === undefined && test()) {
          found[name] = Math.round(performance.now() - start);
        }
      }
      if (
        Object.keys(found).length === Object.keys(tests).length ||
        performance.now() - start > 10_000
      ) {
        resolve(found);
      } else {
        window.requestAnimationFrame(check);
      }
    };
    document
      .querySelector('textarea[data-slot="composer-textarea"]')
      ?.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "Enter",
        })
      );
    check();
  });
};

const approveOnce = async (thread: Thread, page: Page) => {
  await mutate("devSeed:ask", {
    threadId: thread.threadId,
    question: "Open the pull request?",
  });
  await page.waitForTimeout(S);
  return await page.evaluate(async () => {
    const buttons = [...document.querySelectorAll("button")].filter(
      (button) => button.textContent?.trim() === "Approve"
    );
    const start = performance.now();
    buttons.at(-1)?.click();
    return await new Promise<number>((resolve) => {
      const check = () => {
        const left = [...document.querySelectorAll("button")].filter(
          (button) =>
            button.textContent?.trim() === "Approve" &&
            !button.closest("[inert]")
        ).length;
        if (left === 0 || performance.now() - start > 5000) {
          resolve(Math.round(performance.now() - start));
        } else {
          window.requestAnimationFrame(check);
        }
      };
      window.requestAnimationFrame(check);
    });
  });
};

const latency = async () => {
  const thread = await seed(Math.min(ITEMS, 500));
  const view = await openThread(thread);
  const { page } = view;
  await page.evaluate(watchInput);
  await page.locator(COMPOSER).click();
  await page.keyboard.type(SENTENCE, { delay: 40 });
  const keys = await inputGaps(page);
  const sends: Record<string, number>[] = [];
  const approvals: number[] = [];
  for (let index = 0; index < 6; index += 1) {
    const text = `latency check ${index}`;
    // biome-ignore lint/performance/noAwaitInLoops: one turn at a time
    await page.locator(COMPOSER).fill(text);
    await sleep(3500);
    sends.push(await page.evaluate(timeSend, text));
    await sleep(4 * S);
  }
  for (let index = 0; index < 3; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one approval at a time
    approvals.push(await approveOnce(thread, page));
    await sleep(4 * S);
  }
  report("latency", {
    keyP50: round(quantile(keys, 0.5)),
    keyP95: round(quantile(keys, 0.95)),
    ownMs: median(sends.map(({ own }) => own)),
    thinkingMs: median(sends.map(({ thinking }) => thinking)),
    firstTokenMs: median(sends.map(({ firstToken }) => firstToken)),
    approveMs: median(approvals),
    sends,
  });
  await view.context.close();
};

const RUNS: Record<string, () => Promise<void>> = {
  open,
  switch: switching,
  stream7: () => streaming(7),
  stream40: () => streaming(40),
  scroll,
  typing,
  agents,
  marks,
  toggles,
  burst,
  tabs,
  phone,
  leak,
  latency,
};

const wanted = process.argv.slice(2);
try {
  for (const name of wanted.length > 0 ? wanted : Object.keys(RUNS)) {
    // biome-ignore lint/performance/noAwaitInLoops: runs must not overlap
    await RUNS[name]?.();
  }
} finally {
  await browser.close();
}
