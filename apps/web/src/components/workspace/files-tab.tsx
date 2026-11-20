import { cn } from "cn";
import { SearchIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { EditorTabs } from "#/components/workspace/files/editor-tabs.tsx";
import { QuickOpen } from "#/components/workspace/files/quick-open.tsx";
import { TreePane } from "#/components/workspace/files/tree-pane.tsx";
import {
  useFilesEditor,
  useRepoIndex,
} from "#/components/workspace/files/use-files-editor.ts";
import {
  CLOSE_TAB_HINT,
  useFilesShortcuts,
  useModKey,
} from "#/components/workspace/files/use-files-shortcuts.ts";
import {
  ViewerBody,
  ViewerHeader,
} from "#/components/workspace/files/viewer.tsx";
import type { FilesTabProps } from "#/components/workspace/types.ts";
import { WorkspaceToolbar } from "#/components/workspace/workspace-toolbar.tsx";
import type { ChangeStatus } from "#/lib/mock-workspace.ts";

// Files tab of the Session Workspace: the sandbox's repo tree (@pierre/trees,
// git badges, filter), ⌘P quick open, an editor tab strip (preview + pinned
// tabs, persisted per session) and a read-only highlighted viewer
// (@pierre/diffs `File`). The open file and line live in the URL
// (`?file=…&line=12`), so links from the thread and the Changes tab land here.
// Compact widths (phone, or a main column < 900px) show the tree and the
// viewer one at a time, with Back.

/** Narrower than this, the tree and the viewer take turns (with Back). */
const STACK_BELOW = 620;

/** Width of an element, tracked with a ResizeObserver (null until measured). */
const useElementWidth = () => {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!node) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry?.contentRect.width ?? null);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref: setNode, width };
};

const QuickOpenButton = ({
  modKey,
  onClick,
}: {
  modKey: string;
  onClick: () => void;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button onClick={onClick} size="sm" variant="ghost">
        <SearchIcon strokeWidth={1.8} />
        <span className="max-sm:sr-only">Go to file</span>
      </Button>
    </TooltipTrigger>
    <TooltipContent>
      Go to file <Kbd>{modKey} P</Kbd>
    </TooltipContent>
  </Tooltip>
);

type ViewerPaneProps = Pick<
  FilesTabProps,
  "compact" | "data" | "file" | "line"
> & {
  editor: ReturnType<typeof useFilesEditor>;
  modKey: string;
  onQuickOpen: () => void;
  statusOf: (path: string) => ChangeStatus | undefined;
};

/** Editor tabs, the open file's header, and its code (or an empty state). */
const ViewerPane = ({
  compact,
  data,
  editor,
  file,
  line,
  modKey,
  onQuickOpen,
  statusOf,
}: ViewerPaneProps) => {
  const { selected } = editor;
  const changed = selected ? statusOf(selected) : undefined;
  return (
    <section
      aria-label="File viewer"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {editor.tabs.length > 0 ? (
        <div className={cn(compact && "max-sm:hidden")}>
          <EditorTabs
            active={selected}
            closeHint={CLOSE_TAB_HINT}
            onClose={editor.closeTab}
            onPin={editor.pin}
            onSelect={editor.selectTab}
            statusOf={statusOf}
            tabs={editor.tabs}
          />
        </div>
      ) : null}
      {file === undefined ? null : (
        <ViewerHeader
          contents={selected ? data.files[selected] : undefined}
          onBack={compact ? editor.back : undefined}
          onOpenInChanges={changed ? editor.openInChanges : undefined}
          path={file}
          status={changed}
        />
      )}
      <ViewerBody
        data={data}
        file={file}
        line={line}
        modKey={modKey}
        onBack={editor.back}
        onOpenInChanges={editor.openInChanges}
        onOpenPinned={editor.openPinned}
        onQuickOpen={onQuickOpen}
        onSelectLines={editor.selectLines}
        selected={selected}
      />
    </section>
  );
};

export const FilesTab = ({
  compact: narrowColumn,
  data,
  file,
  line,
  onOpenTab,
  onSelectFile,
}: FilesTabProps) => {
  const modKey = useModKey();
  const { ref: rootRef, width } = useElementWidth();
  // Side by side whenever tree + viewer fit; the shell's `compact` (main
  // column < 900px) is only the fallback before the first measurement.
  const compact = width === null ? narrowColumn : width < STACK_BELOW;
  const [quickOpen, setQuickOpen] = useState(false);
  const showQuickOpen = useCallback(() => setQuickOpen(true), []);
  const { isFile, paths, statusOf } = useRepoIndex(data);
  const editor = useFilesEditor({
    compact,
    file,
    isFile,
    line,
    onOpenTab,
    onSelectFile,
    sessionId: data.sessionId,
  });

  useFilesShortcuts({
    onCloseTab: editor.closeActive,
    onQuickOpen: showQuickOpen,
  });

  const viewing = file !== undefined;

  return (
    <div className="flex h-full min-h-0" ref={rootRef}>
      <WorkspaceToolbar>
        <QuickOpenButton modKey={modKey} onClick={showQuickOpen} />
      </WorkspaceToolbar>

      {compact && viewing ? null : (
        <TreePane
          changes={data.changes}
          className={compact ? "flex-1" : "w-[260px] border-r"}
          isFile={isFile}
          onOpen={editor.openFile}
          paths={paths}
          selected={editor.selected}
          treeKey={data.sessionId}
        />
      )}

      {compact && !viewing ? null : (
        <ViewerPane
          compact={compact}
          data={data}
          editor={editor}
          file={file}
          line={line}
          modKey={modKey}
          onQuickOpen={showQuickOpen}
          statusOf={statusOf}
        />
      )}

      <QuickOpen
        onOpenChange={setQuickOpen}
        onPick={editor.openPinned}
        open={quickOpen}
        paths={paths}
        repo={data.repo}
        statusOf={statusOf}
      />
    </div>
  );
};
