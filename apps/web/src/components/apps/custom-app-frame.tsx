import type { AppInputs, Row } from "@handoff/backend/convex/appData";
import { evaluateSources, recordRow } from "@handoff/backend/convex/appData";
import type { ResolvedPath } from "@handoff/backend/convex/appFiles";
import {
  appFilesOf,
  isPagePath,
  resolveAppPath,
} from "@handoff/backend/convex/appFiles";
import type { CustomApp } from "@handoff/backend/convex/appModel";
import type { CellValue } from "@handoff/backend/convex/artifactModel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { IntegrationSourceState } from "#/lib/apps.ts";
import { isBlocked } from "#/lib/apps.ts";
import type { ThemeVars } from "#/lib/custom-app.ts";
import { customAppSrcDoc, themeVarsOf } from "#/lib/custom-app.ts";
import { customAppPageDoc } from "#/lib/custom-app-files.ts";
import type { AppHandlers } from "./app-runtime.tsx";

// A custom app (lib/custom-app.ts) in its sandboxed frame, and the parent
// side of its bridge: every request is checked against the app's own
// definition (its collections, sources and named agent actions) and
// answered with the same data and handlers a spec app uses. A multi-file
// app (appFiles.ts) shows one page at a time: a link to another page asks
// to navigate, and that page is drawn as the frame's new document.

const RECORD_IDS_MAX = 1000;
const TRAIL_MAX = 50;

interface BridgeRequest {
  handoff: 1;
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

const isRequest = (raw: unknown): raw is BridgeRequest =>
  typeof raw === "object" &&
  raw !== null &&
  (raw as { handoff?: unknown }).handoff === 1 &&
  typeof (raw as { id?: unknown }).id === "number" &&
  typeof (raw as { method?: unknown }).method === "string";

const text = (raw: unknown): string => (typeof raw === "string" ? raw : "");

const cellValues = (raw: unknown): Record<string, CellValue> => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("values must be an object of field -> value");
  }
  const out: Record<string, CellValue> = {};
  for (const [key, item] of Object.entries(raw)) {
    if (
      item === null ||
      typeof item === "string" ||
      typeof item === "number" ||
      typeof item === "boolean"
    ) {
      out[key] = item;
    }
  }
  return out;
};

const idList = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? raw
        .filter((item): item is string => typeof item === "string")
        .slice(0, RECORD_IDS_MAX)
    : [];

export interface BridgeDeps {
  app: CustomApp;
  /** Steps back a page (multi-file apps); false when there's none. */
  back?: () => boolean;
  handlers: AppHandlers;
  inputs: AppInputs;
  /** Live integration sources as read now (a blocked one rejects source()). */
  integrations?: Record<string, IntegrationSourceState>;
  /** Opens another page (multi-file apps): its path. Throws if there's none. */
  navigate?: (href: string) => string;
  today: string;
}

/** Why a live integration source has no rows now, as the app's error. */
const blockedMessage = (state: IntegrationSourceState | undefined) => {
  if (!isBlocked(state)) {
    return null;
  }
  if (state.status === "not_connected") {
    return `Connect ${state.name} to see this (not connected).`;
  }
  if (state.status === "expired") {
    return `Reconnect ${state.name} to see this (sign-in expired).`;
  }
  return state.message;
};

const knownCollection = (app: CustomApp, raw: unknown): string => {
  const name = text(raw);
  if (!app.collections?.[name]) {
    throw new Error(`This app has no collection "${name}".`);
  }
  return name;
};

const recordIn = (deps: BridgeDeps, collection: string, id: string) => {
  if (
    !(deps.inputs.collections[collection] ?? []).some((each) => each._id === id)
  ) {
    throw new Error(`No record "${id}" in ${collection}.`);
  }
};

/** A source's rows now, or why there are none (a blocked integration). */
const sourceRows = (deps: BridgeDeps, params: Record<string, unknown>) => {
  const { app, inputs } = deps;
  const id = text(params.id);
  if (!app.sources?.[id]) {
    throw new Error(`This app has no source "${id}".`);
  }
  const blocked = blockedMessage(deps.integrations?.[id]);
  if (blocked) {
    throw new Error(blocked);
  }
  const rows: Row[] = evaluateSources(app, inputs, {}, deps.today)[id] ?? [];
  return rows;
};

/** Runs one of the app's actions. */
const runAction = async (
  deps: BridgeDeps,
  params: Record<string, unknown>
): Promise<unknown> => {
  const { app, handlers } = deps;
  const action = text(params.action);
  const spec = app.actions?.[action];
  if (spec?.kind === "ask_agent") {
    const typed = text(params.text);
    return await handlers.ask(action, {
      recordIds: idList(params.recordIds),
      ...(typed ? { text: typed } : {}),
    });
  }
  if (spec?.kind === "refresh") {
    await handlers.refresh(spec.source);
    return true;
  }
  if (spec?.kind === "open_url") {
    await handlers.openUrl(spec.url);
    return true;
  }
  throw new Error(`This app has no agent action "${action}".`);
};

/** Answers one bridge request (exported for tests). */
export const answerBridge = async (
  deps: BridgeDeps,
  method: string,
  params: Record<string, unknown>
): Promise<unknown> => {
  const { app, handlers, inputs } = deps;
  switch (method) {
    case "records.list": {
      const name = knownCollection(app, params.collection);
      return (inputs.collections[name] ?? []).map(recordRow);
    }
    case "records.add": {
      const name = knownCollection(app, params.collection);
      await handlers.addRecord(name, cellValues(params.values));
      return true;
    }
    case "records.update": {
      const name = knownCollection(app, params.collection);
      const id = text(params.id);
      recordIn(deps, name, id);
      await handlers.updateRecord(id, cellValues(params.values));
      return true;
    }
    case "records.remove": {
      const name = knownCollection(app, params.collection);
      const ids = idList(params.ids);
      for (const id of ids) {
        recordIn(deps, name, id);
      }
      await handlers.deleteRecords(ids);
      return ids.length;
    }
    case "source":
      return sourceRows(deps, params);
    case "run":
      return await runAction(deps, params);
    case "navigate": {
      if (!deps.navigate) {
        throw new Error("This app has one page.");
      }
      return deps.navigate(text(params.href));
    }
    case "back":
      return deps.back?.() ?? false;
    default:
      throw new Error(`Unknown request "${method}".`);
  }
};

const modeOf = (): string =>
  document.documentElement.classList.contains("dark") ? "dark" : "light";

/** The page a multi-file app should show: `at`, or its entry when that's gone. */
export const pageToShow = (
  files: Record<string, string>,
  entry: string,
  at: ResolvedPath | null
): ResolvedPath =>
  at && files[at.path] !== undefined
    ? at
    : { path: entry, search: "", hash: "" };

/** Where a link from `from` goes in the app, or why it can't. */
export const pageOfLink = (
  files: Record<string, string>,
  from: string,
  href: string
): ResolvedPath => {
  const next = resolveAppPath(from, href);
  if (!(next && files[next.path] !== undefined && isPagePath(next.path))) {
    throw new Error(`This app has no page "${href}".`);
  }
  return next;
};

export type FrameHeight = "auto" | "sm" | "md" | "lg" | "full";

/** The least a frame is tall; it grows to fit what's in it. */
const HEIGHTS: Record<FrameHeight, string> = {
  auto: "min-h-[120px]",
  sm: "min-h-[240px]",
  md: "min-h-[420px]",
  lg: "min-h-[70vh]",
  full: "min-h-[calc(100vh-220px)]",
};

/** Answers one bridge request back into the frame (a failed run is toasted too). */
const answerRequest = async (
  deps: BridgeDeps,
  target: Window,
  request: BridgeRequest
): Promise<void> => {
  const { id, method, params } = request;
  try {
    const result = await answerBridge(deps, method, params ?? {});
    target.postMessage({ handoff: 1, id, result }, "*");
  } catch (error) {
    const message = error instanceof Error ? error.message : "It didn't work.";
    target.postMessage({ handoff: 1, id, error: message }, "*");
    if (method === "run") {
      toast.error(message);
    }
  }
};

/** A frame never grows past this (a runaway page). */
const FRAME_HEIGHT_MAX = 20_000;

/** The frame telling how tall its page is now. */
const isSizeEvent = (
  data: unknown
): data is { event: "size"; handoff: 1; height: number } =>
  typeof data === "object" &&
  data !== null &&
  (data as { handoff?: unknown }).handoff === 1 &&
  (data as { event?: unknown }).event === "size" &&
  typeof (data as { height?: unknown }).height === "number" &&
  Number.isFinite((data as { height: number }).height);

/** The custom app (or a custom component), talking to Handoff through its bridge. */
export const CustomAppFrame = ({
  app,
  dir,
  handlers,
  height = "auto",
  inputs,
  integrations,
  lang,
  today,
}: BridgeDeps & {
  /** The app's direction now (its language's). */
  dir?: "ltr" | "rtl";
  height?: FrameHeight;
  /** The app's language now, as the frame's lang and window.handoff.lang. */
  lang?: string;
}) => {
  const frame = useRef<HTMLIFrameElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState<{ mode: string; vars: ThemeVars } | null>(
    null
  );
  const site = useMemo(() => (app.files ? appFilesOf(app) : null), [app]);
  const [at, setAt] = useState<ResolvedPath | null>(null);
  // The page's own height, as the frame reports it: no scroll inside a scroll.
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const trail = useRef<ResolvedPath[]>([]);
  const current = site ? pageToShow(site.files, site.entry, at) : null;

  const show = useCallback((next: ResolvedPath) => {
    if (root.current) {
      setStart({ mode: modeOf(), vars: themeVarsOf(root.current) });
    }
    setAt(next);
  }, []);
  const navigate = (href: string): string => {
    if (!(site && current)) {
      throw new Error("This app has one page.");
    }
    const next = pageOfLink(site.files, current.path, href);
    trail.current = [...trail.current, current].slice(-TRAIL_MAX);
    show(next);
    return next.path;
  };
  const back = (): boolean => {
    const previous = trail.current.at(-1);
    if (!previous) {
      return false;
    }
    trail.current = trail.current.slice(0, -1);
    show(previous);
    return true;
  };
  const deps = useRef<BridgeDeps>({
    app,
    handlers,
    inputs,
    today,
    ...(integrations ? { integrations } : {}),
  });
  deps.current = {
    app,
    handlers,
    inputs,
    today,
    ...(integrations ? { integrations } : {}),
    ...(site ? { navigate, back } : {}),
  };

  // The theme as it is when the app opens; later changes are posted in.
  useEffect(() => {
    if (root.current) {
      setStart({ mode: modeOf(), vars: themeVarsOf(root.current) });
    }
  }, []);
  useEffect(() => {
    const post = () => {
      if (root.current) {
        frame.current?.contentWindow?.postMessage(
          {
            handoff: 1,
            event: "theme",
            mode: modeOf(),
            vars: themeVarsOf(root.current),
          },
          "*"
        );
      }
    };
    const observer = new MutationObserver(post);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      const target = frame.current?.contentWindow;
      if (!target || event.source !== target) {
        return;
      }
      if (isSizeEvent(event.data)) {
        setContentHeight(Math.min(event.data.height, FRAME_HEIGHT_MAX));
        return;
      }
      if (!isRequest(event.data)) {
        return;
      }
      await answerRequest(deps.current, target, event.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Records changed (a person elsewhere, an agent): tell the app.
  const version = useMemo(
    () =>
      Object.values(inputs.collections)
        .flat()
        .reduce((most, each) => Math.max(most, each.updatedAt), 0) +
      Object.values(inputs.collections).reduce(
        (sum, each) => sum + each.length,
        0
      ),
    [inputs.collections]
  );
  useEffect(() => {
    if (version > 0) {
      frame.current?.contentWindow?.postMessage(
        { handoff: 1, event: "change", detail: { kind: "records" } },
        "*"
      );
    }
  }, [version]);

  // A live integration source was read again: tell the app.
  const liveRows = inputs.integrations;
  useEffect(() => {
    if (liveRows && Object.keys(liveRows).length > 0) {
      frame.current?.contentWindow?.postMessage(
        { handoff: 1, event: "change", detail: { kind: "sources" } },
        "*"
      );
    }
  }, [liveRows]);

  const path = current?.path;
  const search = current?.search ?? "";
  const hash = current?.hash ?? "";
  const srcDoc = useMemo(() => {
    if (!start) {
      return null;
    }
    const locale = { ...(lang ? { lang } : {}), ...(dir ? { dir } : {}) };
    if (site && path) {
      return customAppPageDoc(
        site.files,
        { path, search, hash },
        start.vars,
        start.mode,
        locale
      );
    }
    return customAppSrcDoc(app.html ?? "", start.vars, start.mode, locale);
  }, [app.html, site, path, search, hash, start, lang, dir]);
  return (
    <div className={`flex flex-1 flex-col ${HEIGHTS[height]}`} ref={root}>
      {srcDoc ? (
        <iframe
          className={`bg-background w-full flex-1 rounded-xl ${HEIGHTS[height]}`}
          data-custom-app
          data-custom-app-page={path}
          ref={frame}
          // allow-forms: a <form>'s submit event reaches the app's own
          // handler; the policy's form-action 'none' still sends nothing.
          sandbox="allow-scripts allow-forms"
          srcDoc={srcDoc}
          style={contentHeight ? { height: contentHeight } : undefined}
          title={app.name}
        />
      ) : null}
    </div>
  );
};
