import { useCallback, useEffect, useMemo, useRef } from "react";
import { filePaths } from "#/components/workspace/files/file-meta.ts";
import { useEditorTabs } from "#/components/workspace/files/use-editor-tabs.ts";
import type { FilesTabProps, LineRange } from "#/components/workspace/types.ts";
import type { WorkspaceData } from "#/lib/mock-workspace.ts";

// State of the Files tab: which paths exist, their git status, and the editor
// (tab strip + the URL's open file). The URL (`?file=`/`?line=`) is the source
// of truth for what is open; the strip follows it and persists per session.

/** Paths and git status of a workspace (the tree also lists deleted files). */
export const useRepoIndex = (data: WorkspaceData) => {
  const deleted = useMemo(
    () =>
      data.changes
        .filter((change) => change.status === "deleted")
        .map((change) => change.path),
    [data.changes]
  );
  const paths = useMemo(
    () => [...new Set([...filePaths(data.tree), ...deleted])],
    [data.tree, deleted]
  );
  const statusOf = useCallback(
    (path: string) =>
      data.changes.find((change) => change.path === path)?.status,
    [data.changes]
  );
  const isFile = useCallback(
    (path: string) => path in data.files || deleted.includes(path),
    [data.files, deleted]
  );
  return { isFile, paths, statusOf };
};

type EditorInput = Pick<
  FilesTabProps,
  "compact" | "file" | "line" | "onOpenTab" | "onSelectFile"
> & {
  isFile: (path: string) => boolean;
  sessionId: string;
};

export const useFilesEditor = ({
  compact,
  file,
  isFile,
  line,
  onOpenTab,
  onSelectFile,
  sessionId,
}: EditorInput) => {
  const editor = useEditorTabs(sessionId, isFile);
  const { close, lastActive, loaded, open, pin, tabs } = editor;
  const selected = file && isFile(file) ? file : undefined;

  /** Opens a file: preview tab unless `pinned`, and selects it in the URL. */
  const openFile = useCallback(
    (path: string, pinned: boolean) => {
      open(path, pinned);
      onSelectFile(path);
    },
    [onSelectFile, open]
  );
  const openPinned = useCallback(
    (path: string) => openFile(path, true),
    [openFile]
  );
  const selectTab = useCallback(
    (path: string) => onSelectFile(path),
    [onSelectFile]
  );
  const closeTab = useCallback(
    (path: string) => {
      const index = tabs.findIndex((tab) => tab.path === path);
      const neighbour = tabs[index + 1] ?? tabs[index - 1];
      close(path);
      if (path === selected) {
        onSelectFile(neighbour?.path);
      }
    },
    [close, onSelectFile, selected, tabs]
  );
  const closeActive = useMemo(
    () => (selected ? () => closeTab(selected) : undefined),
    [closeTab, selected]
  );
  const selectLines = useCallback(
    (range: LineRange | undefined) => {
      if (selected) {
        // Working with the code keeps the file around: pin its tab.
        pin(selected);
        onSelectFile(selected, range);
      }
    },
    [onSelectFile, pin, selected]
  );
  const openInChanges = useCallback(() => {
    if (selected) {
      onOpenTab("changes", { file: selected, line });
    }
  }, [line, onOpenTab, selected]);
  const back = useCallback(() => onSelectFile(undefined), [onSelectFile]);

  // A file opened from the URL (deep link, Changes, thread) gets a tab.
  useEffect(() => {
    if (loaded && selected) {
      open(selected, false);
    }
  }, [loaded, open, selected]);

  // A bare `?tab=files` reopens this session's last file (wide layouts only:
  // compact ones start on the tree).
  const restored = useRef(false);
  useEffect(() => {
    if (!loaded || restored.current) {
      return;
    }
    restored.current = true;
    if (!(file || compact) && lastActive) {
      onSelectFile(lastActive);
    }
  }, [compact, file, lastActive, loaded, onSelectFile]);

  return {
    back,
    closeActive,
    closeTab,
    openFile,
    openInChanges,
    openPinned,
    pin,
    selected,
    selectLines,
    selectTab,
    tabs,
  };
};
