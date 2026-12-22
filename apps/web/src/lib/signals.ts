import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type {
  Severity,
  SignalDetail,
  SignalSourceKind,
  SignalSourceView,
  SignalStatus,
  SignalView,
  SourceStatus,
} from "@handoff/backend/convex/signalModel";
import {
  SEVERITIES,
  SIGNAL_SOURCE_KINDS,
} from "@handoff/backend/convex/signalModel";
import { useQuery } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import type { OptimisticLocalStore } from "convex/browser";
import { useAction, useMutation, usePaginatedQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useSyncExternalStore } from "react";
import { formatDateTimeValue, formatDateValue } from "#/lib/format-date.ts";
import { useCan } from "#/lib/workspace.ts";

// Signals: inbound events from webhooks and vendor integrations, grouped by
// fingerprint and routed by the lead's rules (docs/signals-design.md). Reads
// are reactive Convex queries any member can run (api.signals.*,
// api.signalSources.*). Triage (`setStatus`) needs `thread:create`; managing
// sources needs `signal:manage`. View types come from signalModel.ts.

export type {
  CreatedSource,
  Decision,
  MatchClause,
  MatchField,
  MatchOp,
  RuleMatch,
  RuleSnapshot,
  Severity,
  SignalDetail,
  SignalEventView,
  SignalSourceKind,
  SignalSourceView,
  SignalStats,
  SignalStatus,
  SignalView,
  SourceStatus,
} from "@handoff/backend/convex/signalModel";

export type SignalId = Id<"signals">;
export type SignalSourceId = Id<"signalSources">;

// ---- Labels ----------------------------------------------------------------------

export const severities: readonly Severity[] = SEVERITIES;

export const severityLabel: Record<Severity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

export const signalStatuses = [
  "open",
  "acknowledged",
  "ignored",
  "resolved",
] as const satisfies readonly SignalStatus[];

export const statusLabel: Record<SignalStatus, string> = {
  open: "Open",
  acknowledged: "Acknowledged",
  ignored: "Ignored",
  resolved: "Resolved",
};

export const sourceKinds: readonly SignalSourceKind[] = SIGNAL_SOURCE_KINDS;

/** How a source gets connected (see `sourceKindInfo`). */
export type SourceConnect = "auto" | "manual" | "app";

export interface SourceKindInfo {
  /** Auto-setup creates the vendor webhook with an API key (PostHog, Vercel, Linear). */
  connect: SourceConnect;
  description: string;
  label: string;
  /**
   * `vendor`: the vendor generates the signing secret and it's pasted back
   * here (Sentry Client Secret, Vercel and Linear when set up by hand).
   */
  secret: "ours" | "vendor" | "none";
}

export const sourceKindInfo: Record<SignalSourceKind, SourceKindInfo> = {
  webhook: {
    label: "Webhook",
    description: "Any tool that can POST JSON: scripts, cron jobs, CI.",
    connect: "manual",
    secret: "ours",
  },
  posthog: {
    label: "PostHog",
    description: "New, reopened and spiking error tracking issues.",
    connect: "auto",
    secret: "ours",
  },
  sentry: {
    label: "Sentry",
    description: "Issues and alerts from an internal integration.",
    connect: "manual",
    secret: "vendor",
  },
  github: {
    label: "GitHub",
    description:
      "Failed workflow runs and labeled issues, via the Handoff app.",
    connect: "app",
    secret: "none",
  },
  vercel: {
    label: "Vercel",
    description: "Failed deployments for your projects.",
    connect: "auto",
    secret: "vendor",
  },
  linear: {
    label: "Linear",
    description: "Issues your team files or labels in Linear.",
    connect: "auto",
    secret: "vendor",
  },
  grafana: {
    label: "Grafana",
    description: "Firing alerts from a webhook contact point.",
    connect: "manual",
    secret: "ours",
  },
};

export const sourceLabel = (kind: SignalSourceKind): string =>
  sourceKindInfo[kind].label;

/** Where the URL and secret get pasted ("your sender" for generic webhooks). */
export const senderName = (kind: SignalSourceKind): string =>
  kind === "webhook" ? "your sender" : sourceKindInfo[kind].label;

export const sourceStatusInfo: Record<
  SourceStatus,
  { label: string; variant: "default" | "green" | "amber" | "red" }
> = {
  active: { label: "Active", variant: "green" },
  paused: { label: "Paused", variant: "default" },
  "needs-setup": { label: "Needs setup", variant: "amber" },
  error: { label: "Error", variant: "red" },
};

// ---- Formatting ----------------------------------------------------------------------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** "just now", "4m ago", "3h ago", "2d ago", then "Nov 3". */
export const formatAgo = (epoch: number, now = Date.now()): string => {
  const delta = Math.max(now - epoch, 0);
  if (delta < MINUTE) {
    return "just now";
  }
  if (delta < HOUR) {
    return `${Math.floor(delta / MINUTE)}m ago`;
  }
  if (delta < DAY) {
    return `${Math.floor(delta / HOUR)}h ago`;
  }
  if (delta < WEEK) {
    return `${Math.floor(delta / DAY)}d ago`;
  }
  return formatDateValue(epoch);
};

/** "Nov 21, 3:04 PM". */
export const formatDateTime = (epoch: number): string =>
  formatDateTimeValue(epoch);

// One clock for every "4m ago" label on the page, ticking only while one shows.
let clock = Date.now();
const clockListeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | undefined;

const tickClock = () => {
  clock = Date.now();
  for (const listener of clockListeners) {
    listener();
  }
};

const subscribeToClock = (listener: () => void) => {
  if (clockListeners.size === 0) {
    clock = Date.now();
    clockTimer = setInterval(tickClock, MINUTE);
  }
  clockListeners.add(listener);
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0) {
      clearInterval(clockTimer);
    }
  };
};

const readClock = () => {
  // Stopped while nothing showed a time: catch up before the first render.
  if (clockListeners.size === 0 && Date.now() - clock >= MINUTE) {
    clock = Date.now();
  }
  return clock;
};

/**
 * `Date.now()`, refreshed every minute so "4m ago" labels stay current. Server
 * HTML and hydration both use the time the page was rendered, so they agree.
 */
export const useNow = (): number => {
  const renderedAt = useRouteContext({
    from: "__root__",
    select: (context) => context.renderedAt,
  });
  return useSyncExternalStore(subscribeToClock, readClock, () => renderedAt);
};

const numberFormat = new Intl.NumberFormat("en-US");
export const formatCount = (value: number): string =>
  numberFormat.format(value);

/** Pretty-prints a JSON payload; anything else is returned as is. */
export const prettyPayload = (raw: string): string => {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
};

// ---- Errors -------------------------------------------------------------------------

/** The backend's user-facing message, or `fallback` for anything else. */
export const signalErrorMessage = (
  error: unknown,
  fallback: string
): string => {
  if (!(error instanceof ConvexError)) {
    return fallback;
  }
  if (typeof error.data === "string") {
    return error.data;
  }
  const message = (error.data as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : fallback;
};

// ---- Queries ---------------------------------------------------------------------------

export const SIGNAL_PAGE_SIZE = 50;

export interface SignalFilters {
  severity?: Severity;
  source?: SignalSourceKind;
  status?: SignalStatus;
}

/** The feed, newest activity first, filtered; `loadMore` pages on. */
export const useSignalFeed = ({ status, source, severity }: SignalFilters) =>
  usePaginatedQuery(
    api.signals.list,
    {
      ...(status ? { status } : {}),
      ...(source ? { source } : {}),
      ...(severity ? { severity } : {}),
    },
    { initialNumItems: SIGNAL_PAGE_SIZE }
  );

/** One signal with payload, recent events and decision names (null if gone). */
export const signalQuery = (id: SignalId) =>
  convexQuery(api.signals.get, { id });

export const signalStatsQuery = convexQuery(api.signals.stats, {});
export const signalSourcesQuery = convexQuery(api.signalSources.list, {});
export const ingestBaseQuery = convexQuery(api.signalSources.ingestBase, {});

/** True once the backend reports its ingest URL isn't publicly reachable (no tunnel). */
export const useLocalOnly = (): boolean => {
  const { data } = useQuery(ingestBaseQuery);
  return data !== undefined && !data.isPublic;
};

const EMPTY_SOURCES: SignalSourceView[] = [];

export const useSignalSources = () => {
  const { data } = useQuery(signalSourcesQuery);
  return { sources: data ?? EMPTY_SOURCES, isPending: data === undefined };
};

/** Whether the viewer may add, pause, rotate and remove sources. */
export const useCanManageSignals = () => useCan("signal:manage");
/** Whether the viewer may acknowledge, ignore and resolve signals. */
export const useCanTriageSignals = () => useCan("thread:create");

// ---- Triage ------------------------------------------------------------------------------

const withStatus = <T extends SignalView>(
  signal: T,
  status: SignalStatus,
  now: number
): T => ({ ...signal, status, statusChangedAt: now });

const patchFeed = (
  store: OptimisticLocalStore,
  id: SignalId,
  status: SignalStatus,
  now: number
) => {
  for (const { args, value } of store.getAllQueries(api.signals.list)) {
    if (!value) {
      continue;
    }
    // A filtered list drops rows that no longer match (the server agrees).
    const keep = (signal: SignalView) =>
      signal._id !== id || args.status === undefined || args.status === status;
    store.setQuery(api.signals.list, args, {
      ...value,
      page: value.page
        .filter(keep)
        .map((signal) =>
          signal._id === id ? withStatus(signal, status, now) : signal
        ),
    });
  }
};

/** `({ id, status })`: acknowledge, ignore, resolve or reopen, optimistic. */
export const useSetSignalStatus = () =>
  useMutation(api.signals.setStatus).withOptimisticUpdate(
    (store, { id, status }) => {
      const now = Date.now();
      patchFeed(store, id, status, now);
      const detail: SignalDetail | null | undefined = store.getQuery(
        api.signals.get,
        { id }
      );
      if (detail) {
        store.setQuery(
          api.signals.get,
          { id },
          withStatus(detail, status, now)
        );
      }
    }
  );

// ---- Sources ------------------------------------------------------------------------------

const setSourceList = (
  store: OptimisticLocalStore,
  map: (list: SignalSourceView[]) => SignalSourceView[]
) => {
  const list = store.getQuery(api.signalSources.list, {});
  if (list) {
    store.setQuery(api.signalSources.list, {}, map(list));
  }
};

/**
 * `({ kind, name, config, signingSecret? })` -> `{ id, url, secret }`. The
 * secret is shown once; null for GitHub and vendor-secret kinds (Sentry).
 */
export const useCreateSource = () => useAction(api.signalSources.create);

/** `({ id })` -> `{ id, url, secret }`: a new generated secret, shown once. */
export const useRotateSourceSecret = () =>
  useAction(api.signalSources.rotateSecret);

/** `({ id, secret })`: stores a vendor-generated secret (Sentry Client Secret). */
export const useSetSigningSecret = () =>
  useAction(api.signalSources.setSigningSecret);

/** `({ id, status })`: pause or resume, optimistic. */
export const useSetSourceStatus = () =>
  useMutation(api.signalSources.setStatus).withOptimisticUpdate(
    (store, { id, status }) =>
      setSourceList(store, (list) =>
        list.map((source) =>
          source._id === id ? { ...source, status } : source
        )
      )
  );

/** `({ id })`: removes a source (and its vendor webhook), optimistic. */
export const useRemoveSource = () =>
  useMutation(api.signalSources.remove).withOptimisticUpdate((store, { id }) =>
    setSourceList(store, (list) => list.filter((source) => source._id !== id))
  );

/** `({ id })` -> `{ status, body }`: posts a synthetic event to the source. */
export const useSendTestEvent = () => useAction(api.signalSources.sendTest);

export const useConnectPosthog = () =>
  useAction(api.signalSources.connectPosthog);
/** PostHog with the PostHog integration's OAuth sign-in instead of an API key. */
export const useConnectPosthogWithIntegration = () =>
  useAction(api.signalSources.connectPosthogWithIntegration);

export interface PosthogProjectOptions {
  /** API host of the account's cloud (US or EU). */
  host: string;
  projects: Array<{ id: string; name: string; organization: string }>;
}

/** Projects the signed-in PostHog account can reach (null connection: idle). */
export const usePosthogProjects = (connectionId: string | null) => {
  const listProjects = useAction(api.signalSources.posthogProjectOptions);
  return useQuery({
    queryKey: ["signals", "posthog-projects", connectionId],
    queryFn: (): Promise<PosthogProjectOptions> =>
      listProjects({
        connectionId: connectionId as Id<"integrationConnections">,
      }),
    enabled: connectionId !== null,
    retry: false,
    staleTime: 60_000,
  });
};
export const useConnectVercel = () =>
  useAction(api.signalSources.connectVercel);
export const useConnectLinear = () =>
  useAction(api.signalSources.connectLinear);
