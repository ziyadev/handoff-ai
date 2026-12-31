import type { Infer } from "convex/values";
import { v } from "convex/values";

// The Browser in a thread (docs/browser.md), Convex's side. Pure module:
// the web app imports it too.
//
// The desktop runtime drives the person's own Chrome through Handoff's
// extension, one tab group per thread. It reports to `/browser/report`
// (service secret, browserTabs.ts):
//
// - `tabs`: the group's tabs as Chrome has them now, and the one an agent
//   acted on last. Kept per thread in `browserTabs` (open, or closed once
//   gone from the group): the thread header's Tabs strip.
// - `not-connected`: an agent's browser call was refused because the
//   Browser isn't connected. The thread gets a `browser-connect` card that
//   opens Settings > Connections > Browser and turns into "Try again" once
//   it is connected.

/** One tab of a thread's group, as the strip shows it. */
export const browserTabFields = {
  organizationId: v.string(),
  threadId: v.id("threads"),
  /** Chrome's own tab id (what the extension focuses). */
  tabId: v.number(),
  title: v.string(),
  url: v.string(),
  /** The page's icon (an http(s) or data: address), when Chrome has one. */
  favIconUrl: v.optional(v.string()),
  state: v.union(v.literal("open"), v.literal("closed")),
  openedAt: v.number(),
  /** When an agent last acted on it (the "now on" marker). */
  actedAt: v.optional(v.number()),
  closedAt: v.optional(v.number()),
};

/** What the strip gets (no workspace ids). */
export const browserTabView = v.object({
  id: v.id("browserTabs"),
  tabId: v.number(),
  title: v.string(),
  url: v.string(),
  favIconUrl: v.optional(v.string()),
  state: v.union(v.literal("open"), v.literal("closed")),
  openedAt: v.number(),
  actedAt: v.optional(v.number()),
  closedAt: v.optional(v.number()),
});
export type BrowserTabView = Infer<typeof browserTabView>;

/** Tabs a thread keeps (closed ones go first past this). */
export const MAX_THREAD_TABS = 40;
/** Tabs one report may list (a group bigger than this is cut). */
export const MAX_REPORTED_TABS = 60;
/** An agent counts as on a tab this long after it last acted there. */
export const NOW_ON_MS = 2 * 60_000;
/** A thread gets one Browser card per this long, however many calls fail. */
export const CONNECT_CARD_MS = 10 * 60_000;
/** Recent events looked through for a Browser card already there. */
export const CONNECT_CARD_SCAN = 30;

const MAX_TITLE = 200;
const MAX_URL = 2048;
const MAX_KEY = 200;
const MAX_ICON = 4096;

export interface ReportedTab {
  favIconUrl?: string;
  tabId: number;
  title: string;
  url: string;
}

export type BrowserReport =
  | {
      acted?: { at: number; tabId: number };
      key: string;
      kind: "tabs";
      tabs: ReportedTab[];
    }
  | { key: string; kind: "not-connected"; session?: string };

const recordOf = (raw: unknown): Record<string, unknown> | undefined =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined;

const textOf = (raw: unknown, max: number): string | undefined =>
  typeof raw === "string" ? raw.slice(0, max) : undefined;

const isTabId = (raw: unknown): raw is number =>
  typeof raw === "number" && Number.isInteger(raw) && raw >= 0;

/** Only addresses a page can show as an image (never `javascript:`). */
const iconOf = (raw: unknown): string | undefined => {
  const url = textOf(raw, MAX_ICON);
  if (!url) {
    return undefined;
  }
  return url.startsWith("https://") ||
    url.startsWith("http://") ||
    url.startsWith("data:image/")
    ? url
    : undefined;
};

const tabOf = (raw: unknown): ReportedTab | undefined => {
  const record = recordOf(raw);
  if (!(record && isTabId(record.tabId))) {
    return undefined;
  }
  const icon = iconOf(record.favIconUrl);
  return {
    tabId: record.tabId,
    title: textOf(record.title, MAX_TITLE) ?? "",
    url: textOf(record.url, MAX_URL) ?? "",
    ...(icon ? { favIconUrl: icon } : {}),
  };
};

/** A `/browser/report` body, validated; undefined when malformed. */
export const parseBrowserReport = (raw: unknown): BrowserReport | undefined => {
  const record = recordOf(raw);
  const key = textOf(record?.key, MAX_KEY);
  if (!(record && key)) {
    return undefined;
  }
  if (record.kind === "not-connected") {
    const session = textOf(record.session, MAX_KEY);
    return { kind: "not-connected", key, ...(session ? { session } : {}) };
  }
  if (record.kind !== "tabs" || !Array.isArray(record.tabs)) {
    return undefined;
  }
  const tabs = record.tabs
    .slice(0, MAX_REPORTED_TABS)
    .flatMap((item: unknown) => {
      const tab = tabOf(item);
      return tab ? [tab] : [];
    });
  const acted = recordOf(record.acted);
  const actedOk = acted && isTabId(acted.tabId) && typeof acted.at === "number";
  return {
    kind: "tabs",
    key,
    tabs,
    ...(actedOk
      ? { acted: { tabId: acted.tabId as number, at: acted.at as number } }
      : {}),
  };
};

/**
 * The agent key behind a runtime session header: a helper agent's run
 * sends its Convex session id (looked up by the caller), an orchestrator
 * agent `orchestrator:<threadId>:<agentKey>`.
 */
export const orchestratorAgentOf = (
  session: string | undefined
): string | undefined => {
  if (!session?.startsWith("orchestrator:")) {
    return undefined;
  }
  return session.split(":").slice(2).join(":");
};

/** The thread line of the card, after the agent's name. */
export const BROWSER_CONNECT_TEXT = "needs the Browser connected";

/** The tab the agent is on now, if one: acted on last, within NOW_ON_MS. */
export const nowOnTab = (
  tabs: readonly BrowserTabView[],
  now: number
): BrowserTabView | undefined => {
  let latest: BrowserTabView | undefined;
  for (const tab of tabs) {
    if (
      tab.state === "open" &&
      tab.actedAt !== undefined &&
      now - tab.actedAt < NOW_ON_MS &&
      (latest?.actedAt === undefined || tab.actedAt > latest.actedAt)
    ) {
      latest = tab;
    }
  }
  return latest;
};
