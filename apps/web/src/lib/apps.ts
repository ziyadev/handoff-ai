import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { appOfContent } from "@handoff/backend/convex/appContent";
import type {
  ComputerSnapshot,
  Row,
  StoredRecord,
} from "@handoff/backend/convex/appData";
import { integrationRefreshSeconds } from "@handoff/backend/convex/appData";
import type { IntegrationSourceResult } from "@handoff/backend/convex/appIntegrations";
import type {
  AppAccent,
  AppActionRef,
  AppActionSpec,
  AppDefinition,
  Tone,
} from "@handoff/backend/convex/appModel";
import {
  HISTORY_MAX,
  isLiveIntegration,
} from "@handoff/backend/convex/appModel";
import type { ArtifactContent } from "@handoff/backend/convex/artifactModel";
import type { DatabaseSourceResult } from "@handoff/backend/convex/databases";
import { useQuery } from "@tanstack/react-query";
import { useAction } from "convex/react";
import type { CSSProperties } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { integrationConnectionsQuery } from "#/lib/integrations.ts";

/**
 * Apps (@handoff/backend appModel.ts): an agent's app definition, drawn by
 * components/apps. Here: reading the definition off a version, the accent
 * as theme variables, and the data hooks (records, the computer).
 */

export type AppId = Id<"artifacts">;

/** The app a version holds (a form reads as one), or why it can't be drawn. */
export const appOfVersion = (content: ArtifactContent, title: string) =>
  appOfContent(content, title);

const HUE_VARS: Record<Exclude<AppAccent, "brand">, string> = {
  green: "var(--green)",
  amber: "var(--amber)",
  red: "var(--red)",
  blue: "var(--blue)",
  violet: "var(--violet)",
  teal: "var(--teal)",
  rose: "var(--rose)",
  orange: "var(--orange)",
  gray: "var(--gray)",
};

/** The chart series after the accent: never the accent's own hue again. */
const CHART_HUES: readonly Exclude<AppAccent, "brand" | "gray">[] = [
  "green",
  "amber",
  "blue",
  "teal",
  "rose",
  "violet",
];
const CHART_SERIES = 4;

const chartSeries = (accent: Exclude<AppAccent, "brand">) => {
  const rest = CHART_HUES.filter((hue) => hue !== accent);
  const series: Record<string, string> = { "--chart-1": HUE_VARS[accent] };
  for (const [index, hue] of rest.slice(0, CHART_SERIES - 1).entries()) {
    series[`--chart-${index + 2}`] = HUE_VARS[hue];
  }
  return series;
};

/**
 * An app's accent as theme tokens on its root: everything inside that uses
 * the brand (focus rings, progress, the first chart series, tinted tiles)
 * takes the app's colour, still one of the theme's hues, light and dark.
 */
export const accentStyle = (accent: AppAccent): CSSProperties => {
  if (accent === "brand") {
    return {};
  }
  const hue = HUE_VARS[accent];
  return {
    "--brand": hue,
    "--brand-strong": hue,
    "--brand-soft": `color-mix(in oklch, ${hue} 11%, transparent)`,
    "--brand-line": `color-mix(in oklch, ${hue} 38%, transparent)`,
    "--ring": hue,
    ...chartSeries(accent),
  } as CSSProperties;
};

/** A tone as a hue variable (badges, stats, list marks). */
export const toneVar = (tone: Tone | undefined): string | null => {
  if (!tone || tone === "neutral") {
    return null;
  }
  return tone === "accent" ? "var(--brand)" : `var(--${tone})`;
};

/** The named action an action ref points to, flattened in order. */
export const actionSpecs = (
  app: AppDefinition,
  ref: AppActionRef | undefined
): { id?: string; spec: AppActionSpec }[] => {
  if (ref === undefined) {
    return [];
  }
  const items = Array.isArray(ref) ? ref : [ref];
  return items.flatMap((item) => {
    if (typeof item !== "string") {
      return [{ spec: item }];
    }
    const spec = app.actions?.[item];
    return spec ? [{ id: item, spec }] : [];
  });
};

// ---- Records ---------------------------------------------------------------------------------

const NO_RECORDS: Record<string, StoredRecord[]> = {};

/** An app's records, live, for the collections it reads. */
export const useAppRecords = (appId: AppId, collections: readonly string[]) => {
  const key = [...collections].sort();
  const { data } = useQuery({
    ...convexQuery(
      api.apps.records,
      key.length > 0 ? { artifactId: appId, collections: key } : "skip"
    ),
    enabled: key.length > 0,
  });
  return {
    records: (data as Record<string, StoredRecord[]> | undefined) ?? NO_RECORDS,
    isPending: key.length > 0 && data === undefined,
  };
};

/**
 * Why there are no computer readings: `elsewhere`, this Handoff isn't on
 * the computer the app reads (e.g. the web app); `failed`, reading broke.
 */
export type ComputerProblem = "elsewhere" | "failed";

// ---- The computer ----------------------------------------------------------------------------

/**
 * This computer's readings while the app is open: one now, then one every
 * `seconds` (the fastest any computer source asks for), the newest last.
 * `refresh()` reads one right away.
 */
export const useComputerReadings = (appId: AppId, seconds: number | null) => {
  const read = useAction(api.apps.computerSnapshot);
  const [snapshots, setSnapshots] = useState<ComputerSnapshot[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [reason, setReason] = useState<ComputerProblem | null>(null);
  const busy = useRef<boolean>(false);
  const refresh = useCallback(async () => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    try {
      const result = await read({ artifactId: appId });
      if (result.ok) {
        setMessage(null);
        setReason(null);
        setSnapshots((current) =>
          [...current, result.snapshot].slice(-HISTORY_MAX)
        );
      } else {
        setMessage(result.message);
        setReason(result.reason ?? "failed");
      }
    } catch {
      setMessage("Couldn't read this computer. Try again in a moment.");
      setReason("failed");
    } finally {
      busy.current = false;
    }
  }, [appId, read]);
  useEffect(() => {
    if (seconds === null) {
      return;
    }
    refresh().catch(() => undefined);
    const timer = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [refresh, seconds]);
  return useMemo(
    () => ({ snapshots, message, reason, refresh }),
    [message, reason, refresh, snapshots]
  );
};

// ---- Live integration sources -------------------------------------------------------------

/** A live integration source as the app shows it now. */
export type IntegrationSourceState =
  | { status: "loading" }
  | IntegrationSourceResult
  // A database source (lib/app-databases.ts) reads the same way.
  | DatabaseSourceResult;

const NO_ROWS: Record<string, readonly Row[]> = {};

/** Whether a source state stops the app showing data ("Connect", an error). */
export const isBlocked = (
  state: IntegrationSourceState | undefined
): state is Exclude<
  IntegrationSourceState,
  { status: "loading" } | { status: "ok" }
> => state !== undefined && state.status !== "loading" && state.status !== "ok";

/**
 * An app's live integration sources (appIntegrations.ts), read with the
 * viewer's own connection: once when the app opens, then at each source's
 * refresh_seconds, again whenever one of its integrations is connected,
 * reconnected or re-checked, and on `refresh(sourceId)`.
 */
export const useIntegrationSources = (appId: AppId, app: AppDefinition) => {
  const read = useAction(api.appIntegrations.integrationSource);
  const seconds = useMemo(() => integrationRefreshSeconds(app), [app]);
  const schedule = JSON.stringify(seconds);
  const integrations = useMemo(
    () =>
      new Set(
        Object.values(app.sources ?? {}).flatMap((source) =>
          isLiveIntegration(source) ? [source.integration] : []
        )
      ),
    [app]
  );
  const { data: connections } = useQuery({
    ...integrationConnectionsQuery,
    enabled: integrations.size > 0,
  });
  // Changes when one of the app's integrations connects or its tools are re-read.
  const connectionKey = (connections ?? [])
    .filter((each) => integrations.has(each.integrationId))
    .map(
      (each) =>
        `${each.id}:${each.health}:${each.toolCount ?? ""}:${each.disabledTools.length}`
    )
    .sort()
    .join(",");
  const [states, setStates] = useState<Record<string, IntegrationSourceState>>(
    {}
  );
  const busy = useRef<Set<string>>(new Set());
  const refresh = useCallback(
    async (sourceId: string) => {
      if (busy.current.has(sourceId)) {
        return;
      }
      busy.current.add(sourceId);
      setStates((current) =>
        current[sourceId]
          ? current
          : { ...current, [sourceId]: { status: "loading" } }
      );
      try {
        const result = await read({ artifactId: appId, sourceId });
        setStates((current) => ({ ...current, [sourceId]: result }));
      } catch {
        setStates((current) => ({
          ...current,
          [sourceId]: {
            status: "error",
            integration: "",
            name: "",
            message: "Couldn't read this right now. Try again in a moment.",
          },
        }));
      } finally {
        busy.current.delete(sourceId);
      }
    },
    [appId, read]
  );
  // A new plan (and a read now) when the schedule or a connection changes,
  // e.g. right after someone pressed "Connect".
  const plan = useMemo(
    () => ({
      asks: JSON.parse(schedule) as Record<string, number>,
      connectionKey,
    }),
    [connectionKey, schedule]
  );
  useEffect(() => {
    const timers = Object.entries(plan.asks).map(([sourceId, every]) => {
      refresh(sourceId).catch(() => undefined);
      return window.setInterval(() => {
        refresh(sourceId).catch(() => undefined);
      }, every * 1000);
    });
    return () => {
      for (const timer of timers) {
        window.clearInterval(timer);
      }
    };
  }, [plan, refresh]);
  const rows = useMemo(() => {
    const out: Record<string, readonly Row[]> = {};
    for (const [sourceId, state] of Object.entries(states)) {
      if (state.status === "ok") {
        out[sourceId] = state.rows;
      }
    }
    return Object.keys(out).length > 0 ? out : NO_ROWS;
  }, [states]);
  return useMemo(() => ({ states, rows, refresh }), [refresh, rows, states]);
};

/** Where "Connect <name>" goes: the integration's connect steps. */
export const connectIntegrationHref = (integration: string) =>
  `/settings/connections?mcp=${encodeURIComponent(integration)}&connect=1#tools`;
