import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { isAppKind } from "@handoff/backend/convex/appContent";
import type {
  ArtifactContent,
  ArtifactField,
  ArtifactKind,
  ArtifactRef,
  CellValue,
  RowValues,
} from "@handoff/backend/convex/artifactModel";
import {
  ARTIFACT_KIND_LABELS,
  cellText,
  toCsv,
} from "@handoff/backend/convex/artifactModel";
import type { UiBlock } from "@handoff/backend/convex/uiBlockModel";
import { useQuery } from "@tanstack/react-query";
import { usePaginatedQuery } from "convex/react";

/**
 * Artifacts: what agents make for people to open beside the chat (a
 * document, a table, images, a page, a file, a form people fill in), each
 * change a version (@handoff/backend artifacts.ts). Messages carry chips for
 * them and UI blocks (buttons, a summary...) under their text. Here: the
 * data hooks and the pure helpers the panel, the chips and the blocks use.
 */

export type ArtifactId = Id<"artifacts">;

/** A message's artifacts and blocks, off its timeline row. */
export interface MessageParts {
  artifacts?: ArtifactRef[];
  blocks?: UiBlock[];
}

export const partsOf = (row: MessageParts): MessageParts => ({
  ...(row.artifacts && row.artifacts.length > 0
    ? { artifacts: row.artifacts }
    : {}),
  ...(row.blocks && row.blocks.length > 0 ? { blocks: row.blocks } : {}),
});

/** What people call each kind ("App" for a form). */
export const kindLabel = (kind: ArtifactKind): string =>
  ARTIFACT_KIND_LABELS[kind];

// ---- Data --------------------------------------------------------------------------------

export const useArtifact = (
  artifactId: ArtifactId | undefined,
  version?: number
) => {
  const { data } = useQuery({
    ...convexQuery(
      api.artifacts.get,
      artifactId
        ? { artifactId, ...(version === undefined ? {} : { version }) }
        : "skip"
    ),
    enabled: artifactId !== undefined,
  });
  const isPending: boolean = artifactId !== undefined && data === undefined;
  return { view: data ?? null, isPending };
};

export type ArtifactView = NonNullable<ReturnType<typeof useArtifact>["view"]>;

const ARTIFACT_PATH = /^\/artifacts\/(?<id>[^/]+)/u;

/** The artifact a page shows (`/artifacts/<id>`), if it is one. */
export const artifactIdOfPath = (pathname: string): ArtifactId | undefined =>
  ARTIFACT_PATH.exec(pathname)?.groups?.id as ArtifactId | undefined;

/**
 * Where an artifact's page belongs, for the top bar and the sidebar: an app
 * sits under Apps. Shares the page's own subscription (same query).
 */
export const useArtifactPlace = (artifactId: ArtifactId | undefined) => {
  const { view, isPending } = useArtifact(artifactId);
  return {
    isApp: view ? isAppKind(view.artifact.kind) : false,
    isPending,
    title: view?.artifact.title,
  };
};
export type ArtifactSummary = ArtifactView["artifact"];

const resultsQuery = convexQuery(api.artifacts.results, {});
const appsQuery = convexQuery(api.artifacts.apps, {});

export const useArtifactResults = () => {
  const { data, isPending } = useQuery(resultsQuery);
  return { artifacts: data ?? [], isPending };
};

export const useApps = () => {
  const { data } = useQuery(appsQuery);
  const isPending: boolean = data === undefined;
  return { apps: data ?? [], isPending };
};

const ENTRIES_PAGE = 30;

export const useEntries = (artifactId: ArtifactId | undefined) =>
  usePaginatedQuery(
    api.artifacts.entries,
    artifactId ? { artifactId } : "skip",
    { initialNumItems: ENTRIES_PAGE }
  );

export type ArtifactEntry = ReturnType<typeof useEntries>["results"][number];

// ---- Copy and export ---------------------------------------------------------------------

const UNSAFE_FILE_CHARS = /[\\/:*?"<>|]+/gu;

/** A file name for a download: the title without characters files can't have. */
export const fileNameOf = (title: string, extension: string): string =>
  `${title.replace(UNSAFE_FILE_CHARS, " ").trim() || "Untitled"}.${extension}`;

/** What Copy puts on the clipboard for a version. */
export const copyText = (content: ArtifactContent): string => {
  switch (content.kind) {
    case "document":
      return content.markdown;
    case "page":
      return content.html;
    case "table":
      return toCsv(content.columns, content.rows);
    case "images":
      return content.images
        .map((image) => image.path ?? image.url ?? "")
        .join("\n");
    case "file":
      return content.path;
    case "checklist":
      return content.steps
        .map((step) => `- ${step.title}${step.hint ? ` (${step.hint})` : ""}`)
        .join("\n");
    case "app":
      return content.definition;
    default:
      return content.fields.map((field) => field.label).join("\n");
  }
};

/** A form's entries as CSV, newest last, with when each was added. */
export const entriesCsv = (
  fields: readonly ArtifactField[],
  entries: readonly { createdAt: number; values: RowValues }[]
): string =>
  toCsv(
    [...fields, { key: "added", label: "Added", type: "date" }],
    [...entries]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((entry) => [
        ...fields.map((field) => entry.values[field.key] ?? null),
        new Date(entry.createdAt).toISOString().slice(0, 10),
      ])
  );

export interface Download {
  data: string;
  label: string;
  mime: string;
  name: string;
}

/** The downloads a version offers (forms add their entries' CSV in the panel). */
export const downloadsFor = (
  title: string,
  content: ArtifactContent
): Download[] => {
  switch (content.kind) {
    case "document":
      return [
        {
          label: "Markdown (.md)",
          name: fileNameOf(title, "md"),
          mime: "text/markdown",
          data: content.markdown,
        },
      ];
    case "table":
      return [
        {
          label: "Spreadsheet (.csv)",
          name: fileNameOf(title, "csv"),
          mime: "text/csv",
          // A BOM so Excel reads accents and currency signs right.
          data: `\uFEFF${toCsv(content.columns, content.rows)}`,
        },
      ];
    case "page":
      return [
        {
          label: "Web page (.html)",
          name: fileNameOf(title, "html"),
          mime: "text/html",
          data: content.html,
        },
      ];
    case "app":
      return [
        {
          label: "App definition (.json)",
          name: fileNameOf(title, "json"),
          mime: "application/json",
          data: content.definition,
        },
      ];
    default:
      return [];
  }
};

/** Saves text as a file through the browser (the desktop app's webview too). */
export const saveDownload = (download: Download) => {
  const blob = new Blob([download.data], { type: download.mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = download.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// ---- Forms -------------------------------------------------------------------------------

/** Today as YYYY-MM-DD in the person's own zone (a date field's default). */
export const todayIso = (now: Date = new Date()): string => {
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
};

/** A blank entry: today in date fields, nothing else filled in. */
export const blankEntry = (
  fields: readonly ArtifactField[],
  now: Date = new Date()
): Record<string, string> =>
  Object.fromEntries(
    fields.map((field) => [
      field.key,
      field.type === "date" ? todayIso(now) : "",
    ])
  );

/**
 * What the form sends: typed text as the server takes it (numbers as
 * numbers, yes/no as booleans, empty left out).
 */
export const entryValues = (
  fields: readonly ArtifactField[],
  draft: Record<string, string>
): Record<string, CellValue> => {
  const values: Record<string, CellValue> = {};
  for (const field of fields) {
    const raw = (draft[field.key] ?? "").trim();
    if (raw === "") {
      continue;
    }
    if (field.type === "number" || field.type === "money") {
      const number = Number(raw.replaceAll(",", ""));
      values[field.key] = Number.isFinite(number) ? number : raw;
    } else if (field.type === "yesno") {
      values[field.key] = raw === "yes";
    } else {
      values[field.key] = raw;
    }
  }
  return values;
};

/** A cell as people read it ("$12.50", "Yes", "28 Dec"). */
export const shownCell = (
  field: ArtifactField | undefined,
  value: CellValue | undefined
): string => cellText(field, value ?? null);

/** The fields people fill in first (required ones), then the rest. */
export const missingRequired = (
  fields: readonly ArtifactField[],
  values: Record<string, CellValue>
): ArtifactField[] =>
  fields.filter(
    (field) => field.required === true && values[field.key] === undefined
  );

// ---- Pages -------------------------------------------------------------------------------

/**
 * The policy a page artifact runs under: its own inline scripts and styles,
 * images and fonts inlined as data, and no network at all (no fetch, no
 * forms, no frames, no remote images that could carry data out).
 */
export const PAGE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'";

const DOCTYPE = /^\s*<!doctype[^>]*>/iu;

/**
 * A page's HTML for the sandboxed iframe: the policy above as the very first
 * element (after any doctype), so nothing in the page runs before it. The
 * iframe itself has `sandbox="allow-scripts"` (no same-origin: no access to
 * Handoff, its storage or the parent window).
 */
export const sandboxedSrcDoc = (html: string): string => {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}">`;
  const doctype = DOCTYPE.exec(html)?.[0] ?? "<!doctype html>";
  const rest = html.replace(DOCTYPE, "");
  return `${doctype}${meta}<meta charset="utf-8">${rest}`;
};
