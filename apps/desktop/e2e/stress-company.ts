/**
 * The company phase of the desktop stress test (stress.ts, `STRESS_ONLY=company`
 * or the last phase of a full run): a non-dev company runs many agents at
 * once on the built host.
 *
 * Setup: five orchestrators (Support, Marketing, Video Studio, Finance ops,
 * Research) with four roles each, a skill installed on half the roles (the
 * stub skills.sh catalog), a routine per orchestrator (two fire on their
 * own a minute or two in, three are run by hand).
 * Load: TASKS tasks spread over the orchestrators (some ask a person first,
 * some need an approval to start, every worker takes a while), CHATS chats
 * (half started on Home in the browser, half with an orchestrator) that get
 * more messages while their turn is still running. Meanwhile: the asks are
 * answered and the approvals given (in the browser and over the API), a
 * second window moves quickly across every page measuring how long each
 * takes to show, pages are reloaded, then the app is quit mid-run the way
 * the desktop shell quits it and started again.
 *
 * Measured into `summary.company` (and company-*.json / *.svg graphs):
 * time to show each page and its long tasks, Convex function errors and
 * OCC retries by function, host / Convex / page memory over time, agent
 * processes left after the quit, lost or duplicated messages, threads or
 * workers stuck running, and the toasts people saw.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, BrowserContext, Locator, Page } from "playwright";
import type { RunningHost } from "./lib/host.ts";
import { adminKeyOf, RESOURCES, WEB } from "./lib/host.ts";
import {
  childWith,
  processesWithArg,
  sampleProcess,
} from "./lib/proc-stats.ts";
import type { TaskMode } from "./stress-company-llm.ts";
import {
  CO_CHAT,
  coAckFor,
  coAnswer,
  coDoneText,
  coQuestion,
  coTaskBrief,
} from "./stress-company-llm.ts";

const CONVEX_URL = "http://127.0.0.1:13210";
/** Page paths with ids, folded together in the timings. */
const CONVEX_ID = /[a-z0-9]{20,}/gu;
const THREAD_KEY = /hnd-\d+/u;
/** STRESS_COMPANY_TASKS scales it down for a quick local run. */
export const TASKS = Number(process.env.STRESS_COMPANY_TASKS ?? 50);
export const CHATS = 10;
/** Extra messages sent into each chat while its turn still runs. */
const QUEUED_PER_CHAT = 3;
const ASK_EVERY = 5;
const APPROVE_EVERY = 7;
const WORK_MIN_MS = 6000;
const WORK_SPREAD_MS = 20_000;
const SAMPLE_MS = 2000;
/** Every task must end within this (after the restart). */
const SETTLE_MS = 12 * 60_000;
/** After a quiet period, no thread's lead may still be "running". */
const QUIET_MS = 15_000;
/** The desktop shell's grace before it kills the host (src-tauri lib.rs). */
const SHUTDOWN_GRACE_MS = 6000;
/** After the quit: agent processes still alive after this are orphans. */
const ORPHAN_GRACE_MS = 10_000;
/** Pages: time to show its content at most (a busy machine, many agents). */
const PAGE_SHOW_LIMIT_MS = 8000;
const NAV_ROUNDS = 3;
const MIN_MAIN_TEXT = 40;
const STEP_TIMEOUT_MS = 180_000;

const COMPANY: { icon: string; name: string; roles: string[] }[] = [
  {
    name: "Support",
    icon: "shield",
    roles: ["Ticket triager", "Refund agent", "FAQ writer", "Escalation desk"],
  },
  {
    name: "Marketing",
    icon: "rocket",
    roles: ["Copywriter", "SEO analyst", "Social scheduler", "Newsletter"],
  },
  {
    name: "Video Studio",
    icon: "radar",
    roles: ["Script writer", "Video editor", "Thumbnail maker", "Captioner"],
  },
  {
    name: "Finance ops",
    icon: "database",
    roles: ["Invoice clerk", "Expense auditor", "Payroll checker", "Reporter"],
  },
  {
    name: "Research",
    icon: "flask",
    roles: ["Market researcher", "Data analyst", "Fact checker", "Summarizer"],
  },
];

export interface CompanyEnv {
  /** Agent CLIs (the stand-in `claude`) run from here. */
  bin: string;
  bootHost: (label: string) => Promise<string>;
  browser: Browser;
  check: (ok: boolean, what: string) => void;
  consoleErrors: string[];
  dataDir: string;
  host: () => RunningHost | undefined;
  hostLog: string[];
  note: (text: string) => void;
  out: string;
  skill: { id: string; installs: number; name: string };
  step: (text: string) => void;
  summary: Record<string, unknown>;
  watchConsole: (page: Page, label: string) => void;
}

// ---- Convex over HTTP, as the signed-in person --------------------------------
const tokenOf = async (context: BrowserContext): Promise<string> => {
  const cookies = await context.cookies(WEB);
  const header = cookies
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
  const response = await fetch(`${WEB}/api/auth/convex/token`, {
    headers: { cookie: header },
  });
  const body = (await response.json().catch(() => ({}))) as {
    token?: string;
  };
  if (body.token) {
    return body.token;
  }
  const jwt = cookies.find((cookie) => cookie.name.endsWith("convex_jwt"));
  if (!jwt) {
    throw new Error(`no Convex token (${response.status})`);
  }
  return jwt.value;
};

type Kind = "action" | "mutation" | "query";

const makeApi = (context: BrowserContext) => {
  let token = "";
  let tokenAt = 0;
  const TOKEN_TTL_MS = 60_000;
  return async <T>(kind: Kind, path: string, args: unknown): Promise<T> => {
    if (!token || Date.now() - tokenAt > TOKEN_TTL_MS) {
      token = await tokenOf(context);
      tokenAt = Date.now();
    }
    const response = await fetch(`${CONVEX_URL}/api/${kind}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ path, args, format: "json" }),
    });
    const body = (await response.json()) as {
      errorMessage?: string;
      status: string;
      value?: T;
    };
    if (body.status !== "success") {
      throw new Error(`${path}: ${body.errorMessage ?? response.status}`);
    }
    return body.value as T;
  };
};
type Api = ReturnType<typeof makeApi>;

/** Every row of `table` (admin key), page by page. */
const allRows = async (
  dataDir: string,
  table: string
): Promise<Record<string, unknown>[]> => {
  const adminKey = adminKeyOf(dataDir);
  const rows: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  let done = false;
  while (!done) {
    // biome-ignore lint/performance/noAwaitInLoops: pages come one after the other.
    const response = await fetch(`${CONVEX_URL}/api/query`, {
      method: "POST",
      headers: {
        Authorization: `Convex ${adminKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        path: "_system/cli/tableData",
        format: "json",
        args: {
          table,
          order: "asc",
          paginationOpts: { cursor, numItems: 1000 },
        },
      }),
    });
    const body = (await response.json()) as {
      value?: {
        continueCursor: string;
        isDone: boolean;
        page: Record<string, unknown>[];
      };
    };
    rows.push(...(body.value?.page ?? []));
    done = !body.value || body.value.isDone;
    cursor = body.value?.continueCursor ?? null;
  }
  return rows;
};

// ---- measurements --------------------------------------------------------------
interface Sample {
  agents: number;
  convexMB: number;
  hostMB: number;
  pageHeapMB: number;
  t: number;
}

/** Samples host, Convex, agent processes and a page's JS heap until stopped. */
const sampleResources = (env: CompanyEnv, page: () => Page | undefined) => {
  const samples: Sample[] = [];
  const started = Date.now();
  const timer = setInterval(async () => {
    const pid = env.host()?.process.pid;
    const convex = pid ? childWith(pid, "convex-local-backend") : undefined;
    const heap = await page()
      ?.evaluate(
        () =>
          (performance as unknown as { memory?: { usedJSHeapSize: number } })
            .memory?.usedJSHeapSize ?? 0
      )
      .catch(() => 0);
    samples.push({
      t: Math.round((Date.now() - started) / 1000),
      hostMB: pid ? (sampleProcess(pid)?.rssMB ?? 0) : 0,
      convexMB: convex ? (sampleProcess(convex)?.rssMB ?? 0) : 0,
      pageHeapMB: Math.round((heap ?? 0) / 1024 / 1024),
      agents: processesWithArg(env.bin).length,
    });
  }, SAMPLE_MS);
  return {
    samples,
    stop: () => clearInterval(timer),
  };
};

/** Toasts people see, from every page of `context` (also after reloads). */
const watchToasts = async (context: BrowserContext, toasts: string[]) => {
  await context.exposeBinding("__companyToast", (_source, text: string) => {
    toasts.push(text);
  });
  await context.addInitScript(() => {
    const seen = new WeakSet<Node>();
    const report = (node: Element) => {
      if (seen.has(node)) {
        return;
      }
      seen.add(node);
      // Its text lands a moment after the element.
      setTimeout(() => {
        (
          window as unknown as { __companyToast: (text: string) => void }
        ).__companyToast(
          `${location.pathname}: ${(node.textContent ?? "").slice(0, 200)}`
        );
      }, 200);
    };
    const scan = (node: Node) => {
      if (!(node instanceof Element)) {
        return;
      }
      if (node.matches("[data-sonner-toast]")) {
        report(node);
      }
      for (const toast of node.querySelectorAll("[data-sonner-toast]")) {
        report(toast);
      }
    };
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          scan(node);
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
};

/** A failed call: `[CONVEX M(fn)] <message>` (no level) or an [ERROR] line. */
const FAILED_LINE =
  /\[CONVEX [QMAH]\((?<fn>[^)]+)\)\] (?:\[ERROR\] )?(?<message>(?!\[).*)$/u;
const CLIENT_GONE = /Client disconnected/u;
const OCC_RETRY =
  /Optimistic concurrency control failed \(Documents read from or written to the "(?<table>\w+)" table.*retrying Udf\((?<fn>[^)]+)\)/u;

const countBy = (counts: Record<string, number>, key: string) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

const top = (counts: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
  );

/** Failed calls by function, and OCC retries by table and function. */
const functionErrors = (out: string, hostLog: string) => {
  let text = "";
  try {
    text = readFileSync(join(out, "functions.log"), "utf8");
  } catch {
    // No log streamed.
  }
  const failed: Record<string, number> = {};
  let clientGone = 0;
  for (const line of text.split("\n")) {
    const match = FAILED_LINE.exec(line)?.groups;
    if (!match?.fn) {
      continue;
    }
    if (CLIENT_GONE.test(match.message ?? "")) {
      clientGone += 1;
      continue;
    }
    countBy(failed, `${match.fn}: ${(match.message ?? "").slice(0, 90)}`);
  }
  const occ: Record<string, number> = {};
  for (const line of hostLog.split("\n")) {
    const match = OCC_RETRY.exec(line)?.groups;
    if (match) {
      countBy(occ, `${match.table} <- ${match.fn}`);
    }
  }
  return {
    errors: Object.values(failed).reduce((sum, count) => sum + count, 0),
    failed: top(failed),
    callbacksClientGone: clientGone,
    occRetries: Object.values(occ).reduce((sum, count) => sum + count, 0),
    occ: top(occ),
  };
};

// ---- page timings ----------------------------------------------------------------
interface PageTiming {
  longTaskMs: number;
  maxLongTaskMs: number;
  path: string;
  showMs: number;
}

/**
 * Opens `path` with a client-side navigation when the app is up (what a
 * click does) and measures until its main area shows content and nothing
 * in it is loading (`aria-busy`), plus the long tasks meanwhile.
 */
const timePage = async (page: Page, path: string): Promise<PageTiming> => {
  await page.evaluate(() => {
    const record = { totalMs: 0, maxMs: 0 };
    Object.assign(window, { __navLong: record });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        record.totalMs += entry.duration;
        record.maxMs = Math.max(record.maxMs, entry.duration);
      }
    }).observe({ type: "longtask", buffered: false });
  });
  const started = Date.now();
  await page.evaluate((target) => {
    // A router navigation, like a sidebar click (no full reload).
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await page
    .waitForFunction(
      (min) => {
        const main = document.querySelector("main") ?? document.body;
        const busy = main.querySelector("[aria-busy='true']");
        return !busy && (main.textContent ?? "").trim().length > min;
      },
      MIN_MAIN_TEXT,
      { timeout: 30_000, polling: 50 }
    )
    .catch(() => undefined);
  const showMs = Date.now() - started;
  const long = await page
    .evaluate(
      () =>
        (window as unknown as { __navLong: { maxMs: number; totalMs: number } })
          .__navLong
    )
    .catch(() => ({ totalMs: 0, maxMs: 0 }));
  return {
    path,
    showMs,
    longTaskMs: Math.round(long.totalMs),
    maxLongTaskMs: Math.round(long.maxMs),
  };
};

// ---- graphs ------------------------------------------------------------------------
const SERIES: { color: string; key: keyof Sample; label: string }[] = [
  { key: "hostMB", label: "Host RSS (MB)", color: "#2a78d6" },
  { key: "convexMB", label: "Convex RSS (MB)", color: "#c2410c" },
  { key: "pageHeapMB", label: "Page JS heap (MB)", color: "#15803d" },
  { key: "agents", label: "Agent processes", color: "#7c3aed" },
];

/** A small multiple per series: memory and agents over the run. */
const memorySvg = (
  samples: Sample[],
  marks: { label: string; t: number }[]
) => {
  const width = 720;
  const rowHeight = 120;
  const pad = { left: 56, right: 16, top: 28, bottom: 24 };
  const maxT = Math.max(1, ...samples.map((sample) => sample.t));
  const x = (t: number) =>
    pad.left + (t / maxT) * (width - pad.left - pad.right);
  const rows = SERIES.map((series, index) => {
    const rowTop = index * rowHeight + pad.top;
    const height = rowHeight - pad.top - 8;
    const values = samples.map((sample) => Number(sample[series.key]));
    const max = Math.max(1, ...values);
    const y = (value: number) => rowTop + height - (value / max) * height;
    const points = samples
      .map(
        (sample) =>
          `${x(sample.t).toFixed(1)},${y(Number(sample[series.key])).toFixed(1)}`
      )
      .join(" ");
    const peak = Math.max(0, ...values);
    return `<g>
  <text x="${pad.left}" y="${rowTop - 8}" font-size="12" fill="#333">${series.label}: peak ${peak}, end ${values.at(-1) ?? 0}</text>
  <line x1="${pad.left}" x2="${width - pad.right}" y1="${rowTop + height}" y2="${rowTop + height}" stroke="#ddd"/>
  <text x="${pad.left - 6}" y="${rowTop + 4}" font-size="10" fill="#777" text-anchor="end">${max}</text>
  <text x="${pad.left - 6}" y="${rowTop + height}" font-size="10" fill="#777" text-anchor="end">0</text>
  <polyline points="${points}" fill="none" stroke="${series.color}" stroke-width="1.5"/>
</g>`;
  });
  const total = SERIES.length * rowHeight + pad.bottom;
  const markLines = marks
    .map(
      (mark) =>
        `<line x1="${x(mark.t)}" x2="${x(mark.t)}" y1="${pad.top - 4}" y2="${total - pad.bottom}" stroke="#999" stroke-dasharray="3 3"/><text x="${x(mark.t) + 3}" y="${total - 8}" font-size="10" fill="#555">${mark.label}</text>`
    )
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${total}" font-family="system-ui, sans-serif">
<rect width="100%" height="100%" fill="#fff"/>
${rows.join("\n")}
${markLines}
<text x="${width - pad.right}" y="${total - 8}" font-size="10" fill="#777" text-anchor="end">seconds</text>
</svg>`;
};

/** Bars: time to show each page (median of the rounds). */
const pagesSvg = (timings: Record<string, number>) => {
  const entries = Object.entries(timings).sort((a, b) => b[1] - a[1]);
  const width = 720;
  const bar = 22;
  const left = 200;
  const max = Math.max(PAGE_SHOW_LIMIT_MS / 4, ...entries.map(([, ms]) => ms));
  const rows = entries
    .map(([path, ms], index) => {
      const y = 20 + index * (bar + 6);
      const length = (ms / max) * (width - left - 80);
      return `<text x="${left - 8}" y="${y + 15}" font-size="12" text-anchor="end" fill="#333">${path}</text>
<rect x="${left}" y="${y}" width="${length.toFixed(1)}" height="${bar}" fill="#2a78d6" rx="2"/>
<text x="${left + length + 6}" y="${y + 15}" font-size="12" fill="#333">${ms} ms</text>`;
    })
    .join("\n");
  const height = 30 + entries.length * (bar + 6);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="system-ui, sans-serif">
<rect width="100%" height="100%" fill="#fff"/>
${rows}
</svg>`;
};

// ---- the run --------------------------------------------------------------------------
interface Team {
  id: string;
  name: string;
  roles: { id: string; slug: string }[];
}

const setUpCompany = async (api: Api, env: CompanyEnv): Promise<Team[]> => {
  const teams: Team[] = [];
  for (const unit of COMPANY) {
    // biome-ignore lint/performance/noAwaitInLoops: an admin sets them up one by one.
    const made = await api<{ id: string; slug: string }>(
      "mutation",
      "orchestrators:create",
      {
        name: unit.name,
        icon: unit.icon,
        charter: `Runs ${unit.name.toLowerCase()} work for the company.`,
        scope: [unit.name.toLowerCase()],
        copyRoleIds: [],
      }
    );
    const roles = await Promise.all(
      unit.roles.map((name) =>
        api<{ id: string; slug: string }>("mutation", "agentRoles:create", {
          orchestratorId: made.id,
          name,
          purpose: `${name} for ${unit.name}.`,
          instructions: `You are the ${name.toLowerCase()} of ${unit.name}. Do the work and report.`,
          harnessId: "claude-code",
          modelId: "claude-sonnet-5-5",
          integrationIds: [],
          permission: "edit-code",
          askFirst: ["sending anything to a client"],
        })
      )
    );
    teams.push({ id: made.id, name: unit.name, roles });
  }
  env.note(
    `set up ${teams.length} orchestrators, ${teams.flatMap((team) => team.roles).length} roles`
  );
  return teams;
};

const installSkills = async (api: Api, env: CompanyEnv, teams: Team[]) => {
  const targets = teams.flatMap((team) =>
    team.roles
      .filter((_, index) => index % 2 === 0)
      .map((role) => ({ kind: "role" as const, id: role.id }))
  );
  const started = Date.now();
  try {
    await api("action", "skills:setTargets", {
      skillId: env.skill.id,
      name: env.skill.name,
      installs: env.skill.installs,
      targets,
    });
    env.check(true, `skills: installed on ${targets.length} roles`);
  } catch (error) {
    env.check(false, `skills: install failed (${String(error).slice(0, 200)})`);
  }
  return Date.now() - started;
};

const makeRoutines = async (api: Api, env: CompanyEnv, teams: Team[]) => {
  const now = new Date();
  const ids: string[] = [];
  for (const [index, team] of teams.entries()) {
    const fireSoon = index < 2;
    const minute = (now.getUTCMinutes() + 2 + index) % 60;
    // biome-ignore lint/performance/noAwaitInLoops: one at a time, like a person.
    const { routineId } = await api<{ routineId: string }>(
      "mutation",
      "routines:create",
      {
        name: `${team.name} daily digest`,
        prompt: coTaskBrief(
          `co-r${index}`,
          team.roles[0]?.slug ?? "fixer",
          "plain",
          WORK_MIN_MS
        ),
        orchestratorId: team.id,
        permissionMode: "bypassPermissions",
        schedule: fireSoon
          ? { kind: "hourly", minute }
          : { kind: "daily", hour: 3, minute: 17 },
        timezone: "UTC",
      }
    );
    ids.push(routineId);
  }
  env.note(`routines: ${ids.length} (2 fire on their own within ~4 min)`);
  return ids;
};

interface Planned {
  id: string;
  /** Its page: /threads/<key> (hnd-12). */
  key?: string;
  mode: TaskMode;
  threadId?: string;
}

const taskPath = (task: Planned) => `/threads/${task.key?.toLowerCase()}`;

const startTasks = async (
  api: Api,
  env: CompanyEnv,
  teams: Team[]
): Promise<Planned[]> => {
  const planned: Planned[] = Array.from({ length: TASKS }, (_, index) => {
    let mode: TaskMode = "plain";
    if (index % ASK_EVERY === 2) {
      mode = "ask";
    } else if (index % APPROVE_EVERY === 3) {
      mode = "approve";
    }
    return { id: `co-t${index + 1}`, mode };
  });
  // Many people, at once: in parallel batches.
  const BATCH = 10;
  for (let start = 0; start < planned.length; start += BATCH) {
    // biome-ignore lint/performance/noAwaitInLoops: batches, each in parallel.
    await Promise.all(
      planned.slice(start, start + BATCH).map(async (task, offset) => {
        const index = start + offset;
        const team = teams[index % teams.length];
        const role = team?.roles[Math.floor(index / teams.length) % 4];
        const work = WORK_MIN_MS + ((index * 7919) % WORK_SPREAD_MS);
        try {
          // As the web app does (lib/create-thread.ts): the number first,
          // in its own small transaction, then the task.
          const { number } = await api<{ number: number }>(
            "mutation",
            "threadNumbers:reserve",
            {}
          );
          const created = await api<{ key: string; threadId: string }>(
            "mutation",
            "threads:create",
            {
              number,
              title: `${team?.name} job ${index + 1}`,
              brief: coTaskBrief(
                task.id,
                role?.slug ?? "fixer",
                task.mode,
                work
              ),
              repositoryId: null,
              orchestratorId: team?.id,
              permissionMode:
                task.mode === "approve" ? "default" : "bypassPermissions",
            }
          );
          task.threadId = created.threadId;
          task.key = created.key;
        } catch (error) {
          env.check(
            false,
            `${task.id}: create failed (${String(error).slice(0, 200)})`
          );
        }
      })
    );
  }
  return planned;
};

const composer = (page: Page) => page.getByLabel("Message Handoff");

interface ChatPlan {
  /** Marker ids, in the order sent. */
  ids: string[];
  /** Empty when the chat could not start. */
  url: string;
}

/** Times Enter left the text in a composer (nothing sent), by composer. */
const enterIgnored: Record<string, number> = {};
const SENT_WAIT_MS = 5000;
const SEND_TRIES = 3;

/**
 * Types `text` and sends it with Enter like a person, who sees the text
 * still in the box when Enter did nothing and presses it again. True once
 * the box emptied (sent).
 */
const typeAndSend = async (box: Locator, text: string, what: string) => {
  await box.fill(text);
  for (let attempt = 1; attempt <= SEND_TRIES; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: a person tries again after looking.
    await box.press("Enter");
    const sent = await box
      .page()
      .waitForFunction(
        (element) => (element as HTMLTextAreaElement).value === "",
        await box.elementHandle(),
        { timeout: SENT_WAIT_MS }
      )
      .then(() => true)
      .catch(() => false);
    if (sent) {
      return true;
    }
    enterIgnored[what] = (enterIgnored[what] ?? 0) + 1;
  }
  return false;
};

const MESSAGES_LAND_MS = 20_000;

/**
 * Waits until messages with these bodies are in the database. A composer
 * empties at once; a page left (reloaded, closed) while its sends are still
 * on their way loses them, so the test waits like a person who sees them in
 * the thread.
 */
const messagesLanded = async (dataDir: string, bodies: string[]) => {
  const until = Date.now() + MESSAGES_LAND_MS;
  while (Date.now() < until) {
    // biome-ignore lint/performance/noAwaitInLoops: polling a few rows.
    const rows = await allRows(dataDir, "threadActivities").catch(
      (): Record<string, unknown>[] => []
    );
    const stored = new Set(
      rows.filter((row) => row.type === "message").map((row) => row.body)
    );
    if (bodies.every((body) => stored.has(body))) {
      return true;
    }
    await new Promise((done) => setTimeout(done, 1000));
  }
  return false;
};

/** Opens `url`; a busy host may drop a request, so try again (counted). */
const pageLoadFailures: string[] = [];
const openPage = async (page: Page, url: string) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: a retry after a failure.
      await page.goto(url);
      return;
    } catch (error) {
      pageLoadFailures.push(
        `${new URL(url).pathname}: ${String(error).split("\n")[0]}`
      );
      if (attempt >= 3) {
        throw error;
      }
      await page.waitForTimeout(2000).catch(() => undefined);
    }
  }
};

/** Messages `index`'s chat gets: the first, then more while its turn runs. */
const chatTexts = (index: number) =>
  Array.from({ length: QUEUED_PER_CHAT + 1 }, (_, number) => ({
    id: `co-c${index}m${number}`,
    text:
      number === 0
        ? `${CO_CHAT} ⟦S:co-c${index}m0⟧ quick question`
        : `${CO_CHAT} ⟦S:co-c${index}m${number}⟧ and one more thing (${number})`,
  }));

const QUEUE_GAP_MS = 300;

/**
 * A chat on Home in the one window people have, and more messages typed
 * while its first turn still runs (it "thinks" CHAT_THINK_MS).
 */
const browserChat = async (
  page: Page,
  index: number,
  dataDir: string
): Promise<ChatPlan> => {
  const [first, ...more] = chatTexts(index);
  await openPage(page, `${WEB}/dashboard`);
  await composer(page).waitFor({ timeout: 60_000 });
  await composer(page).fill(first?.text ?? "");
  await composer(page).press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  for (const message of more) {
    // biome-ignore lint/performance/noAwaitInLoops: a person types one after the other.
    const sent = await typeAndSend(composer(page), message.text, "chat");
    if (!sent) {
      throw new Error(`${message.id} stayed in the composer`);
    }
    await page.waitForTimeout(QUEUE_GAP_MS);
  }
  if (
    !(await messagesLanded(
      dataDir,
      chatTexts(index).map((each) => each.text)
    ))
  ) {
    throw new Error(`chat ${index}: a sent message never reached the backend`);
  }
  return { ids: chatTexts(index).map((each) => each.id), url: page.url() };
};

/** A chat with an orchestrator (its Chat button), messages sent quickly. */
const apiChat = async (
  api: Api,
  index: number,
  team: Team | undefined
): Promise<ChatPlan> => {
  const [first, ...more] = chatTexts(index);
  const { chatId } = await api<{ chatId: string }>("mutation", "chats:create", {
    text: first?.text ?? "",
    talkTo: { kind: "orchestrator", orchestratorId: team?.id },
  });
  for (const message of more) {
    // biome-ignore lint/performance/noAwaitInLoops: one after the other, like a person.
    await api("mutation", "chats:send", { chatId, text: message.text });
    await new Promise((done) => setTimeout(done, QUEUE_GAP_MS));
  }
  return {
    ids: chatTexts(index).map((each) => each.id),
    url: `${WEB}/chat/${chatId}`,
  };
};

/** Half the chats in the browser (Home), half with an orchestrator over the API. */
const startChats = async (
  api: Api,
  env: CompanyEnv,
  page: Page,
  teams: Team[]
): Promise<ChatPlan[]> => {
  const browserChats = CHATS / 2;
  const viaApi = Promise.all(
    Array.from({ length: CHATS - browserChats }, (_, offset) => {
      const index = browserChats + offset;
      return apiChat(api, index, teams[index % teams.length]).catch(
        (error): ChatPlan => {
          env.check(false, `chat ${index}: ${String(error).split("\n")[0]}`);
          return { ids: [], url: "" };
        }
      );
    })
  );
  const inBrowser: ChatPlan[] = [];
  for (let index = 0; index < browserChats; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one window, one chat at a time.
    const plan = await browserChat(page, index, env.dataDir).catch(
      (error): ChatPlan => {
        env.check(false, `chat ${index}: ${String(error).split("\n")[0]}`);
        return { ids: [], url: "" };
      }
    );
    inBrowser.push(plan);
  }
  return [...inBrowser, ...(await viaApi)];
};

type Row = Record<string, unknown>;

const APPROVE_BUTTON = /^Approve$/u;
/** Asks and approvals answered in the browser; the rest over the API. */
const UI_ANSWERS = 2;

interface People {
  answered: Set<string>;
  api: Api;
  approved: Set<string>;
  byThread: Map<string, Planned>;
  env: CompanyEnv;
  page: Page;
  ui: { answers: number; approvals: number };
}

/** Replies to a task's question (request_human), once. */
const answerAsk = async (people: People, task: Planned) => {
  people.answered.add(task.id);
  if (people.ui.answers < UI_ANSWERS) {
    people.ui.answers += 1;
    const { page } = people;
    const typed = await (async () => {
      await page.goto(`${WEB}${taskPath(task)}`);
      const box = page.getByLabel("Message the task");
      await box.waitFor({ timeout: 60_000 });
      return await typeAndSend(box, coAnswer(task.id), "task");
    })().catch(() => false);
    // The box empties at once; the answer counts once the backend has it
    // (leaving the page while it is still on its way loses it).
    const landed =
      typed && (await messagesLanded(people.env.dataDir, [coAnswer(task.id)]));
    people.env.check(typed, `${task.id}: answered in the browser`);
    people.env.check(
      landed || !typed,
      `${task.id}: the answer typed in the browser reached the backend`
    );
    if (landed) {
      return;
    }
    await page
      .screenshot({ path: join(people.env.out, `co-answer-${task.id}.png`) })
      .catch(() => 0);
  }
  await people
    .api("mutation", "threads:sendMessage", {
      threadId: task.threadId,
      body: coAnswer(task.id),
    })
    .catch((error) =>
      people.env.check(false, `${task.id}: answer failed (${String(error)})`)
    );
};

const ANSWER_LANDS_MS = 20_000;

/** True once the approval `row` is no longer pending in the database. */
const approvalAnswered = async (people: People, row: Row) => {
  const until = Date.now() + ANSWER_LANDS_MS;
  while (Date.now() < until) {
    // biome-ignore lint/performance/noAwaitInLoops: polling one row.
    const rows = await allRows(people.env.dataDir, "threadActivities").catch(
      (): Row[] => []
    );
    const now = rows.find((each) => each._id === row._id);
    if (now && now.state !== "pending") {
      return true;
    }
    await new Promise((done) => setTimeout(done, 1000));
  }
  return false;
};

/** Says yes to a pending approval, once. */
const approve = async (people: People, task: Planned, row: Row) => {
  people.approved.add(String(row._id));
  if (people.ui.approvals < UI_ANSWERS) {
    people.ui.approvals += 1;
    const { page } = people;
    await page.goto(`${WEB}${taskPath(task)}`).catch(() => undefined);
    const clicked = await page
      .getByRole("button", { name: APPROVE_BUTTON })
      .first()
      .click({ timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    // The card flips at once; the answer counts once the backend has it.
    const landed = clicked && (await approvalAnswered(people, row));
    people.env.check(landed, `${task.id}: approved in the browser`);
    await page
      .screenshot({ path: join(people.env.out, `co-approve-${task.id}.png`) })
      .catch(() => 0);
    if (landed) {
      return;
    }
  }
  await people
    .api("mutation", "threads:resolveApproval", {
      activityId: row._id,
      approve: true,
    })
    .catch((error) =>
      people.env.check(false, `${task.id}: approve failed (${String(error)})`)
    );
};

/** One pass over the timeline: answers what people owe. */
const answerOwed = async (people: People) => {
  const activities = await allRows(
    people.env.dataDir,
    "threadActivities"
  ).catch((): Row[] => []);
  for (const row of activities) {
    const task = people.byThread.get(String(row.threadId));
    if (!task) {
      continue;
    }
    const asked =
      row.type === "message" &&
      String(row.body ?? "").includes(coQuestion(task.id));
    if (asked && !people.answered.has(task.id)) {
      // biome-ignore lint/performance/noAwaitInLoops: a person answers one at a time.
      await answerAsk(people, task);
    }
    const pending =
      row.type === "approval" &&
      row.state === "pending" &&
      !people.approved.has(String(row._id));
    if (pending) {
      await approve(people, task, row);
    }
  }
};

/** Answers people owe (asks and approvals) until `stop()`. */
const answerPeopleLoop = (
  api: Api,
  env: CompanyEnv,
  context: BrowserContext,
  planned: Planned[],
  seen: { answered: Set<string>; approved: Set<string> }
) => {
  let running = true;
  const loop = async () => {
    const page = await context.newPage();
    env.watchConsole(page, "co-people");
    const people: People = {
      ...seen,
      api,
      byThread: new Map(
        planned.flatMap((task) =>
          task.threadId ? [[task.threadId, task] as const] : []
        )
      ),
      env,
      page,
      ui: { answers: 0, approvals: 0 },
    };
    while (running) {
      // biome-ignore lint/performance/noAwaitInLoops: polling the database.
      await answerOwed(people).catch((error) => {
        env.note(`people: ${String(error).split("\n")[0]}`);
      });
      await page.waitForTimeout(2000).catch(() => undefined);
    }
    await page.close().catch(() => undefined);
  };
  const done = loop().catch((error) => {
    env.note(`people loop: ${String(error).split("\n")[0]}`);
  });
  return {
    stop: async () => {
      running = false;
      await done;
    },
  };
};

const PAGES = [
  "/dashboard",
  "/threads",
  "/my-threads",
  "/inbox",
  "/orchestrators",
  "/agents",
  "/routines",
  "/skills",
  "/sessions",
];

/** A second window moving across every page, timing each. */
const navigateAll = async (
  page: Page,
  extra: string[]
): Promise<PageTiming[]> => {
  const timings: PageTiming[] = [];
  for (let round = 0; round < NAV_ROUNDS; round += 1) {
    for (const path of [...PAGES, ...extra]) {
      // biome-ignore lint/performance/noAwaitInLoops: one page at a time, like a person.
      timings.push(await timePage(page, path));
    }
  }
  return timings;
};

/** Queries timed over HTTP while the second window walks the pages. */
const PROBE_QUERIES: { args: unknown; path: string }[] = [
  {
    path: "inbox:list",
    args: { filter: "open", paginationOpts: { numItems: 30, cursor: null } },
  },
  { path: "inbox:counts", args: {} },
  { path: "threads:list", args: {} },
  { path: "nav:counts", args: {} },
];
const PROBE_EVERY_MS = 1000;

/**
 * Times each probe query (queue + run, over HTTP) until `stop` resolves, to
 * tell a slow query from a slow page: the page waits on the same query
 * through its live subscription.
 */
const probeQueries = async (api: Api, stop: Promise<unknown>) => {
  const times: Record<string, number[]> = {};
  let done = false;
  stop.finally(() => {
    done = true;
  });
  while (!done) {
    // biome-ignore lint/performance/noAwaitInLoops: one round at a time.
    await Promise.all(
      PROBE_QUERIES.map(async ({ path, args }) => {
        const started = Date.now();
        try {
          await api("query", path, args);
          times[path] = [...(times[path] ?? []), Date.now() - started];
        } catch {
          // A probe failing is not what this measures.
        }
      })
    );
    await new Promise((resolve) => setTimeout(resolve, PROBE_EVERY_MS));
  }
  return times;
};

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/** The desktop shell's quit: "shutdown" on stdin, a kill after the grace. */
const quitLikeTheShell = async (env: CompanyEnv) => {
  const running = env.host();
  if (!running) {
    return { exitMs: -1, killed: false };
  }
  const started = Date.now();
  running.process.stdin.write("shutdown\n");
  const exited = await Promise.race([
    running.exited.then(() => true),
    new Promise<boolean>((done) => {
      setTimeout(() => done(false), SHUTDOWN_GRACE_MS);
    }),
  ]);
  if (!exited) {
    running.process.kill("SIGKILL");
    await running.exited;
  }
  return { exitMs: Date.now() - started, killed: !exited };
};

const waitFor = async (
  page: Page,
  test: () => Promise<boolean>,
  timeout: number
): Promise<boolean> => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling.
    if (await test().catch(() => false)) {
      return true;
    }
    await page.waitForTimeout(3000);
  }
  return false;
};

const TERMINAL_THREAD = new Set(["done", "failed", "cancelled"]);
const LIVE_SESSION = new Set(["starting", "running"]);

/** How many of `marker` the stored messages hold. */
const countIn = (bodies: string[], needle: string) =>
  bodies.filter((body) => body.includes(needle)).length;

const verifyMessages = async (
  env: CompanyEnv,
  chats: ChatPlan[],
  planned: Planned[]
) => {
  const activities = await allRows(env.dataDir, "threadActivities");
  const bodies = activities
    .filter((row) => row.type === "message")
    .map((row) => String(row.body ?? ""));
  const tally = { lost: 0, duplicated: 0, problems: [] as string[] };
  /** `counts` of something that should be there exactly once each. */
  const once = (what: string, counts: number[]) => {
    if (counts.every((count) => count === 1)) {
      return;
    }
    if (counts.some((count) => count === 0)) {
      tally.lost += 1;
    } else {
      tally.duplicated += 1;
    }
    tally.problems.push(`${what}: ${counts.join("/")}x`);
  };
  for (const id of chats.flatMap((chat) => chat.ids)) {
    const sent = bodies.filter(
      (body) => body.includes(`⟦S:${id}⟧`) && !body.includes("ACK ")
    ).length;
    once(`${id} sent/answered`, [sent, countIn(bodies, coAckFor(id))]);
  }
  // A task whose create failed is counted there, not here.
  for (const task of planned.filter((each) => each.threadId)) {
    const counts = [countIn(bodies, coDoneText(task.id))];
    if (task.mode === "ask") {
      counts.push(
        countIn(bodies, coQuestion(task.id)),
        countIn(bodies, coAnswer(task.id))
      );
    }
    once(`${task.id} (${task.mode}) done/asked/answered`, counts);
  }
  return { ...tally, problems: tally.problems.slice(0, 40) };
};

const stuckState = async (env: CompanyEnv, threadIds: Set<string>) => {
  const threads = (await allRows(env.dataDir, "threads")).filter((row) =>
    threadIds.has(String(row._id))
  );
  const leadRunning = threads.filter(
    (row) => (row.orchestrator as { running?: boolean } | undefined)?.running
  );
  const notEnded = threads.filter(
    (row) => !TERMINAL_THREAD.has(String(row.status))
  );
  const sessions = (await allRows(env.dataDir, "sessions")).filter(
    (row) =>
      threadIds.has(String(row.threadId)) && LIVE_SESSION.has(String(row.state))
  );
  const statuses: Partial<Record<string, number>> = {};
  for (const row of threads) {
    statuses[String(row.status)] = (statuses[String(row.status)] ?? 0) + 1;
  }
  return {
    statuses,
    leadRunning: leadRunning.map((row) => String(row.title)).slice(0, 20),
    notEnded: notEnded
      .map((row) => `${String(row.title)} (${String(row.status)})`)
      .slice(0, 20),
    liveSessions: sessions.length,
  };
};

/** Signs a fresh browser context in with the host's open URL. */
const signIn = async (browser: Browser, openUrl: string) => {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  });
  const page = await context.newPage();
  await page.goto(openUrl);
  await page.waitForURL((url) => !url.pathname.includes("sign-in"), {
    timeout: STEP_TIMEOUT_MS,
  });
  return { context, page };
};

export const runCompany = async (
  env: CompanyEnv,
  startContext: BrowserContext,
  main: Page
) => {
  const { check, note, step, out } = env;
  const toasts: string[] = [];
  await watchToasts(startContext, toasts);
  let api = makeApi(startContext);
  let context = startContext;
  const marks: { label: string; t: number }[] = [];
  const t0 = Date.now();
  const mark = (label: string) =>
    marks.push({ label, t: Math.round((Date.now() - t0) / 1000) });
  let watched: Page | undefined = main;
  const sampler = sampleResources(env, () => watched);

  step("company: 5 orchestrators, 20 roles, skills, routines");
  const setupStarted = Date.now();
  const teams = await setUpCompany(api, env);
  const skillMs = await installSkills(api, env, teams);
  const routineIds = await makeRoutines(api, env, teams);
  const setupMs = Date.now() - setupStarted;
  mark("setup");

  step(`company: ${TASKS} tasks and ${CHATS} chats at once`);
  const loadStarted = Date.now();
  const [planned, chats] = await Promise.all([
    startTasks(api, env, teams),
    startChats(api, env, main, teams),
  ]);
  const routineRuns = await Promise.all(
    routineIds.slice(2).map((routineId) =>
      api<{ threadId: string }>("mutation", "routines:runNow", { routineId })
        .then((run) => run.threadId)
        .catch((error) => {
          check(
            false,
            `routine run now failed (${String(error).slice(0, 160)})`
          );
          return "";
        })
    )
  );
  const createMs = Date.now() - loadStarted;
  note(`created in ${createMs} ms`);
  mark("load");
  const seen = { answered: new Set<string>(), approved: new Set<string>() };
  const people = answerPeopleLoop(api, env, context, planned, seen);

  step("company: a second window across every page while it runs");
  const nav = await context.newPage();
  env.watchConsole(nav, "co-nav");
  watched = nav;
  await openPage(nav, `${WEB}/dashboard`);
  await composer(nav).waitFor({ timeout: 60_000 });
  const [firstTeam] = teams;
  const extra = [
    `/orchestrators/${firstTeam?.id ?? ""}`,
    `/agents/${firstTeam?.roles[0]?.slug ?? ""}`,
    ...(planned[0]?.key ? [taskPath(planned[0])] : []),
    ...(chats[5]?.url ? [new URL(chats[5].url).pathname] : []),
  ];
  const walking = navigateAll(nav, extra);
  const probing = probeQueries(api, walking);
  const navBefore = await walking;
  const probes = await probing;
  mark("nav");
  await nav
    .screenshot({ path: join(out, "co-10-board-busy.png") })
    .catch(() => 0);
  await nav.goto(`${WEB}/threads`);
  await nav.waitForTimeout(2000);
  await nav
    .screenshot({ path: join(out, "co-11-threads-busy.png") })
    .catch(() => 0);

  step("company: reload pages mid-run");
  await main.reload().catch(() => undefined);
  await nav.reload();
  mark("reload");

  // Let about half the work land, then quit like the desktop app does.
  const allThreadIds = new Set([
    ...planned.flatMap((task) => (task.threadId ? [task.threadId] : [])),
    ...chats.flatMap((chat) =>
      chat.url === "" ? [] : [chat.url.split("/chat/")[1] ?? ""]
    ),
    ...routineRuns.filter(Boolean),
  ]);
  const taskIds = new Set(planned.flatMap((task) => task.threadId ?? []));
  await waitFor(
    main,
    async () => {
      const state = await stuckState(env, taskIds);
      return (state.statuses.done ?? 0) >= TASKS / 3;
    },
    6 * 60_000
  );
  const midState = await stuckState(env, taskIds);
  note(
    `before the quit: ${JSON.stringify(midState.statuses)}, ${midState.liveSessions} live workers`
  );

  step("company: quit mid-run like the desktop shell, then start again");
  await people.stop();
  const agentsBeforeQuit = processesWithArg(env.bin).length;
  mark("quit");
  const quit = await quitLikeTheShell(env);
  await main.waitForTimeout(ORPHAN_GRACE_MS);
  const orphans = processesWithArg(env.bin);
  // This app's backend (other Handoff apps may run on the machine).
  const orphanConvex = processesWithArg(
    join(RESOURCES, "convex-local-backend")
  ).length;
  note(
    `quit in ${quit.exitMs} ms (killed: ${quit.killed}); agents before ${agentsBeforeQuit}, left ${orphans.length}; convex left ${orphanConvex}`
  );
  check(
    !quit.killed,
    `quit: the host stopped within the shell's ${SHUTDOWN_GRACE_MS / 1000} s grace (${quit.exitMs} ms)`
  );
  check(
    orphans.length === 0,
    `quit: no agent process left behind (${orphans.length} left)`
  );
  check(
    orphanConvex === 0,
    `quit: no Convex backend left behind (${orphanConvex})`
  );
  for (const pid of orphans) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }

  const openUrl = await env.bootHost("company-restart");
  mark("restart");
  await Promise.all(context.pages().map((page) => page.close().catch(() => 0)));
  const signedIn = await signIn(env.browser, openUrl);
  ({ context } = signedIn);
  await watchToasts(context, toasts);
  api = makeApi(context);
  const after = signedIn.page;
  env.watchConsole(after, "co-after-restart");
  watched = after;
  const peopleAfter = answerPeopleLoop(api, env, context, planned, seen);

  step("company: every task ends, nothing stuck");
  const settled = await waitFor(
    after,
    async () => {
      const state = await stuckState(env, taskIds);
      return state.notEnded.length === 0;
    },
    SETTLE_MS
  );
  const settleMs = Date.now() - loadStarted;
  mark("settled");
  await peopleAfter.stop();
  await after.waitForTimeout(QUIET_MS);
  const navAfter = await navigateAll(after, extra);
  await after.goto(`${WEB}/threads`);
  await after.waitForTimeout(2000);
  await after
    .screenshot({ path: join(out, "co-20-threads-settled.png") })
    .catch(() => 0);
  await after.goto(`${WEB}/inbox`);
  await after.waitForTimeout(2000);
  await after
    .screenshot({ path: join(out, "co-21-inbox-settled.png") })
    .catch(() => 0);
  if (chats[0]?.url) {
    await after.goto(chats[0].url);
    await after.waitForTimeout(2000);
    await after
      .screenshot({ path: join(out, "co-22-chat-queued.png") })
      .catch(() => 0);
  }
  sampler.stop();

  const end = await stuckState(env, allThreadIds);
  const tasksEnd = await stuckState(env, taskIds);
  const messages = await verifyMessages(env, chats, planned);
  const functions = functionErrors(out, env.hostLog.join(""));
  const pageMedians = (timings: PageTiming[]) => {
    const byPath: Record<string, number[]> = {};
    for (const timing of timings) {
      const key = timing.path
        .replace(CONVEX_ID, ":id")
        .replace(THREAD_KEY, "hnd-:n");
      byPath[key] = [...(byPath[key] ?? []), timing.showMs];
    }
    return Object.fromEntries(
      Object.entries(byPath).map(([path, values]) => [path, median(values)])
    );
  };
  const longest = (timings: PageTiming[]) =>
    Math.max(0, ...timings.map((timing) => timing.maxLongTaskMs));
  const { samples } = sampler;
  const peak = (key: keyof Sample) =>
    Math.max(0, ...samples.map((sample) => Number(sample[key])));
  const company = {
    setupMs,
    skillInstallMs: skillMs,
    createMs,
    settleMs,
    settled,
    beforeQuit: midState.statuses,
    tasks: tasksEnd.statuses,
    stuck: {
      leadRunning: end.leadRunning,
      notEnded: end.notEnded,
      liveSessions: end.liveSessions,
    },
    quit: { ...quit, agentsBeforeQuit, orphans: orphans.length, orphanConvex },
    messages,
    functions,
    pagesBusyMs: pageMedians(navBefore),
    /** Every busy visit of /inbox (ms), not just the median. */
    inboxBusyVisitsMs: navBefore
      .filter((timing) => timing.path === "/inbox")
      .map((timing) => timing.showMs),
    /** Busy-time HTTP query timings: median and max (ms), and how many. */
    queryProbesBusy: Object.fromEntries(
      Object.entries(probes).map(([path, values]) => [
        path,
        {
          median: median(values),
          max: Math.max(0, ...values),
          n: values.length,
        },
      ])
    ),
    pagesSettledMs: pageMedians(navAfter),
    longestLongTaskMs: { busy: longest(navBefore), settled: longest(navAfter) },
    memory: {
      hostPeakMB: peak("hostMB"),
      hostEndMB: samples.at(-1)?.hostMB ?? 0,
      convexPeakMB: peak("convexMB"),
      convexEndMB: samples.at(-1)?.convexMB ?? 0,
      pageHeapPeakMB: peak("pageHeapMB"),
      agentsPeak: peak("agents"),
    },
    answered: seen.answered.size,
    approved: seen.approved.size,
    toasts: toasts.slice(0, 40),
    pageLoadFailures,
    enterIgnored,
  };
  env.summary.company = company;
  note(JSON.stringify(company, null, 1));
  writeFileSync(
    join(out, "company-samples.json"),
    JSON.stringify({ samples, marks })
  );
  writeFileSync(join(out, "company-memory.svg"), memorySvg(samples, marks));
  writeFileSync(join(out, "company-pages.svg"), pagesSvg(company.pagesBusyMs));

  check(
    settled,
    `company: every task ended (${JSON.stringify(tasksEnd.statuses)})`
  );
  check(
    (tasksEnd.statuses.done ?? 0) === TASKS,
    `company: all ${TASKS} tasks done (${tasksEnd.statuses.done ?? 0})`
  );
  check(
    end.leadRunning.length === 0,
    `company: no lead stuck running after a quiet ${QUIET_MS / 1000} s (${end.leadRunning.join(", ")})`
  );
  check(
    end.liveSessions === 0,
    `company: no worker stuck running (${end.liveSessions})`
  );
  check(
    messages.lost === 0,
    `company: no message lost (${messages.problems.join("; ")})`
  );
  check(
    messages.duplicated === 0,
    `company: no message duplicated (${messages.duplicated})`
  );
  check(
    functions.errors === 0,
    `company: no Convex function errors (${JSON.stringify(functions.failed)})`
  );
  const slowPages = Object.entries(company.pagesBusyMs).filter(
    ([, ms]) => ms > PAGE_SHOW_LIMIT_MS
  );
  check(
    slowPages.length === 0,
    `company: every page shows within ${PAGE_SHOW_LIMIT_MS} ms under load (${JSON.stringify(slowPages)})`
  );
  const errorToasts = toasts.filter((text) => !text.includes("Copied"));
  check(
    errorToasts.length === 0,
    `company: no error toasts (${errorToasts.slice(0, 5).join(" | ")})`
  );
  return after;
};
