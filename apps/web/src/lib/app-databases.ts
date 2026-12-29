import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Row } from "@handoff/backend/convex/appData";
import {
  databaseParams,
  databaseRefreshSeconds,
} from "@handoff/backend/convex/appData";
import type {
  AppDefinition,
  DatabaseSource,
  Scalar,
} from "@handoff/backend/convex/appModel";
import type { DatabaseSourceResult } from "@handoff/backend/convex/databases";
import { useQuery } from "@tanstack/react-query";
import { useAction, useMutation } from "convex/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppId } from "#/lib/apps.ts";

/**
 * An app's database sources (backend databases.ts): reads of another app's
 * database on this computer, read-only, run by the desktop runtime. Read
 * while the app is open and the window visible: once on open, then every
 * refresh interval (the person's own per app, else the app's, 2 minutes by
 * default), on Refresh, and when a filter changes a query's values. Nothing
 * is read while nobody looks: hidden windows and closed apps read nothing.
 */

export type DatabaseSourceState = { status: "loading" } | DatabaseSourceResult;

export const databaseConnectionsQuery = convexQuery(api.databases.list, {});

export const refreshSettingQuery = (appId: AppId) =>
  convexQuery(api.databases.refreshSetting, { artifactId: appId });

/** The refresh choices people get (seconds). */
export const REFRESH_CHOICES = [60, 120, 300, 900, 3600] as const;

export const refreshLabel = (seconds: number): string =>
  seconds < 3600 ? `Every ${Math.round(seconds / 60)} min` : "Every hour";

const NO_ROWS: Record<string, readonly Row[]> = {};
const FAILED = "Couldn't read this right now. Try again in a moment.";

/** Whether the page is visible now, and on each change. */
export const useDocumentVisible = (): boolean => {
  const [visible, setVisible] = useState(
    () =>
      typeof document === "undefined" || document.visibilityState !== "hidden"
  );
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
};

const databaseSourcesOf = (app: AppDefinition): [string, DatabaseSource][] =>
  Object.entries(app.sources ?? {}).flatMap(([id, source]) =>
    source.kind === "database" ? [[id, source] as [string, DatabaseSource]] : []
  );

export const useDatabaseSources = (
  appId: AppId,
  app: AppDefinition,
  state: Record<string, Scalar>,
  today: string
) => {
  const read = useAction(api.databases.databaseSource);
  const saveRefresh = useMutation(api.databases.setRefresh);
  const sources = useMemo(() => databaseSourcesOf(app), [app]);
  // An app that names a database but doesn't read it yet still shows its
  // Connect card (the agent finishes the app once it's connected).
  const any = sources.length > 0 || Object.keys(app.databases ?? {}).length > 0;
  const { data: setting } = useQuery({
    ...refreshSettingQuery(appId),
    enabled: any,
  });
  const { data: connections } = useQuery({
    ...databaseConnectionsQuery,
    enabled: any,
  });
  const keys = useMemo(
    () => new Set(sources.map(([, source]) => source.database)),
    [sources]
  );
  // Changes when one of the app's databases is connected again.
  const connectionKey = (connections ?? [])
    .filter((each) => keys.has(each.key))
    .map((each) => `${each._id}:${each.connectedAt}`)
    .sort()
    .join(",");
  const seconds = useMemo(
    () => databaseRefreshSeconds(app, setting ?? null),
    [app, setting]
  );
  const defaults = useMemo(
    () => (app.kind === "spec" ? (app.state ?? {}) : {}),
    [app]
  );
  const params = useMemo(
    () =>
      Object.fromEntries(
        sources.map(([id, source]) => [
          id,
          // The app's own first values fill keys the view hasn't set
          // (e.g. a version that added a filter after the page opened).
          databaseParams(source, { state: { ...defaults, ...state }, today }),
        ])
      ),
    [defaults, sources, state, today]
  );
  const paramsKey = JSON.stringify(params);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const visible = useDocumentVisible();
  const [states, setStates] = useState<Record<string, DatabaseSourceState>>({});
  const busy = useRef<Set<string>>(new Set());
  const refresh = useCallback(
    async (sourceId: string, force = false) => {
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
        const result = await read({
          artifactId: appId,
          sourceId,
          params: paramsRef.current[sourceId] ?? {},
          ...(force ? { force: true } : {}),
        });
        setStates((current) => ({ ...current, [sourceId]: result }));
      } catch {
        setStates((current) => ({
          ...current,
          [sourceId]: {
            status: "error",
            integration: "",
            name: "",
            database: "",
            code: "failed",
            message: FAILED,
          },
        }));
      } finally {
        busy.current.delete(sourceId);
      }
    },
    [appId, read]
  );
  const refreshAll = useCallback(
    async (force = false) => {
      await Promise.all(sources.map(([id]) => refresh(id, force)));
    },
    [refresh, sources]
  );
  const schedule = JSON.stringify(seconds);
  // A new plan (and a read now) when the values, the interval or a
  // connection change.
  const plan = useMemo(
    () => ({
      asks: JSON.parse(schedule) as Record<string, number>,
      connectionKey,
      paramsKey,
    }),
    [connectionKey, paramsKey, schedule]
  );
  useEffect(() => {
    // Hidden window: nothing runs; visible again: read now (the runtime's
    // cache answers if the last read is still fresh).
    if (!visible) {
      return;
    }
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
  }, [plan, refresh, visible]);
  const rows = useMemo(() => {
    const out: Record<string, readonly Row[]> = {};
    for (const [sourceId, each] of Object.entries(states)) {
      if (each.status === "ok") {
        out[sourceId] = each.rows;
      }
    }
    return Object.keys(out).length > 0 ? out : NO_ROWS;
  }, [states]);
  /** When the oldest shown read was made (null: none yet). */
  const updatedAt = useMemo(() => {
    const times = Object.values(states).flatMap((each) =>
      each.status === "ok" ? [each.fetchedAt] : []
    );
    return times.length > 0 ? Math.min(...times) : null;
  }, [states]);
  const loading = Object.values(states).some(
    (each) => each.status === "loading"
  );
  const appSeconds = useMemo(() => databaseRefreshSeconds(app), [app]);
  const setEvery = useCallback(
    async (value: number | null) => {
      await saveRefresh({ artifactId: appId, seconds: value });
    },
    [appId, saveRefresh]
  );
  return useMemo(
    () => ({
      any,
      appSeconds: Math.min(
        ...Object.values(appSeconds),
        Number.POSITIVE_INFINITY
      ),
      connections: connections ?? [],
      every: setting ?? null,
      loading,
      refresh,
      refreshAll,
      rows,
      setEvery,
      states,
      updatedAt,
    }),
    [
      any,
      appSeconds,
      connections,
      loading,
      refresh,
      refreshAll,
      rows,
      setEvery,
      setting,
      states,
      updatedAt,
    ]
  );
};

export type DatabaseSources = ReturnType<typeof useDatabaseSources>;
