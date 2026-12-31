/**
 * What the browser proxy tells an agent when a page doesn't behave like a
 * page (docs/browser.md "Pages that hang, popups, downloads and PDFs"):
 * a page that never loads or stops answering, a new tab a page opened, a
 * file it downloaded, a PDF. Pure: local/browser.ts decides when, this
 * says it in words (tests import it).
 */
import type { ListedTab } from "./browser-guard.ts";

/** Playwright MCP's own wait for a page to load (`--timeout-navigation`). */
export const NAVIGATION_TIMEOUT_MS = 30_000;
/**
 * The longest the proxy waits for any Playwright tool call: past it the
 * page is taken for frozen and the agent is told so (a call stuck on a
 * frozen renderer would otherwise never answer).
 */
export const CALL_DEADLINE_MS = 60_000;
/** Room past a `browser_wait_for` the agent asked for. */
const WAIT_SLACK_MS = 15_000;
/** The longest text of a PDF put in a tool result (the rest is in its file). */
export const PDF_TEXT_IN_RESULT = 8000;

// biome-ignore lint/suspicious/noControlCharactersInRegex: Playwright colors its call logs.
const ANSI = /\u001b\[[0-9;]*m/gu;
const TIMEOUT = /Timeout (?<ms>\d+)ms exceeded/u;
const NAVIGATING = /navigating to "(?<url>[^"]+)"/u;
const PERFORMING = /performing (?<action>\w+) action/gu;
const ACTION_DONE = /(?<action>\w+) action done/u;
const NAVIGATIONS_PENDING = "waiting for scheduled navigations to finish";
const DOWNLOAD_STARTING = "Download is starting";

const seconds = (ms: number): string => `${Math.round(ms / 1000)} s`;

/**
 * What a whole proxied call may take past its own deadline: getting the
 * window, the server and the agent's tab ready before it, the checks after
 * it. Past that the agent is answered anyway (unansweredSentence), so no
 * call, in the Handoff window or the person's own browser, waits unbounded.
 */
export const PROXY_SLACK_MS = 10_000;

/** The longest a whole proxied call may take (its deadline and the slack). */
export const proxyDeadlineMs = (callDeadline: number): number =>
  callDeadline + PROXY_SLACK_MS;

/** A call the proxy stopped waiting for as a whole. */
export const unansweredSentence = (ms: number): string =>
  `The browser didn't answer within ${seconds(ms)}, so Handoff stopped waiting for it. It is unknown whether it finished: take a snapshot to check before doing it again.`;

/**
 * `work`, or `late()` once `ms` passed without it (`work` goes on, its
 * outcome unused). The timer never keeps the process up.
 */
export const withinDeadline = async <T>(
  work: Promise<T>,
  ms: number,
  late: () => T
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lateAnswer = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(late()), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  work.catch(() => undefined);
  try {
    return await Promise.race([work, lateAnswer]);
  } finally {
    clearTimeout(timer);
  }
};

/** How long the proxy waits for this call before it calls the page frozen. */
export const callDeadlineMs = (
  name: string,
  args: Record<string, unknown>,
  base = CALL_DEADLINE_MS
): number => {
  const asked =
    name === "browser_wait_for" && typeof args.time === "number"
      ? args.time * 1000 + WAIT_SLACK_MS
      : 0;
  return Math.max(base, asked);
};

/** What a timed-out call means, from Playwright's error text. */
export type Stuck =
  | { kind: "navigation"; ms: number; url: string }
  | { action: string; kind: "pending-navigation"; ms: number }
  | { action: string; kind: "frozen-action"; ms: number }
  | { kind: "frozen"; ms: number };

/**
 * Reads a Playwright timeout: a page that never loaded, an action that went
 * through while the page it opened still loads, an action the page never
 * answered, or a page that stopped answering at all. Undefined for any
 * other error (an element that isn't there says so itself).
 */
export const stuckOf = (text: string): Stuck | undefined => {
  if (!text.startsWith("### Error")) {
    return undefined;
  }
  const plain = text.replace(ANSI, "");
  const timeout = TIMEOUT.exec(plain);
  if (!timeout) {
    return undefined;
  }
  const ms = Number(timeout.groups?.ms);
  const navigating = NAVIGATING.exec(plain)?.groups?.url;
  if (navigating) {
    return { kind: "navigation", ms, url: navigating };
  }
  const done = ACTION_DONE.exec(plain)?.groups?.action;
  if (done && plain.includes(NAVIGATIONS_PENDING)) {
    return { kind: "pending-navigation", action: done, ms };
  }
  const performing = [...plain.matchAll(PERFORMING)].at(-1)?.groups?.action;
  if (performing && !done) {
    return { kind: "frozen-action", action: performing, ms };
  }
  if (!plain.includes("Call log:")) {
    return { kind: "frozen", ms };
  }
  return undefined;
};

/** The page answered nothing at all (Playwright's or the proxy's wait). */
export const frozenSentence = (ms: number): string =>
  `The page in your tab didn't answer within ${seconds(ms)}: it seems frozen. Open a new tab (browser_tabs new) and go on there, or open the address again with browser_navigate.`;

const frozenWords = (ms: number): { isError: boolean; text: string } => ({
  isError: true,
  text: `### Page not responding\n${frozenSentence(ms)}`,
});

/** The frozen tab was closed and the agent is on a fresh one. */
export const replacedTabSentence = (url: string, ms: number): string =>
  `The page in your tab (${url}) didn't answer within ${seconds(ms)}: it froze. Handoff closed that tab and gave you a new, empty one: go on there (open the address again, or another).`;

/** What the agent is told instead of Playwright's timeout. */
export const stuckWords = (
  stuck: Stuck
): { isError: boolean; text: string } => {
  if (stuck.kind === "navigation") {
    return {
      isError: true,
      text: `### Page didn't load\n${stuck.url} didn't finish loading within ${seconds(stuck.ms)}, so Handoff stopped it; the tab stays on what it showed before. The site may be down or slow: try again later or another address, and go on with what you can.`,
    };
  }
  if (stuck.kind === "pending-navigation") {
    return {
      isError: false,
      text: `### Result\nThe ${stuck.action} went through, but the page it opened hasn't finished loading after ${seconds(stuck.ms)}. Don't do it again: take a snapshot in a moment (or browser_wait_for) to see where it got to.`,
    };
  }
  if (stuck.kind === "frozen-action") {
    return {
      isError: true,
      text: `### Page not responding\nThe page didn't answer the ${stuck.action} within ${seconds(stuck.ms)}: it seems busy or frozen, so it's unknown whether the ${stuck.action} counted. Take a snapshot to check before doing it again; if the page stays stuck, open a new tab (browser_tabs new) and go on there.`,
    };
  }
  return frozenWords(stuck.ms);
};

/** Playwright gave up on a navigation because it turned into a download. */
export const startedDownload = (text: string): boolean =>
  text.startsWith("### Error") && text.includes(DOWNLOAD_STARTING);

/**
 * The answer to a navigation that turned into a download; `kept`: Handoff
 * has the file (its Downloads note follows).
 */
export const downloadedWords = (
  url: string | undefined,
  kept: boolean
): string =>
  kept
    ? `### Result\n${url ?? "That address"} is a file, not a page: the browser downloaded it (see Downloads below). Your tab stays on what it showed before.`
    : `### Result\n${url ?? "That address"} is a file, not a page: the browser started downloading it to its own downloads folder, where Handoff can't get it for you. Your tab stays on what it showed before.`;

/**
 * Tabs in `now` that weren't in `before`: Playwright lists a page that
 * opens last, and its list has no ids (a tab that navigated keeps its
 * place), so the new ones are the extra ones at the end.
 */
export const newTabs = (
  before: readonly ListedTab[],
  now: readonly ListedTab[]
): ListedTab[] => (now.length > before.length ? now.slice(before.length) : []);

/** A new tab (a popup, a link that opens a window), named so it isn't lost. */
export const newTabsWords = (added: readonly ListedTab[]): string => {
  const lines = added.map(
    (tab) =>
      `- ${tab.index}: ${tab.title ? `${tab.title} ` : ""}(${tab.url})${tab.current ? " (your current tab)" : ""}`
  );
  const away = added.some((tab) => !tab.current);
  return `### New tab\n${lines.join("\n")}${away ? '\nYour tab is still the one before. To read or use the new one, switch to it with browser_tabs (action "select", its index); switch back the same way.' : ""}`;
};

/** One file the browser downloaded for an agent. */
export interface DownloadReport {
  bytes: number;
  name: string;
  /** Where it is (or will be, while it downloads). */
  path: string;
  /** The PDF's text, when it is one: its file and how many pages. */
  pdf?: PdfReport;
  state: "downloading" | "done" | "failed";
  url: string;
}

/** A PDF read for an agent. */
export interface PdfReport {
  error?: string;
  pages?: number;
  text?: string;
  /** The whole text, in a file beside the PDF. */
  textPath?: string;
}

const sizeWords = (bytes: number): string => {
  if (bytes < 1024) {
    return `${bytes} bytes`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/** A PDF's text in a tool result: the start, and the file with all of it. */
export const pdfWords = (pdf: PdfReport, indent = ""): string => {
  if (pdf.error || pdf.text === undefined) {
    return `${indent}Its text couldn't be read (${pdf.error ?? "no text"}): open it, or take a screenshot of it in the browser.`;
  }
  const text = pdf.text.trim();
  if (!text) {
    return `${indent}It has no text to read (${pdf.pages ?? 0} pages, probably scanned images): take a screenshot of it in the browser to see it.`;
  }
  const cut = text.length > PDF_TEXT_IN_RESULT;
  const shown = cut ? `${text.slice(0, PDF_TEXT_IN_RESULT)}…` : text;
  const where = pdf.textPath
    ? ` All of its text is in ${pdf.textPath}${cut ? " (read it there for the rest)" : ""}.`
    : "";
  return `${indent}PDF, ${pdf.pages ?? "?"} pages.${where}\n${indent}Text:\n${shown}`;
};

/** What the agent is told about the files the browser downloaded. */
export const downloadsWords = (
  downloads: readonly DownloadReport[]
): string => {
  const lines = downloads.map((item) => {
    if (item.state === "failed") {
      return `- ${item.name} (${item.url}): the download failed or was cancelled.`;
    }
    if (item.state === "downloading") {
      return `- ${item.name}: still downloading (${sizeWords(item.bytes)} so far). It will be at ${item.path}; your next browser call says when it's done.`;
    }
    const pdf = item.pdf ? `\n${pdfWords(item.pdf, "  ")}` : "";
    return `- ${item.name} (${sizeWords(item.bytes)}): saved to ${item.path}. Read it from there; link that path in your reply to show it.${pdf}`;
  });
  return `### Downloads\n${lines.join("\n")}`;
};

/** A PDF open in the agent's tab (the browser's viewer has no snapshot). */
export const pdfPageWords = (
  url: string,
  path: string | undefined,
  pdf: PdfReport
): string =>
  `### PDF\nThis tab shows a PDF (${url}); the browser's PDF viewer has nothing to snapshot, so Handoff read it.${path ? ` Saved to ${path}.` : ""}\n${pdfWords(pdf)}`;
