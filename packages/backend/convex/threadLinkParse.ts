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
  task: "task",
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

/** `git@github.com:owner/name.git` or `ssh://git@github.com/owner/name.git`. */
const SSH_REMOTE = /^(?:ssh:\/\/)?git@github\.com[:/]/iu;
/** `owner/name` on its own. */
const REPO_SHORTHAND = /^[a-z\d-]+\/[\w.-]+$/iu;
const GITHUB_OWNER = /^[a-z\d](?:-?[a-z\d]){0,38}$/iu;
const GITHUB_REPO_NAME = /^(?!\.{1,2}$)[\w.-]{1,100}$/u;
const GIT_SUFFIX = /\.git$/iu;
const GITHUB_HOSTS = new Set(["github.com", "www.github.com"]);
/** First path segments of github.com that are pages, not accounts. */
const GITHUB_PAGES = new Set([
  "apps",
  "collections",
  "enterprise",
  "explore",
  "features",
  "login",
  "marketplace",
  "notifications",
  "orgs",
  "search",
  "settings",
  "sponsors",
  "topics",
  "users",
]);

export interface ParsedRepo {
  name: string;
  owner: string;
}

/**
 * The GitHub repository a pasted text names: its URL or any page inside it
 * (branch, pull request, file), a clone URL, or `owner/name`. Null for
 * anything else.
 */
export const parseRepoUrl = (raw: string): ParsedRepo | null => {
  let text = raw.trim();
  if (SSH_REMOTE.test(text)) {
    text = text.replace(SSH_REMOTE, "github.com/");
  } else if (REPO_SHORTHAND.test(text)) {
    text = `github.com/${text}`;
  }
  const url = toUrl(text);
  if (!(url && GITHUB_HOSTS.has(url.hostname))) {
    return null;
  }
  const [owner = "", rawName = ""] = url.pathname.slice(1).split("/");
  const name = rawName.replace(GIT_SUFFIX, "");
  const isRepo =
    GITHUB_OWNER.test(owner) &&
    !GITHUB_PAGES.has(owner.toLowerCase()) &&
    GITHUB_REPO_NAME.test(name);
  return isRepo ? { owner, name } : null;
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
