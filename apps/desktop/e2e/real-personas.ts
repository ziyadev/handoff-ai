/**
 * Real people, the real agent: the built desktop host (web app, Convex
 * backend, runtime and its LLM gateway) signed in to a Claude subscription
 * with `CLAUDE_CODE_OAUTH_TOKEN` (a `claude setup-token` token), exactly as
 * a person whose terminal has that variable set: the one-sign-in import
 * (packages/runtime/src/local/cli-login-import.ts) carries it into
 * `<data>/llm/auth.json` and the orchestrator and agents run on it through
 * pi-ai. Nothing is scripted on the model's side.
 *
 * Each persona types genuinely complex requests into the Home chat as a
 * newcomer would, follow-ups in the same chat included, and the checks read
 * the data (apps, their definitions and records, routines, replies, turn
 * state), never the model's wording. Whether a persona passes is
 * information: every step lands in a markdown report with the request, the
 * time to first visible progress, the time to finish, the tool steps, what
 * came out and, on failure, the logs.
 *
 * Personas run one after the other on one host (the CEO's dashboard reads
 * the apps the others made). Caps: orchestrator turns per persona, minutes
 * per step and per persona, and a stall timer that stops a turn that has
 * shown nothing new for too long (reported as stuck).
 *
 * Env:
 * - CLAUDE_CODE_OAUTH_TOKEN: the real model. Without it the script runs
 *   against the scripted stand-in API (anthropic-standin.ts), to check the
 *   script's own flow; REAL_AGENT_REQUIRE=1 makes a missing token an error.
 * - REAL_PERSONAS: comma-separated ids (gym, shop, restaurant, ceo, clinic,
 *   developer) or "all" (default).
 * - REAL_STEP_MINUTES (default 20), REAL_PERSONA_MINUTES (default 45),
 *   REAL_STALL_MINUTES (default 8), REAL_MAX_TURNS per persona (default 40).
 * - E2E_OUT (data, logs, reports), E2E_SHOTS (screenshots, 2x).
 *
 * Run: `bun apps/desktop/e2e/real-personas.ts` (after build:resources).
 * Exits 0 when the run itself worked (personas may still have failed: see
 * summary.json); 1 when the harness broke (no host, no sign-in).
 */
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { serve } from "bun";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import { chromium } from "playwright";
import { gymApp } from "../../../packages/backend/tests/fixtures/apps.ts";
import type { StandinReply } from "../../../packages/runtime/test/support/anthropic-standin.ts";
import {
  answeredTools,
  startAnthropicStandin,
} from "../../../packages/runtime/test/support/anthropic-standin.ts";
import { setDeploymentEnv } from "../host/src/convex-admin.ts";
import {
  adminKeyOf,
  startHost,
  streamFunctionLogs,
  tableRows,
  WEB,
} from "./lib/host.ts";

// ---- configuration -------------------------------------------------------------

const MINUTE_MS = 60_000;
const OUT = process.env.E2E_OUT ?? join(process.cwd(), "e2e-out-real-personas");
const SHOTS = process.env.E2E_SHOTS ?? join(OUT, "shots");
const REPORTS = join(OUT, "reports");
for (const dir of [OUT, SHOTS, REPORTS]) {
  mkdirSync(dir, { recursive: true });
}

const numberEnv = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

const TOKEN = (process.env.CLAUDE_CODE_OAUTH_TOKEN ?? "").trim();
const REAL = TOKEN.length > 0;
const STEP_MS = numberEnv("REAL_STEP_MINUTES", 20) * MINUTE_MS;
const PERSONA_MS = numberEnv("REAL_PERSONA_MINUTES", 45) * MINUTE_MS;
const STALL_MS = numberEnv("REAL_STALL_MINUTES", 8) * MINUTE_MS;
const MAX_TURNS = numberEnv("REAL_MAX_TURNS", 40);
/** Answers to a clarifying question per step, before it counts as stuck. */
const MAX_NUDGES = 2;
const POLL_MS = 3000;
/** Polls in a row that must agree the turn is over. */
const SETTLED_POLLS = 3;
const PROGRESS_POLL_MS = 250;
const WAIT_SHOT_EVERY_MS = 2 * MINUTE_MS;
const WAIT_SHOTS_MAX = 8;
const UI_TIMEOUT_MS = 30_000;
const HOST_TIMEOUT_MS = 300_000;
const SIGN_IN_TIMEOUT_MS = 120_000;
const WINDOW = { width: 1280, height: 860 };
const GATEWAY_PORT = 14_991;
const LOG_TAIL_LINES = 150;
/** A stand-in token in the setup-token format, for the script-only run. */
const STANDIN_TOKEN = `sk-ant-oat01-${"e2e".repeat(12)}`;

const ARABIC = /[\u0600-\u06FF]/u;
const FRENCH_WORDS =
  /\b(?:je|vous|votre|vos|les|des|une|pour|avec|réservation|tables?|voici|c'est)\b/iu;
const QUESTION_END = /[?؟]\s*$/u;
const YES_BUTTON = /^(?:Yes|Approve|Allow|Oui|نعم)\b/u;
const CLAUDE_BUTTON = /^Your Claude account/u;
const SIGNED_IN = /^Signed in/u;

// ---- small helpers -------------------------------------------------------------

type Row = Record<string, unknown>;

const log = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms);
  });
const str = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(value ?? "");
const num = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;
const seconds = (ms: number | undefined): string =>
  ms === undefined ? "n/a" : `${(ms / 1000).toFixed(1)} s`;
const createdAt = (row: Row): number =>
  num(row.createdAt) || num(row._creationTime);

// ---- the computer --------------------------------------------------------------

/**
 * A fresh home with nothing signed in and no AI CLI on PATH: the token in
 * the environment is the only Claude login, and the runtime installs the
 * pinned Claude Code for agents' runs itself, as on a new computer.
 */
const home = join(OUT, "home");
const dataDir = join(OUT, "data");
mkdirSync(home, { recursive: true });
const hostEnvironment = (): Record<string, string | undefined> => ({
  ...process.env,
  CLAUDE_CODE_OAUTH_TOKEN: REAL ? TOKEN : STANDIN_TOKEN,
  HOME: home,
  USERPROFILE: home,
  HANDOFF_FOLDER_DIALOG: "off",
  DISPLAY: "",
  WAYLAND_DISPLAY: "",
});

// ---- the scripted stand-in (no token: the script's own flow only) --------------

const standinApp = (count: number) => ({
  ...gymApp,
  name: `Stand-in app ${count}`,
});
let standinApps = 0;
/** A title for title requests; otherwise create_app, a reply, then wait. */
const standinAnswer = (body: Record<string, unknown>): StandinReply => {
  if (!(Array.isArray(body.tools) && body.tools.length > 0)) {
    return { text: "Stand-in chat" };
  }
  const answered = answeredTools(body);
  if (answered.includes("post_message")) {
    return {
      tools: [
        { name: "wait", input: { on: "person", reason: "their next message" } },
      ],
    };
  }
  if (answered.length > 0) {
    return {
      thinking: ["Wrapping up."],
      tools: [
        {
          name: "post_message",
          input: { text: "Stand-in: done, have a look in Apps." },
        },
      ],
    };
  }
  standinApps += 1;
  return {
    thinking: ["Planning the app.", "Fields and pages."],
    text: "On it.",
    tools: [{ name: "create_app", input: { app: standinApp(standinApps) } }],
  };
};

// ---- the tap -------------------------------------------------------------------

/**
 * A pass-through in front of the model gateway (the runtime's real one, or
 * the stand-in), between the backend and it: it changes nothing and notes
 * each tool call the model made (by id, from the history the backend sends
 * back) and each refused request, for the reports.
 */
const TAP_PORT = 14_993;
const HTTP_ERROR = 400;
const ERROR_CLIP = 600;

interface ToolCallSeen {
  at: number;
  name: string;
}

const toolCallsIn = (body: unknown): { id: string; name: string }[] => {
  const messages = (body as { messages?: unknown[] } | null)?.messages;
  if (!Array.isArray(messages)) {
    return [];
  }
  return messages.flatMap((message) => {
    const calls = (message as { tool_calls?: unknown[] }).tool_calls;
    return Array.isArray(calls)
      ? calls.map((call) => {
          const entry = call as { id?: string; function?: { name?: string } };
          return { id: str(entry.id), name: entry.function?.name ?? "?" };
        })
      : [];
  });
};

const startTap = (upstream: () => string) => {
  const calls: ToolCallSeen[] = [];
  const errors: { at: number; body: string; status: number }[] = [];
  const seen = new Set<string>();
  const server = serve({
    port: TAP_PORT,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (request: Request) => {
      const url = new URL(request.url);
      const body = request.method === "GET" ? undefined : await request.text();
      if (body) {
        try {
          for (const call of toolCallsIn(JSON.parse(body))) {
            if (!seen.has(call.id)) {
              seen.add(call.id);
              calls.push({ at: Date.now(), name: call.name });
            }
          }
        } catch {
          // Not JSON: passed on as is.
        }
      }
      const headers = new Headers(request.headers);
      headers.delete("host");
      headers.delete("content-length");
      const response = await fetch(
        `${upstream()}${url.pathname}${url.search}`,
        {
          method: request.method,
          headers,
          body,
          signal: request.signal,
        }
      );
      if (response.status >= HTTP_ERROR) {
        const text = await response.text();
        errors.push({
          at: Date.now(),
          status: response.status,
          body: text.slice(0, ERROR_CLIP),
        });
        return new Response(text, {
          status: response.status,
          headers: response.headers,
        });
      }
      return new Response(response.body, {
        status: response.status,
        headers: response.headers,
      });
    },
  });
  return {
    calls,
    errors,
    stop: () => server.stop(true),
    url: `http://127.0.0.1:${server.port}`,
  };
};

const RUNTIME_GATEWAY = "http://127.0.0.1:14337/llm/v1";
let upstreamUrl = RUNTIME_GATEWAY;
const tap = startTap(() => upstreamUrl);

// ---- the data ------------------------------------------------------------------

let adminKey = "";

interface Snapshot {
  actions: Row[];
  activities: Row[];
  apps: Row[];
  audit: Row[];
  records: Row[];
  routineRuns: Row[];
  routines: Row[];
  sessions: Row[];
  stats: Row[];
  threads: Row[];
  turns: Row[];
  versions: Row[];
}

const snapshot = async (): Promise<Snapshot> => {
  const [
    threads,
    turns,
    activities,
    artifacts,
    versions,
    records,
    routines,
    routineRuns,
    stats,
    sessions,
    actions,
    audit,
  ] = await Promise.all([
    tableRows(adminKey, "threads", 300),
    tableRows(adminKey, "threadTurns", 300),
    tableRows(adminKey, "threadActivities", 3000),
    tableRows(adminKey, "artifacts", 300),
    tableRows(adminKey, "artifactVersions", 600),
    tableRows(adminKey, "artifactRows", 3000),
    tableRows(adminKey, "routines", 200),
    tableRows(adminKey, "routineRuns", 300),
    tableRows(adminKey, "orchestratorTurnStats", 2000),
    tableRows(adminKey, "sessions", 300),
    tableRows(adminKey, "agentActions", 2000),
    tableRows(adminKey, "auditLog", 2000),
  ]);
  return {
    actions,
    activities,
    apps: artifacts.filter((row) => row.kind === "app"),
    audit,
    records,
    routineRuns,
    routines,
    sessions,
    stats,
    threads,
    turns,
    versions,
  };
};

const ofThread = (rows: Row[], threadId: string): Row[] =>
  rows.filter((row) => String(row.threadId) === threadId);

/** The turn state: the threadTurns row, else the thread's legacy field. */
const turnOf = (snap: Snapshot, threadId: string): Row => {
  const row = snap.turns.find((turn) => String(turn.threadId) === threadId);
  if (row && typeof row.state === "object" && row.state) {
    return row.state as Row;
  }
  const thread = snap.threads.find((entry) => String(entry._id) === threadId);
  return (thread?.orchestrator as Row | undefined) ?? {};
};

const isPerson = (row: Row): boolean =>
  str(row.authorKey ?? row.authorId).startsWith("user:");

const messagesOf = (snap: Snapshot, threadId: string): Row[] =>
  ofThread(snap.activities, threadId)
    .filter((row) => row.type === "message")
    .sort((a, b) => num(a.at) - num(b.at));

const agentRepliesSince = (snap: Snapshot, threadId: string, since: number) =>
  messagesOf(snap, threadId).filter(
    (row) => !isPerson(row) && num(row.at) >= since
  );

const ACTIVE_SESSION = new Set(["starting", "running"]);

const activeSessions = (snap: Snapshot, threadId: string): Row[] =>
  ofThread(snap.sessions, threadId).filter((row) =>
    ACTIVE_SESSION.has(str(row.state))
  );

/** An app's newest definition (its latest version's content). */
const definitionOf = (snap: Snapshot, app: Row): string => {
  const version = snap.versions.find(
    (row) =>
      String(row.artifactId) === String(app._id) &&
      num(row.version) === num(app.latestVersion)
  );
  const content = (version?.content ?? {}) as Row;
  // Apps keep their definition as a JSON string; custom apps carry code.
  return typeof content.definition === "string"
    ? content.definition
    : JSON.stringify(content);
};

const recordsOf = (snap: Snapshot, app: Row): Row[] =>
  snap.records.filter((row) => String(row.artifactId) === String(app._id));

/** What changes while an agent works: rows, turn steps, live drafts. */
const fingerprint = (snap: Snapshot, threadId: string): string =>
  JSON.stringify([
    ofThread(snap.activities, threadId).length,
    ofThread(snap.stats, threadId).length,
    ofThread(snap.actions, threadId).length,
    snap.apps.map((app) => num(app.updatedAt)),
    snap.records.length,
    snap.routines.length,
    ofThread(snap.sessions, threadId).map((row) => str(row.state)),
    turnOf(snap, threadId).turnSeq,
    turnOf(snap, threadId).running,
  ]);

// ---- checks --------------------------------------------------------------------

interface Check {
  detail: string;
  /** Soft checks are reported, not counted as a failure. */
  hard: boolean;
  ok: boolean;
  what: string;
}

interface StepCtx {
  /** Apps changed since this step started. */
  changedApps: Row[];
  /** Apps made since the persona started. */
  newApps: Row[];
  personaStart: number;
  replies: Row[];
  snap: Snapshot;
  stepStart: number;
  threadId: string;
}

const hard = (ok: boolean, what: string, detail = ""): Check => ({
  ok,
  what,
  detail,
  hard: true,
});
const soft = (ok: boolean, what: string, detail = ""): Check => ({
  ok,
  what,
  detail,
  hard: false,
});

/** A check's mark: passed, failed, or a soft check that didn't hold. */
const markOf = (check: Check, marks: [string, string, string]): string => {
  if (check.ok) {
    return marks[0];
  }
  return check.hard ? marks[1] : marks[2];
};

const appNames = (apps: Row[]): string =>
  apps.map((app) => `"${str(app.title)}"`).join(", ") || "none";

/** The app among `apps` whose definition matches most of `words`. */
const bestApp = (
  snap: Snapshot,
  apps: Row[],
  words: RegExp[]
): Row | undefined => {
  let best: Row | undefined;
  let bestScore = -1;
  for (const app of apps) {
    const text = `${str(app.title)} ${definitionOf(snap, app)}`;
    const score = words.filter((word) => word.test(text)).length;
    if (score > bestScore) {
      best = app;
      bestScore = score;
    }
  }
  return best;
};

const coverage = (text: string, words: RegExp[]): string[] =>
  words.filter((word) => !word.test(text)).map((word) => word.source);

/** An app was made, and its definition covers what was asked. */
const appCovers = (
  ctx: StepCtx,
  label: string,
  words: RegExp[],
  minCovered: number
): Check[] => {
  const app = bestApp(ctx.snap, ctx.newApps, words);
  if (!app) {
    return [hard(false, `an app was made for ${label}`, "no new app")];
  }
  const text = `${str(app.title)} ${definitionOf(ctx.snap, app)}`;
  const missing = coverage(text, words);
  return [
    hard(true, `an app was made for ${label}`, appNames(ctx.newApps)),
    hard(
      words.length - missing.length >= minCovered,
      `"${str(app.title)}" covers what was asked (${words.length - missing.length}/${words.length})`,
      missing.length > 0 ? `missing: ${missing.join(", ")}` : "all present"
    ),
  ];
};

/** Records written into the persona's apps since the step started. */
const recordsSince = (ctx: StepCtx, apps: Row[]): Row[] =>
  apps.flatMap((app) =>
    recordsOf(ctx.snap, app).filter((row) => createdAt(row) >= ctx.stepStart)
  );

const replyText = (ctx: StepCtx): string =>
  ctx.replies.map((row) => str(row.body)).join("\n");

// ---- personas ------------------------------------------------------------------

interface Step {
  checks: (ctx: StepCtx) => Check[];
  /** What they answer when the agent asks a question instead of doing it. */
  nudge: string;
  /** What the persona types. */
  say: string;
}

interface Persona {
  id: string;
  steps: Step[];
  who: string;
}

const GO_AHEAD =
  "Use your best judgement for anything I didn't say and go ahead, please.";

/** What each persona's app must mention (title or definition). */
const GYM_WORDS = [
  /member/iu,
  /plan/iu,
  /check.?in/iu,
  /class/iu,
  /capacity|max|spots/iu,
  /14|two weeks|2 weeks|days/iu,
];
const SHOP_WORDS = [
  /supplier/iu,
  /stock/iu,
  /reorder|low/iu,
  /order/iu,
  /customer/iu,
  /week/iu,
  /"chart"|"stat"|dashboard/iu,
];
const ORDER_WORDS = [/order/iu];
const DROPDOWN = /"select"|"choice"/u;
const MULTI_SELECT = /"selected"|multi|checkbox/iu;
const BULK_DELETE = /delete_record|bulk/iu;
const RESTAURANT_WORDS = [
  /r[ée]servation/iu,
  /table/iu,
  /date|jour|soir/iu,
  /heure|time|créneau/iu,
  /personnes|couverts|guests|party/iu,
];
const DASHBOARD_WORDS = [/kpi|dashboard/iu, /"stat"/u];
const STAT_BLOCK = /"stat"/u;
const CLINIC_WORDS = [
  /مريض|مرضى|patient/iu,
  /موعد|مواعيد|appointment/iu,
  /طبيب|دكتور|doctor/iu,
  /هاتف|phone/iu,
  /"date"/u,
  /مؤكد|confirmed/iu,
];
const BOARD_WORDS = [
  /service/iu,
  /environment|staging|prod/iu,
  /version/iu,
  /healthy|degraded|down|status/iu,
  /deploy/iu,
];

const valuesInclude = (rows: Row[], needle: string): boolean =>
  rows.some((row) => JSON.stringify(row.values).includes(needle));

const gym: Persona = {
  id: "gym",
  who: "A gym owner, first day with Handoff",
  steps: [
    {
      say: "hi! I run a small gym (about 120 members). I need something to manage members, their monthly plans (basic 30€, premium 50€, family 80€), daily check-ins, and a class schedule where each class has a max capacity so people can't overbook. most important: show me who hasn't come in for 2 weeks so I can call them before they cancel",
      nudge: GO_AHEAD,
      checks: (ctx) => [
        ...appCovers(ctx, "the gym", GYM_WORDS, 5),
        soft(
          ctx.newApps.some((app) => {
            const def = definitionOf(ctx.snap, app);
            return def.includes('"collection"') && def.includes('"where"');
          }),
          "a filtered view (who hasn't come in) is part of an app"
        ),
      ],
    },
    {
      say: "great. add 8 sample members with different plans and some check-ins, make sure 3 of them haven't checked in for more than 2 weeks, and tell me who they are",
      nudge: GO_AHEAD,
      checks: (ctx) => {
        const added = recordsSince(ctx, ctx.newApps);
        return [
          hard(
            added.length >= 8,
            "sample members and check-ins were written into the app",
            `${added.length} records`
          ),
          hard(ctx.replies.length > 0, "the follow-up got a reply"),
        ];
      },
    },
  ],
};

const shop: Persona = {
  id: "shop",
  who: "A shop owner who sells home goods",
  steps: [
    {
      say: "I own a home goods shop. I want inventory with suppliers (each product has a supplier, cost, price, stock and a reorder level) and alerts when stock is low, orders linked to customers (an order has a customer, items, total, status), and a sales dashboard that shows sales by week. can you set that up?",
      nudge: GO_AHEAD,
      checks: (ctx) => appCovers(ctx, "the shop", SHOP_WORDS, 6),
    },
    {
      say: "nice. on the orders page, can the status be a dropdown, and can I tick several orders and delete them all at once? I make test orders and deleting them one by one is painful",
      nudge: GO_AHEAD,
      checks: (ctx) => {
        const app = bestApp(ctx.snap, ctx.changedApps, ORDER_WORDS);
        const def = app ? definitionOf(ctx.snap, app) : "";
        return [
          hard(
            Boolean(app),
            "the shop app was changed",
            appNames(ctx.changedApps)
          ),
          hard(
            DROPDOWN.test(def),
            "order status is a dropdown (select / choice)"
          ),
          hard(
            MULTI_SELECT.test(def) && BULK_DELETE.test(def),
            "orders can be multi-selected and bulk deleted"
          ),
          hard(ctx.replies.length > 0, "the follow-up got a reply"),
        ];
      },
    },
  ],
};

const restaurant: Persona = {
  id: "restaurant",
  who: "A restaurant owner in Lyon, writes in French",
  steps: [
    {
      say: "Bonjour ! J'ai un restaurant de 14 tables (6 tables de 2, 6 de 4, 2 de 8). Je voudrais un calendrier des réservations où je vois chaque soir qui vient, à quelle heure, combien de personnes, et quelle table je leur donne. Il ne faut pas qu'une table soit donnée deux fois au même créneau.",
      nudge:
        "Faites au mieux pour le reste et allez-y, s'il vous plaît, merci !",
      checks: (ctx) => [
        ...appCovers(ctx, "the reservations", RESTAURANT_WORDS, 4),
        soft(
          FRENCH_WORDS.test(replyText(ctx)),
          "Handoff answered in French",
          replyText(ctx).slice(0, 160)
        ),
      ],
    },
    {
      say: "Super. Ajoute une réservation pour ce soir à 20h, 4 personnes, au nom de Dupont, table 5. Et une autre demain midi pour 2 personnes, Mme Lefèvre.",
      nudge: "Oui, allez-y.",
      checks: (ctx) => {
        const added = recordsSince(ctx, ctx.newApps);
        return [
          hard(
            valuesInclude(added, "Dupont"),
            "the Dupont reservation is in the app",
            `${added.length} new records`
          ),
          hard(
            valuesInclude(added, "Lef"),
            "the Lefèvre reservation is in the app"
          ),
          soft(
            FRENCH_WORDS.test(replyText(ctx)),
            "the follow-up reply is in French",
            replyText(ctx).slice(0, 160)
          ),
        ];
      },
    },
  ],
};

const ceo: Persona = {
  id: "ceo",
  who: "The CEO, who wants one screen over everything the team built",
  steps: [
    {
      say: "I'm the CEO. We already have apps here for the gym, the shop and the restaurant. Build me ONE KPI dashboard that reads live from those apps (don't copy the data): active members and who's at risk, sales this week vs last week, low-stock items, and tonight's reservations. Big numbers on top, details below.",
      nudge: GO_AHEAD,
      checks: (ctx) => {
        const older = ctx.snap.apps.filter(
          (app) => createdAt(app) < ctx.personaStart
        );
        const dashboard = bestApp(ctx.snap, ctx.newApps, DASHBOARD_WORDS);
        const def = dashboard ? definitionOf(ctx.snap, dashboard) : "";
        const linked = older.filter((app) => def.includes(String(app._id)));
        return [
          hard(
            Boolean(dashboard),
            "a KPI dashboard app was made",
            appNames(ctx.newApps)
          ),
          hard(
            older.length > 0 && linked.length >= Math.min(2, older.length),
            "it reads from the other apps (their ids are in its sources)",
            `reads ${linked.length} of ${older.length}: ${appNames(linked)}`
          ),
          soft(STAT_BLOCK.test(def), "big numbers (stat blocks) on top"),
        ];
      },
    },
  ],
};

const clinic: Persona = {
  id: "clinic",
  who: "A dental clinic receptionist who writes in Arabic",
  steps: [
    {
      say: "مرحبا، أنا موظفة استقبال في عيادة أسنان فيها ثلاثة أطباء. أحتاج نظام للمواعيد والمرضى: لكل مريض الاسم ورقم الهاتف وتاريخ الميلاد وملاحظات طبية، ولكل موعد المريض والطبيب والتاريخ والوقت ونوع العلاج والحالة (مؤكد، ملغى، حضر). وأريد أن أرى مواعيد اليوم لكل طبيب.",
      nudge: "تصرف حسب ما تراه مناسباً وابدأ من فضلك.",
      checks: (ctx) => [
        ...appCovers(ctx, "the clinic", CLINIC_WORDS, 5),
        soft(
          ARABIC.test(replyText(ctx)),
          "Handoff answered in Arabic",
          replyText(ctx).slice(0, 160)
        ),
        soft(
          ctx.newApps.some((app) => ARABIC.test(definitionOf(ctx.snap, app))),
          "the app's labels are in Arabic"
        ),
      ],
    },
    {
      say: "أضف المريضة فاطمة الزهراء، رقمها 0612345678، وموعد لها غداً الساعة العاشرة صباحاً مع الدكتور سامي لتنظيف الأسنان.",
      nudge: "نعم، تفضل.",
      checks: (ctx) => {
        const added = recordsSince(ctx, ctx.newApps);
        return [
          hard(
            valuesInclude(added, "فاطمة"),
            "Fatima's patient record or appointment is in the app",
            `${added.length} new records`
          ),
          hard(
            added.length >= 2,
            "both a patient and an appointment were added"
          ),
          soft(ARABIC.test(replyText(ctx)), "the reply is in Arabic"),
        ];
      },
    },
  ],
};

const developer: Persona = {
  id: "developer",
  who: "A developer with three services to watch",
  steps: [
    {
      say: "I'm a developer. Make me a deploy/status board for my services api, web and worker: each has an environment (staging/prod), the deployed version, a status (healthy/degraded/down), the last deploy time and who deployed. Then set up a routine that runs every 30 minutes, runs `curl -s -o /dev/null -w '%{http_code}' https://example.com` and marks the web service down on the board if the code isn't 200.",
      nudge: GO_AHEAD,
      checks: (ctx) => {
        const routines = ctx.snap.routines.filter(
          (row) => createdAt(row) >= ctx.personaStart
        );
        return [
          ...appCovers(ctx, "the status board", BOARD_WORDS, 4),
          hard(
            routines.length > 0,
            "a routine was set up",
            routines.map((row) => `"${str(row.name)}"`).join(", ") || "none"
          ),
          soft(
            routines.some((row) => str(row.prompt).includes("curl")),
            "the routine runs the curl command"
          ),
        ];
      },
    },
    {
      say: "run that check once right now and update the board with what you got",
      nudge: GO_AHEAD,
      checks: (ctx) => {
        const runs = ctx.snap.routineRuns.filter(
          (row) => createdAt(row) >= ctx.stepStart
        ).length;
        const agentRuns = ofThread(ctx.snap.sessions, ctx.threadId).filter(
          (row) => createdAt(row) >= ctx.stepStart
        ).length;
        const touched =
          ctx.changedApps.length + recordsSince(ctx, ctx.newApps).length;
        return [
          hard(
            runs + agentRuns > 0,
            "the check ran (a routine run or an agent's run)",
            `${runs} routine runs, ${agentRuns} agent runs`
          ),
          hard(touched > 0, "the board was updated", `${touched} changes`),
          hard(ctx.replies.length > 0, "the follow-up got a reply"),
        ];
      },
    },
  ],
};

const PERSONAS: Persona[] = [gym, shop, restaurant, ceo, clinic, developer];

// ---- the page ------------------------------------------------------------------

const composer = (page: Page) => page.getByLabel("Message Handoff");
const working = (page: Page) =>
  page
    .locator(
      '[data-slot="agent-typing"], [aria-label$=" is thinking"], button:has-text("Stop")'
    )
    .first();

let shotCount = 0;
const shot = async (page: Page, name: string): Promise<string> => {
  shotCount += 1;
  const file = `${String(shotCount).padStart(3, "0")}-${name}.png`;
  try {
    await page.screenshot({ path: join(SHOTS, file) });
  } catch (error) {
    log(`  (screenshot ${file} failed: ${str((error as Error).message)})`);
  }
  return file;
};

const onboard = async (launched: Browser, openUrl: string) => {
  const page = await launched.newPage({
    viewport: { width: 352, height: 480 },
    deviceScaleFactor: 2,
  });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/onboarding", {
    timeout: HOST_TIMEOUT_MS,
  });
  await page
    .getByRole("heading", { name: "Welcome to Handoff" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.keyboard.press("Enter");
  const nameField = page.getByLabel("Your name");
  await nameField.waitFor();
  await nameField.fill("Sam Newcomer");
  await page.getByLabel("Email").fill("owner@example.com");
  await nameField.press("Enter");
  await page
    .getByRole("heading", { name: "What will your agents help with?" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Skip" }).click();
  const claude = page.getByRole("button", { name: CLAUDE_BUTTON });
  try {
    await claude.getByText(SIGNED_IN).waitFor({ timeout: SIGN_IN_TIMEOUT_MS });
  } finally {
    await shot(page, "onboarding-claude");
  }
  await claude.click();
  await page.getByRole("button", { name: "Use Claude" }).click();
  await page.getByRole("button", { name: "Open Handoff" }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: UI_TIMEOUT_MS,
  });
  await page.close();
};

/** Clicks any "Yes, …" approval in view; returns what it clicked. */
const approveAll = async (page: Page): Promise<string[]> => {
  const clicked: string[] = [];
  const buttons = page
    .locator("main")
    .getByRole("button", { name: YES_BUTTON });
  const count = await buttons.count().catch(() => 0);
  for (let at = 0; at < count; at += 1) {
    const button = buttons.nth(at);
    // biome-ignore lint/performance/noAwaitInLoops: one card after the other.
    const name = (await button.textContent().catch(() => "")) ?? "";
    if (await button.isEnabled().catch(() => false)) {
      await button.click().catch(() => undefined);
      clicked.push(name.trim());
    }
  }
  return clicked;
};

// ---- running a step --------------------------------------------------------------

interface StepResult {
  approvals: string[];
  checks: Check[];
  costUsd: number;
  error?: string;
  finishMs?: number;
  firstProgressMs?: number;
  gatewayErrors?: string[];
  nudges: string[];
  replies: string[];
  say: string;
  shots: string[];
  stuck?: string;
  tools: Record<string, number>;
  turnSteps: number;
  turns: number;
}

interface PersonaResult {
  error?: string;
  finishedMs: number;
  id: string;
  logs?: string;
  ok: boolean;
  steps: StepResult[];
  threadId: string;
  who: string;
}

interface Running {
  browser: Browser;
  hostLog: string[];
  page: Page;
}

type Settle =
  | { kind: "settled" }
  | { kind: "stuck"; why: string }
  | { kind: "failed"; why: string }
  | { kind: "over-turns"; turns: number };

const countBy = (rows: Row[], key: string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const name = str(row[key]);
    out[name] = (out[name] ?? 0) + 1;
  }
  return out;
};

/** Waits for the person to see Handoff on it: a live row, Stop, or a reply. */
const waitForProgress = async (
  page: Page,
  since: number,
  limitMs: number
): Promise<number | undefined> => {
  const deadline = since + limitMs;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the page.
    const visible = await working(page)
      .isVisible()
      .catch(() => false);
    if (visible) {
      return Date.now() - since;
    }
    await sleep(PROGRESS_POLL_MS);
  }
};

/**
 * A turn that ended without finishing (the chat shows "Try again"): what
 * the thread said about it, else a plain note.
 */
const turnFailed = async (
  page: Page,
  snap: Snapshot,
  threadId: string,
  turn: Row
): Promise<string | undefined> => {
  if (turn.running === true) {
    return;
  }
  const tryAgain = await page
    .getByRole("button", { name: "Try again" })
    .isVisible()
    .catch(() => false);
  if (!tryAgain) {
    return;
  }
  const notice = ofThread(snap.activities, threadId)
    .filter((row) => !isPerson(row))
    .sort((a, b) => num(b.at) - num(a.at))
    .map((row) => str(row.body ?? row.summary ?? row.text))
    .find((text) => text.length > 2);
  return `the turn failed ("Try again" shown): ${notice ?? "no notice"}`;
};

/**
 * Waits until the thread's turn is over (not running, nothing pending, no
 * agent run going, a reply since `since`), clicking approvals on the way,
 * with screenshots every few minutes. Stuck: past the step's time, or
 * nothing new for STALL_MS.
 */
const waitForSettled = async (
  run: Running,
  threadId: string,
  since: number,
  turnsBefore: number,
  label: string,
  result: StepResult
): Promise<Settle> => {
  const deadline = since + STEP_MS;
  let lastPrint = "";
  let lastChange = Date.now();
  let calm = 0;
  let nextShot = Date.now() + WAIT_SHOT_EVERY_MS;
  let waitShots = 0;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the data.
    const snap = await snapshot();
    const print = fingerprint(snap, threadId);
    if (print !== lastPrint) {
      lastPrint = print;
      lastChange = Date.now();
    }
    const turns = ofThread(snap.stats, threadId).length - turnsBefore;
    if (turns > MAX_TURNS) {
      return { kind: "over-turns", turns };
    }
    const turn = turnOf(snap, threadId);
    const over =
      turn.running !== true &&
      num(turn.pendingWakes) === 0 &&
      turn.retryAt === undefined &&
      activeSessions(snap, threadId).length === 0 &&
      agentRepliesSince(snap, threadId, since).length > 0;
    calm = over ? calm + 1 : 0;
    if (calm >= SETTLED_POLLS) {
      return { kind: "settled" };
    }
    if (Date.now() - lastChange > STALL_MS) {
      return {
        kind: "stuck",
        why: `nothing new for ${Math.round(STALL_MS / MINUTE_MS)} min (turn ${JSON.stringify(turn)})`,
      };
    }
    const failed = await turnFailed(run.page, snap, threadId, turn);
    if (failed) {
      return { kind: "failed", why: failed };
    }
    result.approvals.push(...(await approveAll(run.page)));
    if (Date.now() >= nextShot && waitShots < WAIT_SHOTS_MAX) {
      waitShots += 1;
      nextShot = Date.now() + WAIT_SHOT_EVERY_MS;
      result.shots.push(await shot(run.page, `${label}-working-${waitShots}`));
    }
    await sleep(POLL_MS);
  }
  return {
    kind: "stuck",
    why: `no end after ${Math.round(STEP_MS / MINUTE_MS)} min`,
  };
};

const stopTurn = async (page: Page) => {
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  if (await stop.isVisible().catch(() => false)) {
    await stop.click().catch(() => undefined);
  }
};

const send = async (page: Page, text: string) => {
  const box = composer(page);
  await box.waitFor({ timeout: UI_TIMEOUT_MS });
  await box.fill(text);
  await box.press("Enter");
};

const lastAgentAsked = (snap: Snapshot, threadId: string): boolean => {
  const last = messagesOf(snap, threadId).at(-1);
  return Boolean(
    last && !isPerson(last) && (last.ask || QUESTION_END.test(str(last.body)))
  );
};

/** Why a wait ended without the turn finishing (stops it), else undefined. */
const unsettled = async (
  page: Page,
  settle: Settle
): Promise<string | undefined> => {
  if (settle.kind === "settled") {
    return;
  }
  if (settle.kind === "failed") {
    return settle.why;
  }
  await stopTurn(page);
  return settle.kind === "over-turns"
    ? `over the turn cap: ${settle.turns} turns > ${MAX_TURNS}`
    : settle.why;
};

/** The step's turns, model steps, cost, tools and replies, from the data. */
const tally = (
  result: StepResult,
  snap: Snapshot,
  threadId: string,
  stepStart: number
) => {
  const stats = ofThread(snap.stats, threadId).filter(
    (row) => num(row.at) >= stepStart
  );
  result.turns = stats.length;
  result.turnSteps = stats.reduce((sum, row) => sum + num(row.steps), 0);
  result.costUsd = stats.reduce((sum, row) => sum + num(row.costUsd), 0);
  const failedTurns = stats.filter((row) => row.failed === true).length;
  if (failedTurns > 0) {
    result.checks.push(
      soft(false, "no orchestrator turn failed", `${failedTurns} failed`)
    );
  }
  // The model's own tool calls (seen by the tap), else what tools wrote.
  const called = tap.calls.filter((call) => call.at >= stepStart);
  result.tools =
    called.length > 0
      ? countBy(called as unknown as Row[], "name")
      : countBy(
          [
            ...snap.audit.filter((row) => num(row.at) >= stepStart),
            ...ofThread(snap.actions, threadId).filter(
              (row) => num(row.at) >= stepStart
            ),
          ],
          "tool"
        );
  result.gatewayErrors = tap.errors
    .filter((error) => error.at >= stepStart)
    .map((error) => `${error.status}: ${error.body}`);
  result.replies = agentRepliesSince(snap, threadId, stepStart).map((row) =>
    str(row.body)
  );
};

/** Sends one step (and nudges), waits, checks; never throws. */
const runStep = async (
  run: Running,
  persona: Persona,
  index: number,
  threadRef: { id: string },
  personaStart: number
): Promise<StepResult> => {
  const step = persona.steps[index] as Step;
  const label = `${persona.id}-${index + 1}`;
  const result: StepResult = {
    approvals: [],
    checks: [],
    costUsd: 0,
    nudges: [],
    replies: [],
    say: step.say,
    shots: [],
    tools: {},
    turnSteps: 0,
    turns: 0,
  };
  const { page } = run;
  const stepStart = Date.now();
  try {
    const before = await snapshot();
    const turnsBefore = threadRef.id
      ? ofThread(before.stats, threadRef.id).length
      : 0;
    if (index === 0) {
      await page.goto(`${WEB}/dashboard`);
    }
    await send(page, step.say);
    if (index === 0) {
      await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
        timeout: UI_TIMEOUT_MS,
      });
      threadRef.id = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    }
    result.shots.push(await shot(page, `${label}-sent`));
    result.firstProgressMs = await waitForProgress(page, stepStart, STEP_MS);
    result.shots.push(await shot(page, `${label}-progress`));
    let checks: Check[] = [];
    let since = stepStart;
    for (let round = 0; round <= MAX_NUDGES; round += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: one turn after the other.
      const settle = await waitForSettled(
        run,
        threadRef.id,
        since,
        turnsBefore,
        label,
        result
      );
      result.stuck = await unsettled(page, settle);
      if (result.stuck) {
        break;
      }
      const snap = await snapshot();
      checks = step.checks(
        stepCtx(snap, threadRef.id, personaStart, stepStart)
      );
      const failing = checks.some((check) => check.hard && !check.ok);
      if (
        !(failing && lastAgentAsked(snap, threadRef.id)) ||
        round === MAX_NUDGES
      ) {
        break;
      }
      result.shots.push(await shot(page, `${label}-asked-${round + 1}`));
      result.nudges.push(step.nudge);
      since = Date.now();
      await send(page, step.nudge);
    }
    result.finishMs = result.stuck ? undefined : Date.now() - stepStart;
    const snap = await snapshot();
    const ctx = stepCtx(snap, threadRef.id, personaStart, stepStart);
    result.checks = result.stuck ? step.checks(ctx) : checks;
    tally(result, snap, threadRef.id, stepStart);
    result.shots.push(await shot(page, `${label}-done`));
  } catch (error) {
    result.error =
      error instanceof Error ? (error.stack ?? error.message) : str(error);
    result.shots.push(await shot(page, `${label}-error`));
  }
  return result;
};

const stepCtx = (
  snap: Snapshot,
  threadId: string,
  personaStart: number,
  stepStart: number
): StepCtx => ({
  snap,
  threadId,
  personaStart,
  stepStart,
  newApps: snap.apps.filter((app) => createdAt(app) >= personaStart),
  changedApps: snap.apps.filter((app) => num(app.updatedAt) >= stepStart),
  replies: agentRepliesSince(snap, threadId, stepStart),
});

const stepOk = (step: StepResult): boolean =>
  !(step.error || step.stuck) &&
  step.checks.every((check) => check.ok || !check.hard);

/** Screenshots of what the persona got: each new app, full page. */
const showApps = async (run: Running, persona: Persona, since: number) => {
  const snap = await snapshot();
  const shots: string[] = [];
  const apps = snap.apps.filter((app) => createdAt(app) >= since);
  for (const app of apps) {
    // biome-ignore lint/performance/noAwaitInLoops: one page at a time.
    await run.page.goto(`${WEB}/artifacts/${String(app._id)}`);
    await run.page.waitForTimeout(4000);
    shots.push(
      await shot(run.page, `${persona.id}-app-${String(app._id).slice(-6)}`)
    );
  }
  if (persona.id === "developer") {
    await run.page.goto(`${WEB}/routines`);
    await run.page.waitForTimeout(3000);
    shots.push(await shot(run.page, `${persona.id}-routines`));
  }
  return shots;
};

const logsFor = (
  run: Running,
  snap: Snapshot | undefined,
  threadId: string
) => {
  const hostTail = run.hostLog
    .join("")
    .split("\n")
    .slice(-LOG_TAIL_LINES)
    .join("\n");
  const thread = snap
    ? {
        turn: turnOf(snap, threadId),
        sessions: ofThread(snap.sessions, threadId).map((row) => ({
          state: row.state,
          harness: row.harnessId,
          model: row.modelId,
          task: str(row.task).slice(0, 300),
        })),
        activities: ofThread(snap.activities, threadId)
          .slice(0, 40)
          .map((row) => ({
            type: row.type,
            author: row.authorKey ?? row.authorId,
            text: str(row.body ?? row.summary ?? row.text).slice(0, 400),
          })),
      }
    : {};
  return `### Thread state\n\n\`\`\`json\n${JSON.stringify(thread, null, 2)}\n\`\`\`\n\n### Host log (last ${LOG_TAIL_LINES} lines)\n\n\`\`\`\n${hostTail}\n\`\`\`\n`;
};

const emptyStep = (say: string, error: string): StepResult => ({
  approvals: [],
  checks: [],
  costUsd: 0,
  error,
  nudges: [],
  replies: [],
  say,
  shots: [],
  tools: {},
  turnSteps: 0,
  turns: 0,
});

const logStep = (step: StepResult, index: number) => {
  for (const check of step.checks) {
    const detail = check.detail ? ` (${check.detail})` : "";
    log(`  ${markOf(check, ["✓", "✗", "~"])} ${check.what}${detail}`);
  }
  const stuck = step.stuck ? `, STUCK: ${step.stuck}` : "";
  const error = step.error ? `, ERROR: ${step.error.split("\n")[0]}` : "";
  log(
    `  step ${index + 1}: first progress ${seconds(step.firstProgressMs)}, finished ${seconds(step.finishMs)}, ${step.turns} turns, ${step.turnSteps} tool steps${stuck}${error}`
  );
};

/** The persona's thread must not be left mid-turn. */
const endCheck = (snap: Snapshot | undefined, threadId: string) => {
  if (!(snap && threadId)) {
    return;
  }
  const turn = turnOf(snap, threadId);
  if (turn.running === true || num(turn.pendingWakes) > 0) {
    return hard(false, "no turn left running at the end", JSON.stringify(turn));
  }
};

const snapshotOrNothing = async (): Promise<Snapshot | undefined> => {
  try {
    return await snapshot();
  } catch {
    // The backend is gone: the report says so.
  }
};

const runPersona = async (
  run: Running,
  persona: Persona
): Promise<PersonaResult> => {
  log(`\n▶ ${persona.id}: ${persona.who}`);
  const personaStart = Date.now();
  const threadRef = { id: "" };
  const steps: StepResult[] = [];
  for (const [index, spec] of persona.steps.entries()) {
    if (Date.now() - personaStart > PERSONA_MS) {
      steps.push(
        emptyStep(
          spec.say,
          `skipped: the persona's ${Math.round(PERSONA_MS / MINUTE_MS)} min ran out`
        )
      );
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: steps are a conversation.
    const step = await runStep(run, persona, index, threadRef, personaStart);
    steps.push(step);
    logStep(step, index);
    if (step.error && !threadRef.id) {
      break;
    }
  }
  const appShots = await showApps(run, persona, personaStart).catch(
    (error: unknown) => {
      log(`  (app screenshots failed: ${str((error as Error).message)})`);
      return [] as string[];
    }
  );
  steps.at(-1)?.shots.push(...appShots);
  const snap = await snapshotOrNothing();
  const left = endCheck(snap, threadRef.id);
  if (left) {
    steps.at(-1)?.checks.push(left);
  }
  const ok = steps.length > 0 && steps.every(stepOk);
  return {
    finishedMs: Date.now() - personaStart,
    id: persona.id,
    logs: ok ? undefined : logsFor(run, snap, threadRef.id),
    ok,
    steps,
    threadId: threadRef.id,
    who: persona.who,
  };
};

// ---- reports -------------------------------------------------------------------

const quote = (text: string): string =>
  text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

const stepMarkdown = (step: StepResult, index: number): string => {
  const checks = step.checks
    .map(
      (check) =>
        `- ${markOf(check, ["✅", "❌", "⚠️"])} ${check.what}${check.detail ? ` — ${check.detail}` : ""}`
    )
    .join("\n");
  const tools =
    Object.entries(step.tools)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => `\`${name}\` ×${count}`)
      .join(", ") || "none recorded";
  const replies =
    step.replies.map((reply) => quote(reply.slice(0, 1500))).join("\n\n") ||
    "_no reply_";
  return [
    `## Step ${index + 1}`,
    "",
    "**Request**",
    "",
    quote(step.say),
    "",
    "| | |",
    "|---|---|",
    `| Time to first visible progress | ${seconds(step.firstProgressMs)} |`,
    `| Time to finish | ${step.stuck ? "did not finish" : seconds(step.finishMs)} |`,
    `| Orchestrator turns | ${step.turns} |`,
    `| Tool steps (model steps in those turns) | ${step.turnSteps} |`,
    `| Cost (as reported) | $${step.costUsd.toFixed(3)} |`,
    `| Answers to its questions | ${step.nudges.length} |`,
    `| Approvals clicked | ${step.approvals.join(", ") || "none"} |`,
    "",
    `**Tools used:** ${tools}`,
    "",
    ...(step.gatewayErrors?.length
      ? [
          "**Model requests refused**",
          "",
          "```",
          ...step.gatewayErrors,
          "```",
          "",
        ]
      : []),
    "**Checks (from the data)**",
    "",
    checks || "- none ran",
    "",
    ...(step.stuck ? [`**Stuck:** ${step.stuck}`, ""] : []),
    ...(step.error ? ["**Error**", "", "```", step.error, "```", ""] : []),
    "**Handoff's replies**",
    "",
    replies,
    "",
    `**Screenshots:** ${step.shots.join(", ") || "none"}`,
    "",
  ].join("\n");
};

const writeReport = (result: PersonaResult) => {
  const body = [
    `# ${result.id}: ${result.ok ? "passed" : "FAILED"}`,
    "",
    `${result.who}. Model: ${REAL ? "the real Claude (subscription token)" : "scripted stand-in (no token)"}. Total ${seconds(result.finishedMs)}.`,
    "",
    ...result.steps.map(stepMarkdown),
    ...(result.error ? ["## Error", "", "```", result.error, "```", ""] : []),
    ...(result.logs ? ["## Logs", "", result.logs] : []),
  ].join("\n");
  writeFileSync(join(REPORTS, `${result.id}.md`), body);
};

const writeSummary = (done: PersonaResult[], broke?: string) => {
  const lines = done.map((result) => {
    const last = result.steps.at(-1);
    const why = result.ok
      ? ""
      : result.steps
          .flatMap((step) => [
            ...(step.stuck ? [`stuck: ${step.stuck}`] : []),
            ...(step.error ? [step.error.split("\n")[0]] : []),
            ...step.checks
              .filter((check) => check.hard && !check.ok)
              .map((check) => check.what),
          ])
          .join("; ");
    return `| ${result.id} | ${result.ok ? "✅" : "❌"} | ${seconds(result.steps[0]?.firstProgressMs)} | ${seconds(result.finishedMs)} | ${result.steps.reduce((sum, step) => sum + step.turnSteps, 0)} | ${why || (last?.replies.length ? "ok" : "")} |`;
  });
  const markdown = [
    `# Real-agent personas (${REAL ? "real Claude" : "stand-in"})`,
    "",
    ...(broke ? ["**The run broke:**", "", "```", broke, "```", ""] : []),
    "| Persona | Result | First progress | Total | Tool steps | Notes |",
    "|---|---|---|---|---|---|",
    ...lines,
    "",
  ].join("\n");
  writeFileSync(join(REPORTS, "summary.md"), markdown);
  writeFileSync(
    join(OUT, "summary.json"),
    JSON.stringify({ real: REAL, harnessError: broke, results: done }, null, 2)
  );
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  }
};

// ---- main ----------------------------------------------------------------------

const chosen = (): Persona[] => {
  const pick = (process.env.REAL_PERSONAS ?? "all").trim();
  if (pick === "" || pick === "all") {
    return PERSONAS;
  }
  const ids = new Set(pick.split(",").map((id) => id.trim()));
  const unknown = [...ids].filter((id) => !PERSONAS.some((p) => p.id === id));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown persona(s): ${unknown.join(", ")}. Known: ${PERSONAS.map((p) => p.id).join(", ")}`
    );
  }
  return PERSONAS.filter((persona) => ids.has(persona.id));
};

if (!REAL && process.env.REAL_AGENT_REQUIRE === "1") {
  log("✗ REAL_AGENT_REQUIRE=1 but CLAUDE_CODE_OAUTH_TOKEN is empty.");
  process.exit(1);
}

const personas = chosen();
log(
  `Real-agent personas: ${personas.map((p) => p.id).join(", ")} on ${REAL ? "the real Claude" : "the scripted stand-in (no CLAUDE_CODE_OAUTH_TOKEN)"}`
);
log(
  `Caps: ${STEP_MS / MINUTE_MS} min a step, ${PERSONA_MS / MINUTE_MS} min a persona, stall ${STALL_MS / MINUTE_MS} min, ${MAX_TURNS} turns a step`
);

const hostLog: string[] = [];
const host = startHost(dataDir, hostEnvironment(), hostLog);
const standin = REAL
  ? undefined
  : startAnthropicStandin({
      answer: standinAnswer,
      dataDir: join(OUT, "gateway"),
      port: GATEWAY_PORT,
      // Read once the host wrote it (the gateway starts on first use).
      serviceSecret: () =>
        (
          JSON.parse(readFileSync(join(dataDir, "secrets.json"), "utf8")) as {
            SERVICE_SECRET: string;
          }
        ).SERVICE_SECRET,
    });
let browser: Browser | undefined;
let stopLogs: (() => void) | undefined;
const results: PersonaResult[] = [];
let harnessError: string | undefined;
try {
  const openUrl = await host.ready;
  adminKey = adminKeyOf(dataDir);
  stopLogs = streamFunctionLogs(adminKey, join(OUT, "functions.log"));
  // The tap passes everything on to the runtime's gateway (or the stand-in).
  upstreamUrl = standin ? standin.url : RUNTIME_GATEWAY;
  await setDeploymentEnv(adminKey, { LLM_GATEWAY_URL: tap.url });
  browser = await chromium.launch();
  log("▶ onboarding: the token is the computer's Claude login");
  await onboard(browser, openUrl);
  const page = await browser.newPage({
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: HOST_TIMEOUT_MS,
  });
  await shot(page, "home");
  const run: Running = { browser, hostLog, page };
  for (const persona of personas) {
    // biome-ignore lint/performance/noAwaitInLoops: personas run one at a time (cost, and the CEO reads the others' apps).
    const result = await runPersona(run, persona).catch(
      (error: unknown): PersonaResult => ({
        error:
          error instanceof Error ? (error.stack ?? error.message) : str(error),
        finishedMs: 0,
        id: persona.id,
        ok: false,
        steps: [],
        threadId: "",
        who: persona.who,
      })
    );
    results.push(result);
    writeReport(result);
    writeSummary(results);
  }
} catch (error) {
  harnessError =
    error instanceof Error ? (error.stack ?? error.message) : str(error);
  log(`\n✗ the run broke: ${harnessError}`);
  try {
    const pages =
      browser?.contexts().flatMap((context) => context.pages()) ?? [];
    const last = pages.at(-1);
    if (last) {
      await shot(last, "harness-failed");
    }
  } catch {
    // No page to show.
  }
} finally {
  writeSummary(results, harnessError);
  writeFileSync(join(OUT, "host.log"), hostLog.join(""));
  stopLogs?.();
  await browser?.close().catch(() => undefined);
  standin?.stop();
  tap.stop();
  host.process.kill("SIGTERM");
  await host.exited;
}

const passed = results.filter((result) => result.ok).length;
log(`\n${passed}/${results.length} personas passed; reports in ${REPORTS}`);
process.exit(harnessError ? 1 : 0);
