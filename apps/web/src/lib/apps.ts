import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { appOfContent } from "@handoff/backend/convex/appContent";
import type {
  ComputerSnapshot,
  StoredRecord,
} from "@handoff/backend/convex/appData";
import type {
  AppAccent,
  AppActionRef,
  AppActionSpec,
  AppDefinition,
  Tone,
} from "@handoff/backend/convex/appModel";
import { HISTORY_MAX } from "@handoff/backend/convex/appModel";
import type { ArtifactContent } from "@handoff/backend/convex/artifactModel";
import { useQuery } from "@tanstack/react-query";
import { useAction } from "convex/react";
import type { CSSProperties } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
    "--chart-1": hue,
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
