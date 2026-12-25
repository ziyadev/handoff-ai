// Links people paste into a thread ("+ Link" in the thread panel). Parsing is
// the backend's own (threadLinkParse.ts, a pure module), so the preview shows
// exactly what `threads.addLink` will attach. Titles come from the URL slug;
// there is no provider API behind it yet.

import type { LinkProvider, ThreadLinkKind } from "#/lib/thread-types.ts";

export type { ParsedLink } from "@handoff/backend/convex/threadLinkParse";
export {
  isSameLinkTarget,
  parseLinkUrl,
} from "@handoff/backend/convex/threadLinkParse";

/** Mid-sentence form for timeline events ("linked Linear ticket `PAY-214`"). */
export const linkNoun: Record<ThreadLinkKind, string> = {
  signal: "Sentry issue",
  "pull-request": "pull request",
  issue: "GitHub issue",
  ticket: "Linear ticket",
  release: "release",
  task: "task",
};

export const linkKindLabel: Record<ThreadLinkKind, string> = {
  signal: "Sentry issue",
  "pull-request": "Pull request",
  issue: "GitHub issue",
  ticket: "Linear ticket",
  release: "Release",
  task: "Related task",
};

const SIGNAL_LABEL: Record<LinkProvider, string> = {
  sentry: "Sentry issue",
  github: "GitHub signal",
  linear: "Linear signal",
  vercel: "Vercel signal",
  posthog: "PostHog signal",
  grafana: "Grafana alert",
  webhook: "Webhook signal",
  handoff: "Handoff task",
};

/**
 * Kind label for a link row. Signal links are named by their provider, so a
 * webhook signal isn't called a "Sentry issue".
 */
export const linkLabel = (link: {
  kind: ThreadLinkKind;
  provider: LinkProvider;
}): string =>
  link.kind === "signal"
    ? SIGNAL_LABEL[link.provider]
    : linkKindLabel[link.kind];
