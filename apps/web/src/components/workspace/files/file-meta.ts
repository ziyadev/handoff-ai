import type { ChangeStatus, RepoNode } from "#/lib/mock-workspace.ts";

// Small, pure helpers shared by the Files tab pieces (tree, tabs, quick open,
// viewer header).

export const statusLetter: Record<ChangeStatus, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
};

export const statusLabel: Record<ChangeStatus, string> = {
  added: "Added",
  modified: "Modified",
  deleted: "Deleted",
};

/** Semantic text colour per git status (DESIGN.md: green / amber / red). */
export const statusTone: Record<ChangeStatus, string> = {
  added: "text-green",
  modified: "text-amber",
  deleted: "text-red",
};

/** `src/payments/format.ts` → `{ dir: "src/payments", name: "format.ts" }`. */
export const splitPath = (path: string) => {
  const slash = path.lastIndexOf("/");
  return slash < 0
    ? { dir: "", name: path }
    : { dir: path.slice(0, slash), name: path.slice(slash + 1) };
};

/** Every file path in a repo tree, depth-first in tree order. */
export const filePaths = (nodes: RepoNode[]): string[] =>
  nodes.flatMap((node) =>
    node.type === "file" ? [node.path] : filePaths(node.children ?? [])
  );

/** Parent directories of `path`, outermost first (`a/b/c.ts` → `a`, `a/b`). */
export const ancestorsOf = (path: string): string[] => {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
};

const languageByExtension: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TypeScript JSX",
  js: "JavaScript",
  jsx: "JavaScript JSX",
  json: "JSON",
  md: "Markdown",
  yml: "YAML",
  yaml: "YAML",
  css: "CSS",
  sql: "SQL",
};

/** Human label for the viewer header ("TypeScript"), from the extension. */
export const languageLabel = (path: string): string => {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  return languageByExtension[extension] ?? "Plain text";
};

const TRAILING_NEWLINE = /\n$/u;

/** 1-based count of lines, ignoring a single trailing newline. */
export const lineCount = (contents: string): number =>
  contents.length === 0
    ? 0
    : contents.replace(TRAILING_NEWLINE, "").split("\n").length;
