import type { AppInputs, Row } from "@handoff/backend/convex/appData";
import { evaluateSources, recordRow } from "@handoff/backend/convex/appData";
import type { CustomApp } from "@handoff/backend/convex/appModel";
import type { CellValue } from "@handoff/backend/convex/artifactModel";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { IntegrationSourceState } from "#/lib/apps.ts";
import { isBlocked } from "#/lib/apps.ts";
import type { ThemeVars } from "#/lib/custom-app.ts";
import { customAppSrcDoc, themeVarsOf } from "#/lib/custom-app.ts";
import type { AppHandlers } from "./app-runtime.tsx";

// A custom app (lib/custom-app.ts) in its sandboxed frame, and the parent
// side of its bridge: every request is checked against the app's own
// definition (its collections, sources and named agent actions) and
// answered with the same data and handlers a spec app uses.

const RECORD_IDS_MAX = 1000;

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
  handlers: AppHandlers;
  inputs: AppInputs;
  /** Live integration sources as read now (a blocked one rejects source()). */
  integrations?: Record<string, IntegrationSourceState>;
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
    case "source": {
      const id = text(params.id);
      if (!app.sources?.[id]) {
        throw new Error(`This app has no source "${id}".`);
      }
      const blocked = blockedMessage(deps.integrations?.[id]);
      if (blocked) {
        throw new Error(blocked);
      }
      const rows: Row[] =
        evaluateSources(app, inputs, {}, deps.today)[id] ?? [];
      return rows;
    }
    case "run": {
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
    }
    default:
      throw new Error(`Unknown request "${method}".`);
  }
};

const modeOf = (): string =>
  document.documentElement.classList.contains("dark") ? "dark" : "light";

/** The custom app, full size, talking to Handoff through its bridge. */
export const CustomAppFrame = ({
  app,
  handlers,
  inputs,
  integrations,
  today,
}: BridgeDeps) => {
  const frame = useRef<HTMLIFrameElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState<{ mode: string; vars: ThemeVars } | null>(
    null
  );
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
      if (!target || event.source !== target || !isRequest(event.data)) {
        return;
      }
      const { id, method, params } = event.data;
      try {
        const result = await answerBridge(deps.current, method, params ?? {});
        target.postMessage({ handoff: 1, id, result }, "*");
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "It didn't work.";
        target.postMessage({ handoff: 1, id, error: message }, "*");
        if (method === "run") {
          toast.error(message);
        }
      }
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

  const srcDoc = useMemo(
    () => (start ? customAppSrcDoc(app.html, start.vars, start.mode) : null),
    [app.html, start]
  );
  return (
    <div className="flex min-h-[70vh] flex-1 flex-col" ref={root}>
      {srcDoc ? (
        <iframe
          className="bg-background min-h-[70vh] w-full flex-1 rounded-xl border"
          data-custom-app
          ref={frame}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          title={app.name}
        />
      ) : null}
    </div>
  );
};
