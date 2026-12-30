import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type {
  ArtifactField,
  CellValue,
  RowValues,
} from "@handoff/backend/convex/artifactModel";
import { toCsv } from "@handoff/backend/convex/artifactModel";
import { useQuery } from "@tanstack/react-query";
import type { Download } from "#/lib/artifacts.ts";
import { fileNameOf } from "#/lib/artifacts.ts";

// Managing an app (components/apps/app-lifecycle-menu.tsx): what an export
// writes, and the words the delete confirmation uses. The backend side is
// packages/backend/convex/appLifecycle.ts.

export interface ExportCollection {
  fields: { key: string; label: string; type: string }[];
  label: string;
  linked: boolean;
  name: string;
}

export interface ExportRecord {
  _id: string;
  collection: string;
  createdAt: number;
  updatedAt: number;
  values: RowValues;
}

const iso = (at: number): string => new Date(at).toISOString();

/** The fields a collection's export has: its own, then any a record carries beyond them. */
const columnsOf = (
  collection: ExportCollection | undefined,
  records: readonly ExportRecord[]
): ArtifactField[] => {
  const declared = (collection?.fields ?? []) as ArtifactField[];
  const known = new Set(declared.map((field) => field.key));
  const extra = new Set<string>();
  for (const record of records) {
    for (const key of Object.keys(record.values)) {
      if (!known.has(key)) {
        extra.add(key);
      }
    }
  }
  return [
    ...declared,
    ...[...extra].map(
      (key): ArtifactField => ({ key, label: key, type: "text" })
    ),
  ];
};

/** One collection's records as CSV (a BOM so Excel reads accents), oldest first. */
export const collectionCsv = (
  collection: ExportCollection | undefined,
  records: readonly ExportRecord[]
): string => {
  const columns = columnsOf(collection, records);
  const rows = [...records]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((record): CellValue[] => [
      ...columns.map((field) => record.values[field.key] ?? null),
      iso(record.createdAt),
      iso(record.updatedAt),
    ]);
  return `\uFEFF${toCsv(
    [
      ...columns,
      { key: "_created", label: "Created", type: "text" },
      { key: "_updated", label: "Updated", type: "text" },
    ],
    rows
  )}`;
};

/** Every collection's records as JSON, with the app's name and when it was exported. */
export const appJson = (input: {
  appId: string;
  collections: readonly ExportCollection[];
  exportedAt: number;
  records: readonly ExportRecord[];
  title: string;
}): string => {
  const byName: Record<string, unknown[]> = {};
  for (const collection of input.collections) {
    if (!collection.linked) {
      byName[collection.name] = [];
    }
  }
  for (const record of input.records) {
    const list = byName[record.collection] ?? [];
    list.push({
      id: record._id,
      ...record.values,
      _created: iso(record.createdAt),
      _updated: iso(record.updatedAt),
    });
    byName[record.collection] = list;
  }
  return JSON.stringify(
    {
      app: input.title,
      appId: input.appId,
      exportedAt: iso(input.exportedAt),
      collections: byName,
    },
    null,
    2
  );
};

/** The export downloads: a JSON of everything, or one CSV per collection asked for. */
export const exportDownload = (input: {
  appId: string;
  collection?: string;
  collections: readonly ExportCollection[];
  format: "csv" | "json";
  records: readonly ExportRecord[];
  title: string;
}): Download => {
  if (input.format === "json") {
    return {
      label: "JSON",
      name: fileNameOf(input.title, "json"),
      mime: "application/json",
      data: appJson({ ...input, exportedAt: Date.now() }),
    };
  }
  const own = input.collections.filter((each) => !each.linked);
  const name = input.collection ?? own[0]?.name;
  const collection = input.collections.find((each) => each.name === name);
  const records = input.records.filter((record) => record.collection === name);
  const several = own.length > 1 && collection;
  return {
    label: "CSV",
    name: fileNameOf(
      several ? `${input.title} - ${collection.label}` : input.title,
      "csv"
    ),
    mime: "text/csv",
    data: collectionCsv(collection, records),
  };
};

const count = (value: number, word: string): string =>
  `${value.toLocaleString()} ${word}${value === 1 ? "" : "s"}`;

/** The delete confirmation's main line. */
export const deleteLine = (records: number, versions: number): string => {
  if (records === 0) {
    return `It has no records yet. Its ${count(versions, "version")} will be deleted. This can't be undone.`;
  }
  return `Its ${count(records, "record")} and ${count(versions, "version")} will be deleted for everyone in the workspace. This can't be undone.`;
};

/** "Paused: Welcome new members, Nightly import" (routines a delete pauses). */
export const pausedLine = (names: readonly string[]): string | null => {
  if (names.length === 0) {
    return null;
  }
  const shown = names.slice(0, 3).join(", ");
  const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
  return `${names.length === 1 ? "This routine works" : "These routines work"} with it and will be paused: ${shown}${more}.`;
};

const archivedQuery = convexQuery(api.artifacts.archivedApps, {});

/** Apps › Archived. */
export const useArchivedApps = () => {
  const { data } = useQuery(archivedQuery);
  const isPending: boolean = data === undefined;
  return { apps: data ?? [], isPending };
};

/** Whether an app a chat, routine or link names was deleted or archived. */
export const useAppGone = (artifactId: string | undefined) => {
  const { data } = useQuery({
    ...convexQuery(api.appLifecycle.gone, artifactId ? { artifactId } : "skip"),
    enabled: artifactId !== undefined,
  });
  return data ?? null;
};
