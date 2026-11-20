import type { GitStatusEntry } from "@pierre/trees";
import { FileTree, useFileTree, useFileTreeSearch } from "@pierre/trees/react";
import type { CSSProperties, MouseEvent } from "react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { ancestorsOf } from "#/components/workspace/files/file-meta.ts";
import type { ChangedFile } from "#/lib/mock-workspace.ts";

// The Files tab's repo tree, on @pierre/trees (path-first, virtualised, owns
// roving focus + arrow keys, git status lane and "contains changes" folder
// dots). Client-only: the module is lazy-loaded behind <ClientOnly> because
// the tree renders into a shadow root.

/** Maps the tree's CSS hooks to app tokens so it follows theme + light/dark. */
const treeStyle = {
  "--trees-bg-override": "var(--background)",
  "--trees-bg-muted-override": "var(--surface-2)",
  "--trees-fg-override": "var(--fg-2)",
  "--trees-fg-muted-override": "var(--fg-4)",
  "--trees-selected-bg-override": "var(--brand-soft)",
  "--trees-selected-fg-override": "var(--foreground)",
  "--trees-selected-focused-border-color-override": "var(--brand-line)",
  "--trees-border-color-override": "var(--border)",
  "--trees-indent-guide-bg-override": "var(--divider)",
  "--trees-focus-ring-color-override": "var(--ring)",
  "--trees-accent-override": "var(--brand)",
  "--trees-scrollbar-thumb-override": "var(--border-strong)",
  "--trees-border-radius-override": "var(--radius-md)",
  "--trees-font-family-override":
    "var(--font-sans-face), ui-sans-serif, system-ui, sans-serif",
  "--trees-font-size-override": "12.5px",
  "--trees-font-weight-regular-override": "450",
  "--trees-git-added-color-override": "var(--green)",
  "--trees-git-untracked-color-override": "var(--green)",
  "--trees-git-modified-color-override": "var(--amber)",
  "--trees-git-deleted-color-override": "var(--red)",
  "--trees-git-renamed-color-override": "var(--blue)",
  "--trees-status-added-override": "var(--green)",
  "--trees-status-untracked-override": "var(--green)",
  "--trees-status-modified-override": "var(--amber)",
  "--trees-status-deleted-override": "var(--red)",
  "--trees-status-renamed-override": "var(--blue)",
  height: "100%",
} as CSSProperties;

/** Rows a bit tighter than the 30px default, like the sidebar's compact rows. */
const ROW_HEIGHT = 28;

/** Deleted files keep the strike-through look of a removed row. */
const TREE_CSS = `
  button[data-type='item'][data-item-git-status='deleted'] [data-item-section='content'] {
    text-decoration: line-through;
    text-decoration-color: color-mix(in srgb, var(--red) 55%, transparent);
  }
`;

/** The row path under a (shadow-retargeted) pointer event, if any. */
const pathFromEvent = (event: MouseEvent<HTMLElement>) => {
  for (const target of event.nativeEvent.composedPath()) {
    if (target instanceof HTMLElement && target.dataset.itemPath) {
      return target.dataset.itemPath;
    }
  }
};

export interface RepoTreeProps {
  changes: ChangedFile[];
  /** Case-insensitive filter; empty shows everything. */
  filter: string;
  /** True for files (directories only toggle). */
  isFile: (path: string) => boolean;
  /** Reports how many files match `filter` (for the empty state). */
  onMatchCount?: (count: number) => void;
  /** Single click / Enter opens a preview tab; double click pins it. */
  onOpen: (path: string, pinned: boolean) => void;
  paths: string[];
  /** The file shown in the viewer (`?file=`). */
  selected: string | undefined;
}

const RepoTree = ({
  changes,
  filter,
  isFile,
  onMatchCount,
  onOpen,
  paths,
  selected,
}: RepoTreeProps) => {
  // The model is created once; its callbacks read the latest props via a ref.
  const latest = useRef({ isFile, onOpen, selected });
  useEffect(() => {
    latest.current = { isFile, onOpen, selected };
  });

  const gitStatus = useMemo<GitStatusEntry[]>(
    () => changes.map(({ path, status }) => ({ path, status })),
    [changes]
  );

  const { model } = useFileTree({
    paths,
    gitStatus,
    // Open the folders that hold changes (and the open file); the rest of the
    // repo starts collapsed so the diff is what you see first. Read once.
    initialExpandedPaths: [
      ...new Set(
        [...changes.map((change) => change.path), selected ?? ""].flatMap(
          ancestorsOf
        )
      ),
    ],
    initialSelectedPaths: selected ? [selected] : [],
    fileTreeSearchMode: "hide-non-matches",
    icons: { set: "standard", colored: false },
    itemHeight: ROW_HEIGHT,
    labels: {
      containsGitStatusTitle: "Contains changed files",
      gitStatusTitles: {
        added: "Added in this session",
        modified: "Modified in this session",
        deleted: "Deleted in this session",
      },
    },
    stickyFolders: true,
    unsafeCSS: TREE_CSS,
    onSelectionChange: (selectedPaths) => {
      // Skips directories and our own sync below (which selects `selected`).
      const path = selectedPaths.at(-1);
      const {
        isFile: fileCheck,
        onOpen: open,
        selected: current,
      } = latest.current;
      if (path && path !== current && fileCheck(path)) {
        open(path, false);
      }
    },
  });

  // Keep git status in sync if the session's diff changes under us.
  useEffect(() => {
    model.setGitStatus(gitStatus);
  }, [gitStatus, model]);

  // Filter → the tree's search (hides non-matches, expands matches).
  const search = useFileTreeSearch(model);
  useEffect(() => {
    model.setSearch(filter.trim() ? filter.trim() : null);
  }, [filter, model]);
  const matchCount = search.matchingPaths.filter(isFile).length;
  useEffect(() => {
    onMatchCount?.(filter.trim() ? matchCount : paths.length);
  }, [filter, matchCount, onMatchCount, paths.length]);

  // Reveal + select the open file when it changes from outside (tabs, ⌘P, URL).
  useEffect(() => {
    if (!selected) {
      return;
    }
    const current = model.getSelectedPaths();
    if (current.length === 1 && current[0] === selected) {
      return;
    }
    for (const path of current) {
      model.getItem(path)?.deselect();
    }
    for (const dir of ancestorsOf(selected)) {
      const item = model.getItem(dir);
      if (item && "expand" in item && !item.isExpanded()) {
        item.expand();
      }
    }
    model.getItem(selected)?.select();
    model.scrollToPath(selected, { focus: false, offset: "nearest" });
  }, [model, selected]);

  const onDoubleClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const path = pathFromEvent(event);
      if (path && isFile(path)) {
        onOpen(path, true);
      }
    },
    [isFile, onOpen]
  );

  return (
    <FileTree
      aria-label="Repository files"
      model={model}
      onDoubleClick={onDoubleClick}
      style={treeStyle}
    />
  );
};

export default RepoTree;
