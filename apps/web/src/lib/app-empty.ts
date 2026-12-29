import type { StoredRecord } from "@handoff/backend/convex/appData";
import type {
  AppComponent,
  AppDefinition,
  SpecApp,
} from "@handoff/backend/convex/appModel";
import type { ComputerProblem } from "#/lib/apps.ts";

/**
 * Why an app has nothing to show yet, worked out from its definition's
 * sources (never per app), with what to do next:
 * - `computer`: it reads a computer, and this Handoff can't (`elsewhere`:
 *   open it on that computer; `failed`: try again);
 * - `integration`: an integration source that hasn't synced (Sync now);
 * - `records`: every collection is empty (add the first record, or ask an
 *   agent to fill it).
 * Null: there's something to show, or the records are still loading.
 */
export type AppEmpty =
  | { kind: "computer"; message: string; problem: ComputerProblem }
  | { integration: string; kind: "integration"; sourceId: string }
  | {
      collection: string;
      /** The form that adds one, and its page (spec apps). */
      form: { componentId: string; pageId: string } | null;
      kind: "records";
      label: string;
    };

export interface AppEmptyInputs {
  computer: {
    message: string | null;
    problem: ComputerProblem | null;
    readings: number;
  };
  records: Readonly<Record<string, readonly StoredRecord[]>>;
  recordsPending: boolean;
}

const childIds = (component: AppComponent): string[] => {
  if (component.type === "tabs") {
    return component.tabs.flatMap((tab) => tab.children);
  }
  return "children" in component ? component.children : [];
};

/** Whether `targetId` sits in the tree under `rootIds`. */
const contains = (
  app: SpecApp,
  rootIds: readonly string[],
  targetId: string
): boolean => {
  const seen = new Set<string>();
  const queue = [...rootIds];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (id === targetId) {
      return true;
    }
    const component = app.components[id];
    if (component && !seen.has(id)) {
      seen.add(id);
      queue.push(...childIds(component));
    }
  }
  return false;
};

/** The form that adds a record to `collection`, and the page it's on. */
export const formFor = (
  app: AppDefinition,
  collection: string
): { componentId: string; pageId: string } | null => {
  if (app.kind !== "spec") {
    return null;
  }
  for (const [componentId, component] of Object.entries(app.components)) {
    if (component.type === "form" && component.collection === collection) {
      const page = app.pages.find((each) =>
        contains(app, each.children, componentId)
      );
      if (page) {
        return { componentId, pageId: page.id };
      }
    }
  }
  return null;
};

const isEmpty = (
  records: AppEmptyInputs["records"],
  collection: string
): boolean => (records[collection]?.length ?? 0) === 0;

const computerEmpty = (
  app: AppDefinition,
  { computer }: AppEmptyInputs
): AppEmpty | null => {
  const readsComputer = Object.values(app.sources ?? {}).some(
    (source) => source.kind === "computer"
  );
  if (!(readsComputer && computer.readings === 0 && computer.problem)) {
    return null;
  }
  return {
    kind: "computer",
    problem: computer.problem,
    message: computer.message ?? "",
  };
};

const integrationEmpty = (
  app: AppDefinition,
  inputs: AppEmptyInputs
): AppEmpty | null => {
  for (const [sourceId, source] of Object.entries(app.sources ?? {})) {
    // Synced sources only: a live one says "Connect" itself when it can't read.
    if (
      source.kind === "integration" &&
      source.collection &&
      isEmpty(inputs.records, source.collection)
    ) {
      return { kind: "integration", integration: source.integration, sourceId };
    }
  }
  return null;
};

const recordsEmpty = (
  app: AppDefinition,
  inputs: AppEmptyInputs
): AppEmpty | null => {
  const synced = new Set(
    Object.values(app.sources ?? {}).flatMap((source) =>
      source.kind === "integration" && source.collection
        ? [source.collection]
        : []
    )
  );
  const own = Object.entries(app.collections ?? {}).filter(
    ([name]) => !synced.has(name)
  );
  if (
    own.length === 0 ||
    own.some(([name]) => !isEmpty(inputs.records, name))
  ) {
    return null;
  }
  // The collection people add to first: the first one with a form.
  const withForm = own.find(([name]) => formFor(app, name) !== null);
  const [collection, item] = withForm ?? own[0] ?? [];
  if (!(collection && item)) {
    return null;
  }
  return {
    kind: "records",
    collection,
    label: item.label,
    form: formFor(app, collection),
  };
};

/** Why the app is empty, if it is (see AppEmpty). */
export const appEmptyState = (
  app: AppDefinition,
  inputs: AppEmptyInputs
): AppEmpty | null => {
  const computer = computerEmpty(app, inputs);
  if (computer) {
    return computer;
  }
  if (inputs.recordsPending) {
    return null;
  }
  return integrationEmpty(app, inputs) ?? recordsEmpty(app, inputs);
};

const IES = /ies$/u;
const PLURAL_S = /(?<stem>[^s])s$/u;

/** "Members" -> "member", "Entries" -> "entry", "Stock" -> "stock". */
export const singularOf = (label: string): string => {
  const lower = label.trim().toLowerCase();
  if (IES.test(lower)) {
    return lower.replace(IES, "y");
  }
  return lower.replace(PLURAL_S, "$<stem>");
};

/** An integration id as people say it ("google_sheets" -> "Google Sheets"). */
export const integrationName = (id: string): string =>
  id
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

/** What an agent is asked to do when people pick "Ask an agent". */
export const askAgentPrompt = (
  app: { name: string },
  appId: string,
  mode: "adapt" | "fill"
): string =>
  mode === "adapt"
    ? `Adapt my "${app.name}" app (id ${appId}) to how my business works. Ask me what I need to track, then change its fields, pages and colours to fit.`
    : `Fill in my "${app.name}" app (id ${appId}). I'll send you what I have (a list, a spreadsheet or a photo); add it as records.`;
