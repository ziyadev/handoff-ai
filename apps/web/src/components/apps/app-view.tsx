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
  Scalar,
  SpecApp,
} from "@handoff/backend/convex/appModel";
import {
  baseLanguage,
  isLiveIntegration,
  languageOf,
  localizeApp,
  selectionKey,
  textDirection,
  translateText,
} from "@handoff/backend/convex/appModel";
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
import type { WordOf } from "#/lib/app-words.ts";
import {
  appWords,
  isEnglish,
  savedLanguage,
  saveLanguage,
} from "#/lib/app-words.ts";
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
import { BoardView, CalendarView, SheetBlock } from "./app-board.tsx";
import { ChartView, FormView, ListView } from "./app-data-views.tsx";
import { DatabasePanel } from "./app-database.tsx";
import { AppEmptyState } from "./app-empty-state.tsx";
import { AppIconTile } from "./app-icon.tsx";
import { IntegrationBanner, IntegrationGate } from "./app-integration.tsx";
import { navSections, PageNav, PageTrail, useAppNav } from "./app-nav.tsx";
import type { AppHandlers, AppRuntime, RunContext } from "./app-runtime.tsx";
import {
  blockedSourceOf,
  evalContext,
  RuntimeProvider,
  selectedIds,
} from "./app-runtime.tsx";
import { SampleRecordsBanner } from "./app-sample-records.tsx";
import { TableView } from "./app-table.tsx";
import { AskAgentDialog } from "./ask-agent-dialog.tsx";
import { CustomAppFrame } from "./custom-app-frame.tsx";
import { CustomViewBlock } from "./custom-view.tsx";
import { LanguageSwitcher } from "./language-switcher.tsx";

// An app, drawn: a spec app's pages and components over Handoff's own
// design system, or a custom app's sandboxed frame. Both read the same
// records, sources and actions (AppHandlers). A definition that can't be
// drawn shows why, never a blank page.

type AnyBlock = ComponentType<{ c: never; id: string }>;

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
  custom: CustomViewBlock,
  board: BoardView,
  calendar: CalendarView,
  sheet: SheetBlock,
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
    id: string;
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
      <Block c={component} id={id} />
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
    if (context.rows) {
      return context.rows.flatMap((row) => (row._id ? [String(row._id)] : []));
    }
    return Object.entries(runtime.app.components).flatMap(([id, each]) => {
      const key = each.type === "table" ? selectionKey(id, each) : null;
      return key ? selectedIds(runtime.state[key]) : [];
    });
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
  back: () => void;
  go: (page: string, set?: Record<string, Scalar>) => void;
}

/**
 * A record action run from a table's bulk bar: on every picked row (when it
 * names no record of its own). Null: not a bulk record action.
 */
const runOnRows = async (
  runtime: AppRuntime,
  deps: RunDeps,
  spec: AppActionSpec,
  rows: Row[] | undefined
): Promise<boolean | null> => {
  if (
    !rows ||
    (spec.kind !== "update_record" && spec.kind !== "delete_record")
  ) {
    return null;
  }
  if (spec.record !== undefined) {
    return null;
  }
  if (spec.kind === "update_record") {
    for (const row of rows) {
      // biome-ignore lint/performance/noAwaitInLoops: one record at a time, in order.
      await runtime.handlers.updateRecord(
        String(row._id),
        resolvedValues(runtime, spec.values, row)
      );
    }
    return true;
  }
  if (spec.confirm && !(await deps.askConfirm(spec.confirm))) {
    return false;
  }
  await runtime.handlers.deleteRecords(
    rows.flatMap((row) => (row._id ? [String(row._id)] : []))
  );
  return true;
};

/** Runs one action (exported for tests through SpecAppView). */
const runOne = async (
  runtime: AppRuntime,
  deps: RunDeps,
  entry: { id?: string; spec: AppActionSpec },
  context: RunContext
): Promise<boolean> => {
  const { handlers } = runtime;
  const { spec } = entry;
  const bulk = await runOnRows(runtime, deps, spec, context.rows);
  if (bulk !== null) {
    return bulk;
  }
  const ctx = evalContext(runtime, context.row);
  switch (spec.kind) {
    case "navigate": {
      const set: Record<string, Scalar> = {};
      for (const [key, raw] of Object.entries(spec.set ?? {})) {
        set[key] = resolveValue(raw, ctx);
      }
      deps.go(spec.page, set);
      return true;
    }
    case "back":
      deps.back();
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

const NO_INTEGRATIONS: Record<string, IntegrationSourceState> = {};

export interface SpecAppViewProps {
  app: SpecApp;
  computerMessage?: string | null;
  /** Why it has nothing to show yet (AppEmptyState on top), if so. */
  empty?: AppEmpty | null;
  handlers: AppHandlers;
  /** The language shown first (tests); else the person's last pick. */
  initialLanguage?: string;
  /** The page shown first (tests). */
  initialPage?: string;
  inputs: AppInputs;
  /** Live integration sources as read now (lib/apps.ts useIntegrationSources). */
  integrations?: Record<string, IntegrationSourceState>;
  /** Where the person's language choice is kept (the app's id); absent: not kept. */
  languageKey?: string;
  /** Keep the page and record shown in the window's link (reload, back). */
  linkPages?: boolean;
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
  word,
}: {
  app: AppDefinition;
  empty: AppEmpty;
  handlers: AppHandlers;
  onAddFirst?: () => void;
  onAskAgent?: () => void;
  /** Handoff's words in the app's language (absent: English). */
  word?: WordOf;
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
      word={word}
    />
  );
};

interface AppLocale {
  dir: "ltr" | "rtl" | undefined;
  language: string | null;
  languages: SpecApp["languages"];
  optionLabel: (option: string) => string;
  setLanguage: (code: string) => void;
  /** The app with its texts in the current language. */
  shown: SpecApp;
  word: WordOf;
}

/** The language an app is drawn in (the person's pick, kept per app). */
const useAppLanguage = (
  app: SpecApp,
  key: string | undefined,
  initial: string | undefined
): AppLocale => {
  const [wanted, setWanted] = useState<string | null>(
    () => initial ?? (key ? savedLanguage(key) : null)
  );
  const language = languageOf(app, wanted);
  const shown = useMemo(() => localizeApp(app, language), [app, language]);
  const word = useMemo(() => appWords(app, language), [app, language]);
  const optionLabel = useCallback(
    (option: string) => translateText(app, language, option),
    [app, language]
  );
  const setLanguage = useCallback(
    (code: string) => {
      setWanted(code);
      if (key) {
        saveLanguage(key, code);
      }
    },
    [key]
  );
  return {
    dir: language ? textDirection(language) : undefined,
    language,
    languages: app.languages,
    optionLabel,
    setLanguage,
    shown,
    word,
  };
};

/** The app's name and icon, and its language switcher when it has several. */
const AppTop = ({
  locale,
  showHeader,
}: {
  locale: AppLocale;
  showHeader: boolean;
}) => {
  const { language, languages, shown } = locale;
  const switcher =
    languages && language ? (
      <LanguageSwitcher
        current={language}
        dir={locale.dir}
        label={locale.word("language")}
        languages={languages}
        onChange={locale.setLanguage}
      />
    ) : null;
  if (!showHeader) {
    if (!switcher) {
      return null;
    }
    // The page's own header names the app in its first language: in any
    // other, the app's name is shown here in that language.
    const translated = language !== baseLanguage(shown);
    return (
      <div className="flex items-center justify-between gap-3">
        {translated ? (
          <h2 className="truncate text-lg font-semibold tracking-tight">
            {shown.name}
          </h2>
        ) : (
          <span />
        )}
        {switcher}
      </div>
    );
  }
  return (
    <header className="flex items-center gap-3">
      <AppIconTile accent={shown.accent} icon={shown.icon} size="lg" />
      <div className="flex min-w-0 flex-1 flex-col">
        <h1 className="text-xl font-semibold tracking-tight">{shown.name}</h1>
        <p className="text-fg-2 text-sm">{shown.description}</p>
      </div>
      {switcher}
    </header>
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
  initialLanguage,
  languageKey,
  linkPages = false,
  onAskAgent,
  onStateChange,
  showHeader = true,
  today = todayIso(),
  top = null,
}: SpecAppViewProps) => {
  const locale = useAppLanguage(app, languageKey, initialLanguage);
  const { language, shown, word } = locale;
  const [state, setStateMap] = useState<Record<string, Scalar>>(
    () => app.state ?? {}
  );
  const setStates = useCallback(
    (values: Record<string, Scalar>) =>
      setStateMap((before) => ({ ...before, ...values })),
    []
  );
  const nav = useAppNav({
    app,
    initialPage,
    linked: linkPages,
    setStates,
    state,
  });
  const { page } = nav;
  const navRef = useRef(nav);
  navRef.current = nav;
  const go = useCallback(
    (next: string, set?: Record<string, Scalar>) =>
      navRef.current.go(next, set),
    []
  );
  const goBack = useCallback(() => navRef.current.back(), []);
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
            { askConfirm, back: goBack, go },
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
    [app, askConfirm, go, goBack]
  );
  const render = useCallback((id: string): ReactNode => {
    const runtime = runtimeRef.current;
    return runtime ? <Node id={id} key={id} runtime={runtime} /> : null;
  }, []);
  const runtime: AppRuntime = {
    app: shown,
    language,
    optionLabel: locale.optionLabel,
    word,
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
  const current =
    shown.pages.find((each) => each.id === page) ?? shown.pages[0];
  const layout = app.nav ?? "tabs";
  const headingRaw = current?.heading
    ? resolveValue(current.heading, evalContext(runtime))
    : null;
  const pageHeading =
    headingRaw === null || headingRaw === "" || headingRaw === undefined
      ? (current?.title ?? "")
      : String(headingRaw);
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
  // The form on this very page already says how to add the first one.
  const formHere = form !== null && form.pageId === current?.id;
  const shownEmpty = useMemo((): AppEmpty | null => {
    if (!empty || formHere) {
      return null;
    }
    return empty.kind === "records"
      ? { ...empty, label: translateText(app, language, empty.label) }
      : empty;
  }, [app, empty, formHere, language]);
  const onAddFirst = useCallback(() => {
    if (!form) {
      return;
    }
    go(form.pageId);
    // Once the form's page is drawn, put the cursor in its first field.
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(
          `[data-component="${form.componentId}"] :is(${FIELD_SELECTOR})`
        )
        ?.focus();
    });
  }, [form, go]);
  return (
    <RuntimeProvider value={runtime}>
      <div
        className="@container flex min-w-0 flex-col gap-5"
        data-app={app.name}
        data-app-page={current?.id}
        dir={locale.dir}
        lang={language ?? undefined}
        style={accentStyle(app.accent)}
      >
        <AppTop locale={locale} showHeader={showHeader} />
        <IntegrationBanner onRetry={retrySource} states={integrations} />
        {top}
        {shownEmpty ? (
          <EmptyNotice
            app={shown}
            empty={shownEmpty}
            handlers={handlers}
            onAddFirst={form ? onAddFirst : undefined}
            onAskAgent={onAskAgent}
            word={isEnglish(language) ? undefined : word}
          />
        ) : null}
        <div
          className={cn(
            "flex min-w-0 gap-5",
            layout === "sidebar" ? "flex-col @3xl:flex-row" : "flex-col"
          )}
        >
          {navSections(app.pages).flatMap((each) => each.items).length > 1 ? (
            <PageNav
              app={shown}
              current={current?.id ?? ""}
              label={word("pages")}
              layout={layout}
              onPage={go}
            />
          ) : null}
          <main
            aria-label={current?.title}
            className="flex min-w-0 flex-1 flex-col gap-4"
          >
            <PageTrail
              app={shown}
              backLabel={word("back")}
              current={current?.id ?? ""}
              heading={pageHeading}
              label={word("breadcrumb")}
              nav={nav}
            />
            {(current?.children ?? []).map((id) => render(id))}
          </main>
        </div>
      </div>
      <AlertDialog onOpenChange={onOpenChange} open={confirm !== null}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.label}</AlertDialogTitle>
            <AlertDialogDescription>{word("cantUndo")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={onCancel}>
              {word("cancel")}
            </AlertDialogCancel>
            <AlertDialogAction onClick={onOk}>
              {word("remove")}
            </AlertDialogAction>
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
  linkPages = false,
  sampleRows = 0,
  showHeader = true,
}: {
  /** Offer "Ask an agent to adapt it" right away (just made from a template). */
  adapt?: boolean;
  app: AppDefinition;
  appId: AppId;
  /** Keep the page and record shown in the window's link (its own page). */
  linkPages?: boolean;
  /** Made from a template: how many of its sample records are left. */
  sampleRows?: number;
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
  const top = (
    <>
      <SampleRecordsBanner appId={appId} count={sampleRows} />
      {databasePanel}
    </>
  );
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
        {top}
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
        languageKey={appId}
        linkPages={linkPages}
        onAskAgent={onAskAgent}
        onStateChange={setViewState}
        showHeader={showHeader}
        today={today}
        top={top}
      />
      {dialog}
    </>
  );
};
