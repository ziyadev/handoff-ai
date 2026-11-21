import type { LinkKind, LinkProvider } from "./threadModel";

// Recognises the links people paste into a thread ("+ Link"): GitHub PRs and
// issues, Linear tickets and Sentry issues. Ported from
// apps/web/src/lib/thread-links.ts (without the mock's known titles): titles
// come from the URL's own slug. Pure module.

export interface ParsedLink {
  detail?: string;
  kind: LinkKind;
  provider: LinkProvider;
  ref: string;
  state?: string;
  title: string;
  url: string;
}

/** Mid-sentence form for timeline events ("linked Linear ticket `PAY-214`"). */
export const LINK_NOUN: Record<LinkKind, string> = {
  signal: "Sentry issue",
  "pull-request": "pull request",
  issue: "GitHub issue",
  ticket: "Linear ticket",
  release: "release",
};

const GITHUB_ITEM =
  /^\/(?<owner>[\w.-]+)\/(?<repo>[\w.-]+)\/(?<type>pull|issues)\/(?<number>\d+)/u;
const LINEAR_ISSUE =
  /^\/[\w-]+\/issue\/(?<key>[a-z][a-z\d]*-\d+)(?:\/(?<slug>[\w-]+))?/iu;
const SENTRY_ISSUE = /\/issues\/(?<id>[\w-]+)/u;
const SCHEME = /^[a-z][a-z\d+.-]*:\/\//iu;
const TRAILING_SLASH = /\/+$/u;
const DASHES = /-+/gu;
const URL_MAX = 2000;

const fromSlug = (slug: string) => {
  const words = slug.replace(DASHES, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const toUrl = (raw: string): URL | null => {
  const text = raw.trim();
  if (!text || text.length > URL_MAX) {
    return null;
  }
  try {
    const url = new URL(SCHEME.test(text) ? text : `https://${text}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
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
  return {
    kind: pull ? "pull-request" : "issue",
    provider: "github",
    ref: `#${number}`,
    title: `${repoName} ${pull ? "pull request" : "issue"} #${number}`,
    state: "Open",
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
  return {
    kind: "ticket",
    provider: "linear",
    ref: key,
    title: groups.slug ? fromSlug(groups.slug) : `Ticket ${key}`,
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

interface LinkIdentity {
  provider: string;
  ref: string;
  url: string;
}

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
