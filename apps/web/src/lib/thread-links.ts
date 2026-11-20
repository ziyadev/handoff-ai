// MOCK: recognises the links people paste into a thread ("+ Link" in the
// thread panel). There is no provider API behind it yet, so titles come from
// a few known items or the URL's own slug.

import type { ThreadLink, ThreadLinkKind } from "#/lib/mock-thread.ts";

export type ParsedLink = Omit<ThreadLink, "at" | "how" | "id" | "linkedById">;

/** Mid-sentence form for timeline events ("linked Linear ticket `PAY-214`"). */
export const linkNoun: Record<ThreadLinkKind, string> = {
  signal: "Sentry issue",
  "pull-request": "pull request",
  issue: "GitHub issue",
  ticket: "Linear ticket",
  release: "release",
};

export const linkKindLabel: Record<ThreadLinkKind, string> = {
  signal: "Sentry issue",
  "pull-request": "Pull request",
  issue: "GitHub issue",
  ticket: "Linear ticket",
  release: "Release",
};

const GITHUB_ITEM =
  /^\/(?<owner>[\w.-]+)\/(?<repo>[\w.-]+)\/(?<type>pull|issues)\/(?<number>\d+)/u;
const LINEAR_ISSUE =
  /^\/[\w-]+\/issue\/(?<key>[a-z][a-z\d]*-\d+)(?:\/(?<slug>[\w-]+))?/iu;
const SENTRY_ISSUE = /\/issues\/(?<id>[\w-]+)/u;
const SCHEME = /^[a-z][a-z\d+.-]*:\/\//iu;
const TRAILING_SLASH = /\/+$/u;
const DASHES = /-+/gu;

/** Known items in the mock workspace, so their previews show real titles. */
const knownTitles: Record<string, { state?: string; title: string }> = {
  "github:acme/storefront#477": {
    title: "Checkout fails for saved cards on Paystream",
    state: "Open",
  },
  "github:acme/storefront#479": {
    title: "Add currency guard to formatAmount",
    state: "Open",
  },
  "linear:PAY-209": {
    title: "Roll out Paystream for saved cards",
    state: "Done",
  },
};

const fromSlug = (slug: string) => {
  const words = slug.replace(DASHES, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const toUrl = (raw: string): URL | null => {
  const text = raw.trim();
  if (!text) {
    return null;
  }
  try {
    return new URL(SCHEME.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
};

const parseGithub = (url: URL): ParsedLink | null => {
  const groups = GITHUB_ITEM.exec(url.pathname)?.groups;
  if (!groups) {
    return null;
  }
  const { owner, repo, type, number } = groups;
  const repoName = `${owner}/${repo}`;
  const pull = type === "pull";
  const known = knownTitles[`github:${repoName}#${number}`];
  return {
    kind: pull ? "pull-request" : "issue",
    provider: "github",
    ref: `#${number}`,
    title:
      known?.title ??
      `${repoName} ${pull ? "pull request" : "issue"} #${number}`,
    state: known?.state ?? "Open",
    detail: repoName,
    url: `https://github.com/${repoName}/${type}/${number}`,
  };
};

const parseLinear = (url: URL): ParsedLink | null => {
  const groups = LINEAR_ISSUE.exec(url.pathname)?.groups;
  if (!groups?.key) {
    return null;
  }
  const key = groups.key.toUpperCase();
  const known = knownTitles[`linear:${key}`];
  return {
    kind: "ticket",
    provider: "linear",
    ref: key,
    title:
      known?.title ?? (groups.slug ? fromSlug(groups.slug) : `Ticket ${key}`),
    state: known?.state,
    url: `${url.origin}${url.pathname.replace(TRAILING_SLASH, "")}`,
  };
};

const parseSentry = (url: URL): ParsedLink | null => {
  const id = SENTRY_ISSUE.exec(url.pathname)?.groups?.id;
  if (!id) {
    return null;
  }
  return {
    kind: "signal",
    provider: "sentry",
    ref: id.toUpperCase(),
    title: `Sentry issue ${id.toUpperCase()}`,
    url: `${url.origin}${url.pathname}`,
  };
};

const isHost = (url: URL, domain: string) =>
  url.hostname === domain || url.hostname.endsWith(`.${domain}`);

/** A GitHub PR or issue, Linear ticket or Sentry issue; null for anything else. */
export const parseLinkUrl = (raw: string): ParsedLink | null => {
  const url = toUrl(raw);
  if (!url) {
    return null;
  }
  if (isHost(url, "github.com")) {
    return parseGithub(url);
  }
  if (isHost(url, "linear.app")) {
    return parseLinear(url);
  }
  if (isHost(url, "sentry.io")) {
    return parseSentry(url);
  }
  return null;
};

type LinkIdentity = Pick<ThreadLink, "provider" | "ref" | "url">;

/** `owner/repo` for GitHub, so #12 in two repos stays two items. */
const scopeOf = (link: LinkIdentity) => {
  if (link.provider !== "github") {
    return "";
  }
  const groups = GITHUB_ITEM.exec(toUrl(link.url)?.pathname ?? "")?.groups;
  return groups ? `${groups.owner}/${groups.repo}`.toLowerCase() : "";
};

/** Whether two links point at the same provider item (ignores URL noise). */
export const isSameLinkTarget = (a: LinkIdentity, b: LinkIdentity) =>
  a.provider === b.provider &&
  a.ref.toUpperCase() === b.ref.toUpperCase() &&
  scopeOf(a) === scopeOf(b);
