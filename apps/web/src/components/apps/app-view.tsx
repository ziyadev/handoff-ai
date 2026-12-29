import { api } from "@handoff/backend/convex/_generated/api";
import type { AppInputs, Row } from "@handoff/backend/convex/appData";
import {
  collectionsRead,
  computerRefreshSeconds,
  evaluateSources,
  holds,
  resolveValue,
} from "@handoff/backend/convex/appData";
import type {
  AppActionRef,
  AppActionSpec,
  AppDefinition,
  AppPage,
  Scalar,
  SpecApp,
} from "@handoff/backend/convex/appModel";
import { isLiveIntegration } from "@handoff/backend/convex/appModel";
import type { CellValue } from "@handoff/backend/convex/artifactModel";
import { Alert02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { ComponentType, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useDatabaseSources } from "#/lib/app-databases.ts";
import type { AppEmpty } from "#/lib/app-empty.ts";
import { appEmptyState, askAgentPrompt } from "#/lib/app-empty.ts";
import type { AppId, IntegrationSourceState } from "#/lib/apps.ts";
import {
  accentStyle,
  actionSpecs,
  useAppRecords,
  useComputerReadings,
  useIntegrationSources,
} from "#/lib/apps.ts";
import { todayIso } from "#/lib/artifacts.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { openUrl } from "#/lib/ui-actions.ts";
import {
  AlertBlock,
  BadgeBlock,
  ButtonBlock,
  CardBlock,
  ChatInputBlock,
  DividerBlock,
  GridBlock,
  HeadingBlock,
  ImageBlock,
  InputBlock,
  KeyValueBlock,
  MarkdownBlock,
  ProgressBlock,
  SegmentedBlock,
  SelectBlock,
  StackBlock,
  StatBlock,
  TabsBlock,
  TextBlock,
} from "./app-blocks.tsx";
import { ChartView, FormView, ListView, TableView } from "./app-data-views.tsx";
import { DatabasePanel } from "./app-database.tsx";
import { AppEmptyState } from "./app-empty-state.tsx";
import { AppIconTile, glyphOf } from "./app-icon.tsx";
import { IntegrationBanner, IntegrationGate } from "./app-integration.tsx";
import type { AppHandlers, AppRuntime, RunContext } from "./app-runtime.tsx";
import {
  blockedSourceOf,
  evalContext,
  RuntimeProvider,
  selectedIds,
} from "./app-runtime.tsx";
import { AskAgentDialog } from "./ask-agent-dialog.tsx";
import { CustomAppFrame } from "./custom-app-frame.tsx";

// An app, drawn: a spec app's pages and components over Handoff's own
// design system, or a custom app's sandboxed frame. Both read the same
// records, sources and actions (AppHandlers). A definition that can't be
// drawn shows why, never a blank page.

type AnyBlock = ComponentType<{ c: never }>;

const BLOCKS: Record<SpecApp["components"][string]["type"], AnyBlock> = {
  stack: StackBlock,
  grid: GridBlock,
  card: CardBlock,
  tabs: TabsBlock,
  heading: HeadingBlock,
  text: TextBlock,
  markdown: MarkdownBlock,
  stat: StatBlock,
  progress: ProgressBlock,
  badge: BadgeBlock,
  alert: AlertBlock,
  key_value: KeyValueBlock,
  table: TableView,
  list: ListView,
  chart: ChartView,
  form: FormView,
  input: InputBlock,
  select: SelectBlock,
  segmented: SegmentedBlock,
  button: ButtonBlock,
  chat_input: ChatInputBlock,
  image: ImageBlock,
  divider: DividerBlock,
} as Record<SpecApp["components"][string]["type"], AnyBlock>;

/** Why an app can't be drawn, plainly, with what to do. */
export const AppProblem = ({ message }: { message: string }) => (
  <div
    className="flex items-start gap-3 rounded-xl border border-dashed p-4"
    role="alert"
  >
    <span className="text-amber grid size-8 shrink-0 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--amber)_12%,transparent)] [&_svg]:size-4">
      <Icon icon={Alert02Icon} />
    </span>
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-sm font-medium">This app can't be shown</p>
      <p className="text-fg-2 text-sm break-words">{message}</p>
      <p className="text-fg-3 text-xs">
        Ask the agent that made it to fix it; its earlier versions still work.
      </p>
    </div>
  </div>
);

/**
 * Components that show a source's values and have no Connect state of their
 * own: one bound to a source that can't be read now shows the gate instead
 * (stat, table, list and chart say it inside themselves).
 */
const GATED_HERE: ReadonlySet<string> = new Set([
  "progress",
  "key_value",
  "badge",
  "text",
  "markdown",
  "alert",
]);

const Node = ({ id, runtime }: { id: string; runtime: AppRuntime }) => {
  const component = runtime.app.components[id];
  if (!component) {
    return null;
  }
  const rule = component.show_if;
  if (rule) {
    const ctx = evalContext(runtime);
    if (
      !holds(
        resolveValue(rule.left, ctx),
        rule.op,
        resolveValue(rule.right, ctx)
      )
    ) {
      return null;
    }
  }
  const Block = BLOCKS[component.type] as ComponentType<{
    c: typeof component;
  }>;
  const blocked = GATED_HERE.has(component.type)
    ? blockedSourceOf(runtime, component)
    : null;
  if (blocked) {
    return (
      <div className="contents" data-component={id}>
        <IntegrationGate state={blocked} />
      </div>
    );
  }
  return (
    <div className="contents" data-component={id}>
      <Block c={component} />
    </div>
  );
};

interface Confirm {
  label: string;
  resolve: (ok: boolean) => void;
}

const recordIdsFor = (
  runtime: AppRuntime,
  spec: Extract<AppActionSpec, { kind: "ask_agent" }>,
  context: RunContext
): string[] => {
  const pick = spec.records;
  if (!pick) {
    return [];
  }
  if (pick === "row") {
    return context.row?._id ? [String(context.row._id)] : [];
  }
  if (pick === "selected") {
    return Object.values(runtime.app.components).flatMap((each) =>
      each.type === "table" && each.selectable
        ? selectedIds(runtime.state[each.selectable])
        : []
    );
  }
  return (runtime.sources[pick.source] ?? []).flatMap((row) =>
    row._id ? [String(row._id)] : []
  );
};

const resolvedValues = (
  runtime: AppRuntime,
  values: Record<string, unknown>,
  row: Row | undefined
): Record<string, CellValue> => {
  const ctx = evalContext(runtime, row);
  const out: Record<string, CellValue> = {};
  for (const [key, raw] of Object.entries(values)) {
    out[key] = resolveValue(raw as never, ctx) as CellValue;
  }
  return out;
};

interface RunDeps {
  askConfirm: (label: string) => Promise<boolean>;
  setPage: (page: string) => void;
}

/** Runs one action (exported for tests through SpecAppView). */
const runOne = async (
  runtime: AppRuntime,
  deps: RunDeps,
  entry: { id?: string; spec: AppActionSpec },
  context: RunContext
): Promise<boolean> => {
  const { handlers } = runtime;
  const { spec } = entry;
  const ctx = evalContext(runtime, context.row);
  switch (spec.kind) {
    case "navigate":
      deps.setPage(spec.page);
      return true;
    case "set_state":
      runtime.setState(spec.key, resolveValue(spec.value, ctx));
      return true;
    case "refresh":
      await handlers.refresh(spec.source);
      return true;
    case "open_url":
      await handlers.openUrl(spec.url);
      return true;
    case "add_record":
      await handlers.addRecord(
        spec.collection,
        resolvedValues(runtime, spec.values, context.row)
      );
      return true;
    case "update_record": {
      const target = resolveValue(spec.record, ctx) ?? context.row?._id;
      if (!target) {
        return false;
      }
      await handlers.updateRecord(
        String(target),
        resolvedValues(runtime, spec.values, context.row)
      );
      return true;
    }
    case "delete_record": {
      const target = resolveValue(spec.record, ctx) ?? context.row?._id;
      if (!target) {
        return false;
      }
      if (spec.confirm && !(await deps.askConfirm(spec.confirm))) {
        return false;
      }
      await handlers.deleteRecords(String(target).split(","));
      return true;
    }
    case "ask_agent": {
      if (!entry.id) {
        return false;
      }
      const message = await handlers.ask(entry.id, {
        recordIds: recordIdsFor(runtime, spec, context),
        ...(context.text ? { text: context.text } : {}),
      });
      toast.success(message);
      return true;
    }
    default:
      return false;
  }
};

const PageNav = ({
  current,
  layout,
  onPage,
  pages,
}: {
  current: string;
  layout: "tabs" | "sidebar";
  onPage: (page: string) => void;
  pages: readonly AppPage[];
}) => (
  <nav
    aria-label="App pages"
    className={cn(
      "flex gap-1",
      layout === "sidebar"
        ? "flex-row overflow-x-auto @3xl:w-48 @3xl:shrink-0 @3xl:flex-col"
        : "bg-surface-3 w-fit flex-row overflow-x-auto rounded-lg p-0.5"
    )}
  >
    {pages.map((page) => {
      const on = page.id === current;
      return (
        <PageButton
          key={page.id}
          layout={layout}
          on={on}
          onPage={onPage}
          page={page}
        />
      );
    })}
  </nav>
);

const PageButton = ({
  layout,
  on,
  onPage,
  page,
}: {
  layout: "tabs" | "sidebar";
  on: boolean;
  onPage: (page: string) => void;
  page: AppPage;
}) => {
  const onClick = useCallback(() => onPage(page.id), [onPage, page.id]);
  return (
    <button
      aria-current={on ? "page" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-2 rounded-md text-sm font-medium transition-colors [&_svg]:size-3.5",
        layout === "sidebar" ? "h-8 px-2.5" : "h-7 px-3",
        on && layout === "sidebar" ? "bg-brand-soft text-brand" : null,
        on && layout === "tabs" ? "bg-card text-foreground shadow-sm" : null,
        on ? null : "text-fg-2 hover:bg-surface-2 hover:text-foreground"
      )}
      onClick={onClick}
      type="button"
    >
      {page.icon ? <Icon icon={glyphOf(page.icon)} /> : null}
      {page.title}
    </button>
  );
};

const NO_INTEGRATIONS: Record<string, IntegrationSourceState> = {};

export interface SpecAppViewProps {
  app: SpecApp;
  computerMessage?: string | null;
  /** Why it has nothing to show yet (AppEmptyState on top), if so. */
  empty?: AppEmpty | null;
  handlers: AppHandlers;
  /** The page shown first (tests). */
  initialPage?: string;
  inputs: AppInputs;
  /** Live integration sources as read now (lib/apps.ts useIntegrationSources). */
  integrations?: Record<string, IntegrationSourceState>;
  /** "Ask an agent to fill it" on the empty state; absent: not offered. */
  onAskAgent?: () => void;
  /** Its state changed (filters): database sources read with it. */
  onStateChange?: (state: Record<string, Scalar>) => void;
  /** Show the app's name and icon on top (off where the page has its own header). */
  showHeader?: boolean;
  today?: string;
  /** Shown under the header, above the pages (the database cards). */
  top?: ReactNode;
}

const FIELD_SELECTOR = "input, textarea, select, button[role=combobox]";

/** The source an empty state's Try again / Sync now refreshes. */
const refreshSourceOf = (
  app: AppDefinition,
  empty: AppEmpty
): string | null => {
  if (empty.kind === "integration") {
    return empty.sourceId;
  }
  if (empty.kind === "computer") {
    const found = Object.entries(app.sources ?? {}).find(
      ([, source]) => source.kind === "computer"
    );
    return found?.[0] ?? null;
  }
  return null;
};

/** The empty state with its actions wired to the app. */
const EmptyNotice = ({
  app,
  empty,
  handlers,
  onAddFirst,
  onAskAgent,
}: {
  app: AppDefinition;
  empty: AppEmpty;
  handlers: AppHandlers;
  onAddFirst?: () => void;
  onAskAgent?: () => void;
}) => {
  const sourceId = refreshSourceOf(app, empty);
  const onRefresh = useCallback(() => {
    if (sourceId) {
      handlers
        .refresh(sourceId)
        .catch((error: unknown) =>
          toast.error(threadErrorMessage(error, "That didn't work. Try again."))
        );
    }
  }, [handlers, sourceId]);
  return (
    <AppEmptyState
      app={app}
      empty={empty}
      onAddFirst={onAddFirst}
      onAsk={onAskAgent}
      onRefresh={sourceId ? onRefresh : undefined}
    />
  );
};

/** A spec app: pages, navigation, state and actions over its sources. */
export const SpecAppView = ({
  app,
  computerMessage = null,
  empty = null,
  handlers,
  initialPage,
  inputs,
  integrations = NO_INTEGRATIONS,
  onAskAgent,
  onStateChange,
  showHeader = true,
  today = todayIso(),
  top = null,
}: SpecAppViewProps) => {
  const firstPage = app.pages[0]?.id ?? "";
  const [page, setPage] = useState(
    initialPage && app.pages.some((each) => each.id === initialPage)
      ? initialPage
      : firstPage
  );
  const [state, setStateMap] = useState<Record<string, Scalar>>(
    () => app.state ?? {}
  );
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const setState = useCallback(
    (key: string, value: Scalar) =>
      setStateMap((before) => ({ ...before, [key]: value })),
    []
  );
  const sources = useMemo(
    () => evaluateSources(app, inputs, state, today),
    [app, inputs, state, today]
  );
  // A new version may add state keys (a filter): give them their first values.
  useEffect(() => {
    setStateMap((before) => {
      const missing = Object.keys(app.state ?? {}).some(
        (key) => !(key in before)
      );
      return missing ? { ...app.state, ...before } : before;
    });
  }, [app.state]);
  useEffect(() => {
    onStateChange?.(state);
  }, [onStateChange, state]);
  const retrySource = useCallback(
    (sourceId: string) => {
      handlers.refresh(sourceId).catch(() => undefined);
    },
    [handlers]
  );
  const runtimeRef = useRef<AppRuntime | null>(null);
  const askConfirm = useCallback(
    (label: string) =>
      new Promise<boolean>((resolve) => setConfirm({ label, resolve })),
    []
  );
  const run = useCallback(
    async (ref: AppActionRef, context: RunContext = {}) => {
      const runtime = runtimeRef.current;
      if (!runtime) {
        return;
      }
      try {
        for (const entry of actionSpecs(app, ref)) {
          // biome-ignore lint/performance/noAwaitInLoops: actions run in order; one may stop the rest.
          const ok = await runOne(
            runtime,
            { askConfirm, setPage },
            entry,
            context
          );
          if (!ok) {
            return;
          }
        }
      } catch (error) {
        toast.error(threadErrorMessage(error, "That didn't work. Try again."));
      }
    },
    [app, askConfirm]
  );
  const render = useCallback((id: string): ReactNode => {
    const runtime = runtimeRef.current;
    return runtime ? <Node id={id} key={id} runtime={runtime} /> : null;
  }, []);
  const runtime: AppRuntime = {
    app,
    computerMessage,
    handlers,
    inputs,
    integrations,
    render,
    run,
    setState,
    sources,
    state,
    today,
  };
  runtimeRef.current = runtime;
  const current = app.pages.find((each) => each.id === page) ?? app.pages[0];
  const layout = app.nav ?? "tabs";
  const onConfirm = useCallback(
    (ok: boolean) => {
      confirm?.resolve(ok);
      setConfirm(null);
    },
    [confirm]
  );
  const onCancel = useCallback(() => onConfirm(false), [onConfirm]);
  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        onCancel();
      }
    },
    [onCancel]
  );
  const onOk = useCallback(() => onConfirm(true), [onConfirm]);
  const form = empty?.kind === "records" ? empty.form : null;
  const onAddFirst = useCallback(() => {
    if (!form) {
      return;
    }
    setPage(form.pageId);
    // Once the form's page is drawn, put the cursor in its first field.
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(
          `[data-component="${form.componentId}"] :is(${FIELD_SELECTOR})`
        )
        ?.focus();
    });
  }, [form]);
  return (
    <RuntimeProvider value={runtime}>
      <div
        className="@container flex min-w-0 flex-col gap-5"
        data-app={app.name}
        data-app-page={current?.id}
        style={accentStyle(app.accent)}
      >
        {showHeader ? (
          <header className="flex items-center gap-3">
            <AppIconTile accent={app.accent} icon={app.icon} size="lg" />
            <div className="flex min-w-0 flex-col">
              <h1 className="text-xl font-semibold tracking-tight">
                {app.name}
              </h1>
              <p className="text-fg-2 text-sm">{app.description}</p>
            </div>
          </header>
        ) : null}
        <IntegrationBanner onRetry={retrySource} states={integrations} />
        {top}
        {empty ? (
          <EmptyNotice
            app={app}
            empty={empty}
            handlers={handlers}
            onAddFirst={form ? onAddFirst : undefined}
            onAskAgent={onAskAgent}
          />
        ) : null}
        <div
          className={cn(
            "flex min-w-0 gap-5",
            layout === "sidebar" ? "flex-col @3xl:flex-row" : "flex-col"
          )}
        >
          {app.pages.length > 1 ? (
            <PageNav
              current={current?.id ?? ""}
              layout={layout}
              onPage={setPage}
              pages={app.pages}
            />
          ) : null}
          <main
            aria-label={current?.title}
            className="flex min-w-0 flex-1 flex-col gap-4"
          >
            {(current?.children ?? []).map((id) => render(id))}
          </main>
        </div>
      </div>
      <AlertDialog onOpenChange={onOpenChange} open={confirm !== null}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.label}</AlertDialogTitle>
            <AlertDialogDescription>
              This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={onCancel}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={onOk}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </RuntimeProvider>
  );
};

// ---- Wired to Convex ----------------------------------------------------------------------

const useAppHandlers = (
  appId: AppId,
  refreshers: {
    computer: () => Promise<void>;
    integration: (sourceId: string) => Promise<void>;
    database: (sourceId: string, force?: boolean) => Promise<void>;
  },
  app: AppDefinition
): AppHandlers => {
  const {
    computer: refreshComputer,
    database: refreshDatabase,
    integration: refreshIntegration,
  } = refreshers;
  const addRow = useMutation(api.artifacts.addRow);
  const updateRow = useMutation(api.artifacts.updateRow);
  const deleteRecords = useMutation(api.apps.deleteRecords);
  const runAction = useMutation(api.apps.runAction);
  return useMemo(
    () => ({
      addRecord: async (collection, values) => {
        await addRow({ artifactId: appId, collection, values });
      },
      updateRecord: async (recordId, values) => {
        await updateRow({ rowId: recordId as never, values });
      },
      deleteRecords: async (recordIds) => {
        await deleteRecords({ artifactId: appId, recordIds });
      },
      ask: async (actionId, input) => {
        const result = await runAction({
          artifactId: appId,
          action: actionId,
          recordIds: input.recordIds,
          ...(input.text ? { text: input.text } : {}),
        });
        return result.message;
      },
      refresh: async (sourceId) => {
        const source = app.sources?.[sourceId];
        if (source?.kind === "computer") {
          await refreshComputer();
        } else if (source?.kind === "database") {
          await refreshDatabase(sourceId, true);
        } else if (isLiveIntegration(source)) {
          await refreshIntegration(sourceId);
        } else if (source?.kind === "integration") {
          const result = await runAction({
            artifactId: appId,
            refresh: sourceId,
          });
          toast.success(result.message);
        }
      },
      openUrl: async (url) => {
        await openUrl(url);
      },
    }),
    [
      addRow,
      app.sources,
      appId,
      deleteRecords,
      refreshComputer,
      refreshDatabase,
      refreshIntegration,
      runAction,
      updateRow,
    ]
  );
};

type AskMode = "adapt" | "fill";

const ASK_COPY: Record<AskMode, { description: string; title: string }> = {
  adapt: {
    title: "Ask an agent to adapt it",
    description:
      "An agent changes this app to fit how your business works. Your records stay.",
  },
  fill: {
    title: "Ask an agent to fill it",
    description:
      "Send the agent what you have, like a list, a spreadsheet or a photo, and it adds the records.",
  },
};

/** An app with its live records, computer readings and actions. */
export const AppView = ({
  adapt = false,
  app,
  appId,
  showHeader = true,
}: {
  /** Offer "Ask an agent to adapt it" right away (just made from a template). */
  adapt?: boolean;
  app: AppDefinition;
  appId: AppId;
  showHeader?: boolean;
}) => {
  const collections = useMemo(() => collectionsRead(app), [app]);
  const { records, isPending } = useAppRecords(appId, collections);
  const computer = useComputerReadings(appId, computerRefreshSeconds(app));
  const live = useIntegrationSources(appId, app);
  const today = todayIso();
  const [viewState, setViewState] = useState<Record<string, Scalar>>(() =>
    app.kind === "spec" ? (app.state ?? {}) : {}
  );
  const db = useDatabaseSources(appId, app, viewState, today);
  const refreshers = useMemo(
    () => ({
      computer: computer.refresh,
      database: db.refresh,
      integration: live.refresh,
    }),
    [computer.refresh, db.refresh, live.refresh]
  );
  const liveStates = useMemo(
    () => (db.any ? { ...live.states, ...db.states } : live.states),
    [db.any, db.states, live.states]
  );
  const liveRows = useMemo(
    () => (db.any ? { ...live.rows, ...db.rows } : live.rows),
    [db.any, db.rows, live.rows]
  );
  const databasePanel = db.any ? (
    <DatabasePanel app={app} appId={appId} live={db} />
  ) : null;
  const handlers = useAppHandlers(appId, refreshers, app);
  const inputs = useMemo<AppInputs>(
    () => ({
      collections: records,
      computer: computer.snapshots,
      integrations: liveRows,
    }),
    [computer.snapshots, liveRows, records]
  );
  const retry = useCallback(
    (sourceId: string) => {
      live.refresh(sourceId).catch(() => undefined);
    },
    [live.refresh]
  );
  const empty = useMemo(
    () =>
      appEmptyState(app, {
        records,
        recordsPending: isPending,
        computer: {
          readings: computer.snapshots.length,
          problem: computer.reason,
          message: computer.message,
        },
      }),
    [
      app,
      computer.message,
      computer.reason,
      computer.snapshots,
      isPending,
      records,
    ]
  );
  const [ask, setAsk] = useState<AskMode | null>(adapt ? "adapt" : null);
  const onAskAgent = useCallback(() => setAsk("fill"), []);
  const onAskOpenChange = useCallback((open: boolean) => {
    if (!open) {
      setAsk(null);
    }
  }, []);
  const askMode = ask ?? "fill";
  const dialog = (
    <AskAgentDialog
      description={ASK_COPY[askMode].description}
      onOpenChange={onAskOpenChange}
      open={ask !== null}
      prompt={askAgentPrompt(app, appId, askMode)}
      title={ASK_COPY[askMode].title}
    />
  );
  if (app.kind === "custom") {
    return (
      <div
        className="flex min-w-0 flex-1 flex-col gap-4"
        style={accentStyle(app.accent)}
      >
        {showHeader ? (
          <header className="flex items-center gap-3">
            <AppIconTile accent={app.accent} icon={app.icon} size="lg" />
            <div className="flex min-w-0 flex-col">
              <h1 className="text-xl font-semibold tracking-tight">
                {app.name}
              </h1>
              <p className="text-fg-2 text-sm">{app.description}</p>
            </div>
          </header>
        ) : null}
        <IntegrationBanner onRetry={retry} states={live.states} />
        {databasePanel}
        {empty ? (
          <EmptyNotice
            app={app}
            empty={empty}
            handlers={handlers}
            onAskAgent={onAskAgent}
          />
        ) : null}
        <CustomAppFrame
          app={app}
          handlers={handlers}
          inputs={inputs}
          integrations={liveStates}
          today={today}
        />
        {dialog}
      </div>
    );
  }
  // The empty state says why a computer app is blank: no note per chart too.
  const showComputerNote =
    computer.snapshots.length === 0 && empty?.kind !== "computer";
  return (
    <>
      <SpecAppView
        app={app}
        computerMessage={showComputerNote ? computer.message : null}
        empty={empty}
        handlers={handlers}
        inputs={inputs}
        integrations={liveStates}
        onAskAgent={onAskAgent}
        onStateChange={setViewState}
        showHeader={showHeader}
        today={today}
        top={databasePanel}
      />
      {dialog}
    </>
  );
};
