import type { SelectedLineRange } from "@pierre/diffs";
import { cn } from "cn";
import {
  ChevronRightIcon,
  FileCodeIcon,
  FileSearchIcon,
  MessageSquareIcon,
} from "lucide-react";
import type { ReactNode, UIEvent } from "react";
import { lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type {
  ComposerTarget,
  DiffStyle,
  LineAnchor,
  ThreadAnnotation,
} from "#/components/workspace/changes/changes-model.ts";
import {
  commentCounts,
  defaultSide,
  plural,
  splitPath,
  threadsForFile,
} from "#/components/workspace/changes/changes-model.ts";
import { CommentComposer } from "#/components/workspace/changes/comment-composer.tsx";
import type { CommentThreadActions } from "#/components/workspace/changes/comment-thread.tsx";
import { CommentThread } from "#/components/workspace/changes/comment-thread.tsx";
import type {
  ChangeTarget,
  DiffFileHandlers,
  DiffLineEvent,
} from "#/components/workspace/changes/diff-file.tsx";
import {
  ChangedFileList,
  LineCounts,
  MobileFilePicker,
  StatusLetter,
} from "#/components/workspace/changes/file-list.tsx";
import { ReviewBar } from "#/components/workspace/changes/review-bar.tsx";
import {
  CodeSkeleton,
  CodeThemeScope,
  scrollLineIntoView,
} from "#/components/workspace/code-theme.tsx";
import type { ChangesTabProps } from "#/components/workspace/types.ts";
import { WorkspaceToolbar } from "#/components/workspace/workspace-toolbar.tsx";
import { isTypingTarget } from "#/hooks/use-go-shortcuts.ts";
import { useMediaQuery } from "#/hooks/use-media-query.ts";
import type {
  ChangedFile,
  DiffSide,
  ReviewComment,
} from "#/lib/mock-workspace.ts";
import { isViewerComment } from "#/lib/mock-workspace.ts";
import {
  addComment,
  deleteComment,
  pendingComments,
  setFileViewed,
  submitReview,
  updateComment,
} from "#/lib/session-store.ts";
import type { ReviewVerdict } from "#/lib/thread-types.ts";
import { YOU_ID } from "#/lib/thread-types.ts";

// Changes tab of the Session Workspace: the session's diff against its base,
// reviewed in place. Changed-file list on the left (a picker on phones), every
// file stacked with a sticky header, split/unified (forced unified when the
// column is narrow), word-level highlights, line comments from humans and
// agents, and a review bar that submits through lib/session-store.ts.

const DiffFile = lazy(() =>
  import("#/components/workspace/changes/diff-file.tsx").then((mod) => ({
    default: mod.DiffFile,
  }))
);

const PHONE_QUERY = "(max-width: 639px)";
const STYLE_STORAGE_KEY = "handoff:diff-style";
/** Scroll-spy: a file is current once its header is this close to the top. */
const SPY_OFFSET = 48;
/** Polling for a lazily rendered line before giving up on scrolling to it. */
const LINE_SCROLL_ATTEMPTS = 60;
const LINE_SCROLL_INTERVAL_MS = 50;
const SETTLE_DELAY_MS = 400;
const SETTLE_TOLERANCE = 24;
const DIFFS_TAG = "diffs-container";
/** Narrower than this, the file list gives way to the picker. */
const LIST_MIN_WIDTH = 720;
/** File list (260) + two readable diff columns; below this split reads cramped. */
const SPLIT_MIN_WIDTH = 1080;

interface LineSelection {
  end: number;
  path: string;
  side: DiffSide;
  start: number;
}

const readStoredStyle = (): DiffStyle => {
  try {
    return localStorage.getItem(STYLE_STORAGE_KEY) === "unified"
      ? "unified"
      : "split";
  } catch {
    return "split";
  }
};

const storeStyle = (style: DiffStyle) => {
  try {
    localStorage.setItem(STYLE_STORAGE_KEY, style);
  } catch {
    // Private mode: the toggle still works for this visit.
  }
};

/** Width of an element, tracked with a ResizeObserver (null until measured). */
const useWidth = () => {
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

const prefersReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const scrollBehavior = (): ScrollBehavior =>
  prefersReducedMotion() ? "auto" : "smooth";

const selectedLineIn = (section: HTMLElement | undefined) =>
  section
    ?.querySelector(DIFFS_TAG)
    ?.shadowRoot?.querySelector<HTMLElement>("[data-line][data-selected-line]");

/**
 * Waits for the selected line to render inside the file's shadow root (the
 * diff and the files above it load lazily), centres it, then corrects once
 * if late-loading files above pushed it out of place.
 */
const scrollToSelectedLine = (getSection: () => HTMLElement | undefined) => {
  let attempts = 0;
  const settle = (line: HTMLElement, top: number) => {
    window.setTimeout(() => {
      if (Math.abs(line.getBoundingClientRect().top - top) > SETTLE_TOLERANCE) {
        scrollLineIntoView(line);
      }
    }, SETTLE_DELAY_MS);
  };
  const attempt = () => {
    const line = selectedLineIn(getSection());
    if (line) {
      scrollLineIntoView(line);
      settle(line, line.getBoundingClientRect().top);
      return;
    }
    attempts += 1;
    if (attempts < LINE_SCROLL_ATTEMPTS) {
      window.setTimeout(attempt, LINE_SCROLL_INTERVAL_MS);
    }
  };
  window.setTimeout(attempt, 0);
};

const selectionRange = (
  selection: LineSelection | null,
  path: string
): SelectedLineRange | null =>
  selection?.path === path
    ? {
        start: selection.start,
        end: selection.end,
        side: selection.side,
        endSide: selection.side,
      }
    : null;

const firstIndex = (count: number, delta: 1 | -1) =>
  delta === 1 ? 0 : count - 1;

/**
 * The next (`delta` 1) or previous (-1) change block from `index` in `path`,
 * walking into neighbouring files when this one runs out. Files that haven't
 * rendered (collapsed as viewed) have no targets and are skipped.
 */
const findChange = (
  order: readonly string[],
  targetsByPath: ReadonlyMap<string, ChangeTarget[]>,
  path: string,
  index: number | null,
  delta: 1 | -1
): { index: number; path: string; target: ChangeTarget } | undefined => {
  let fileIndex = Math.max(0, order.indexOf(path));
  let at = index ?? firstIndex(targetsByPath.get(path)?.length ?? 0, delta);
  while (fileIndex >= 0 && fileIndex < order.length) {
    const current = order[fileIndex];
    const target = current ? targetsByPath.get(current)?.[at] : undefined;
    if (current && target) {
      return { index: at, path: current, target };
    }
    fileIndex += delta;
    const next = order[fileIndex];
    at = firstIndex(next ? (targetsByPath.get(next)?.length ?? 0) : 0, delta);
  }
};

// ---------------------------------------------------------------------------
// Toolbar (tabs row)
// ---------------------------------------------------------------------------

const ChangesToolbar = ({
  compact,
  diffStyle,
  onStyleChange,
  total,
  viewed,
}: {
  compact: boolean;
  diffStyle: DiffStyle;
  onStyleChange: (value: string) => void;
  total: number;
  viewed: number;
}) => (
  <WorkspaceToolbar>
    <span className="text-fg-3 mr-1.5 hidden text-xs tabular-nums sm:inline">
      Viewed{" "}
      <span className={cn(viewed === total ? "text-green" : "text-fg-2")}>
        {viewed}/{total}
      </span>
    </span>
    {compact ? null : (
      <ToggleGroup
        aria-label="Diff layout"
        onValueChange={onStyleChange}
        type="single"
        value={diffStyle}
      >
        <ToggleGroupItem value="unified">Unified</ToggleGroupItem>
        <ToggleGroupItem value="split">Split</ToggleGroupItem>
      </ToggleGroup>
    )}
  </WorkspaceToolbar>
);

// ---------------------------------------------------------------------------
// One file: sticky header + diff
// ---------------------------------------------------------------------------

interface FileHeaderProps {
  collapsed: boolean;
  comments: number;
  file: ChangedFile;
  onOpenInFiles: (path: string) => void;
  onToggleCollapsed: (path: string) => void;
  onToggleViewed: (path: string, viewed: boolean) => void;
  viewed: boolean;
}

const FileHeader = ({
  collapsed,
  comments,
  file,
  onOpenInFiles,
  onToggleCollapsed,
  onToggleViewed,
  viewed,
}: FileHeaderProps) => {
  const { dir, name } = splitPath(file.path);
  const toggle = useCallback(
    () => onToggleCollapsed(file.path),
    [file.path, onToggleCollapsed]
  );
  const open = useCallback(
    () => onOpenInFiles(file.path),
    [file.path, onOpenInFiles]
  );
  const onCheckedChange = useCallback(
    (checked: boolean | "indeterminate") =>
      onToggleViewed(file.path, checked === true),
    [file.path, onToggleViewed]
  );
  const viewedId = `viewed-${file.path}`;
  return (
    <header className="bg-background sticky top-0 z-10 flex h-9 items-center gap-2 border-b pr-3 pl-1.5">
      <Button
        aria-expanded={!collapsed}
        aria-label={collapsed ? `Expand ${name}` : `Collapse ${name}`}
        onClick={toggle}
        size="icon-xs"
        variant="ghost"
      >
        <ChevronRightIcon
          className={cn(
            "transition-transform duration-150",
            !collapsed && "rotate-90"
          )}
          strokeWidth={1.8}
        />
      </Button>
      <StatusLetter file={file} />
      <h3 className="min-w-0 truncate font-mono text-xs" title={file.path}>
        <span className="text-fg-3">{dir}</span>
        <span className="text-foreground font-medium">{name}</span>
      </h3>
      <LineCounts file={file} />
      {comments > 0 ? (
        <span className="text-fg-3 flex items-center gap-1 text-xs tabular-nums">
          <MessageSquareIcon aria-hidden="true" className="size-3" />
          {comments}
          <span className="sr-only"> comments</span>
        </span>
      ) : null}
      <span className="ml-auto flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={`Open ${name} in Files`}
              onClick={open}
              size="icon-xs"
              variant="ghost"
            >
              <FileCodeIcon strokeWidth={1.8} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Open in Files</TooltipContent>
        </Tooltip>
        <label
          className={cn(
            "hover:bg-surface-2 flex h-6.5 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-xs font-medium transition-colors select-none",
            viewed ? "text-foreground" : "text-fg-2"
          )}
          htmlFor={viewedId}
        >
          <Checkbox
            checked={viewed}
            className="size-[15px]"
            id={viewedId}
            onCheckedChange={onCheckedChange}
          />
          Viewed
        </label>
      </span>
    </header>
  );
};

interface FileSectionProps {
  collapsed: boolean;
  comments: ReviewComment[];
  commentsCount: number;
  composer: ComposerTarget | null;
  diffStyle: DiffStyle;
  file: ChangedFile;
  handlers: DiffFileHandlers;
  inlineComposer: boolean;
  onOpenInFiles: (path: string) => void;
  onTargets: (path: string, targets: ChangeTarget[]) => void;
  onToggleCollapsed: (path: string) => void;
  onToggleViewed: (path: string, viewed: boolean) => void;
  registerSection: (path: string, node: HTMLElement | null) => void;
  selected: SelectedLineRange | null;
  showHeader: boolean;
  threadActions: (anchor: LineAnchor) => CommentThreadActions;
  viewed: boolean;
  wrap: boolean;
}

const FileSection = ({
  collapsed,
  comments,
  commentsCount,
  composer,
  diffStyle,
  file,
  handlers,
  inlineComposer,
  onOpenInFiles,
  onTargets,
  onToggleCollapsed,
  onToggleViewed,
  registerSection,
  selected,
  showHeader,
  threadActions,
  viewed,
  wrap,
}: FileSectionProps) => {
  const annotations = useMemo(
    () => threadsForFile(file.path, comments, inlineComposer ? composer : null),
    [comments, composer, file.path, inlineComposer]
  );
  const editing =
    composer?.path === file.path && composer.commentId ? composer : null;
  const renderThread = useCallback(
    (thread: ThreadAnnotation, anchor: { line: number; side: DiffSide }) => (
      <CommentThread
        actions={threadActions({ path: file.path, ...anchor })}
        editingId={editing?.commentId}
        editingInitial={editing?.initial}
        inlineComposer={inlineComposer}
        thread={thread}
      />
    ),
    [editing, file.path, inlineComposer, threadActions]
  );
  const ref = useCallback(
    (node: HTMLElement | null) => registerSection(file.path, node),
    [file.path, registerSection]
  );
  const lines = Math.min(14, Math.max(4, file.additions + file.deletions));
  return (
    <section
      aria-label={file.path}
      className="border-b last:border-b-0"
      data-path={file.path}
      ref={ref}
    >
      {showHeader ? (
        <FileHeader
          collapsed={collapsed}
          comments={commentsCount}
          file={file}
          onOpenInFiles={onOpenInFiles}
          onToggleCollapsed={onToggleCollapsed}
          onToggleViewed={onToggleViewed}
          viewed={viewed}
        />
      ) : null}
      {collapsed ? null : (
        <CodeThemeScope fallback={<CodeSkeleton lines={lines} />}>
          <DiffFile
            annotations={annotations}
            diffStyle={diffStyle}
            file={file}
            handlers={handlers}
            onTargets={onTargets}
            renderThread={renderThread}
            selected={selected}
            wrap={wrap}
          />
        </CodeThemeScope>
      )}
    </section>
  );
};

// ---------------------------------------------------------------------------
// Empty state (Investigator: investigation only)
// ---------------------------------------------------------------------------

const ChangesEmpty = ({
  agent,
  onBrowse,
  reason,
}: {
  agent: string;
  onBrowse: () => void;
  reason: string | undefined;
}) => (
  <div className="grid h-full place-items-center overflow-y-auto">
    <EmptyState
      description={reason ?? `${agent} hasn't changed any files yet.`}
      icon={FileSearchIcon}
      title="No changes in this session"
    >
      <Button onClick={onBrowse} size="sm" variant="secondary">
        <FileCodeIcon strokeWidth={1.8} />
        Browse files
      </Button>
    </EmptyState>
  </div>
);

// ---------------------------------------------------------------------------
// The tab
// ---------------------------------------------------------------------------

const ChangesReview = ({
  compact,
  data,
  driving,
  file: urlFile,
  line: urlLine,
  onOpenTab,
  onSelectFile,
  runtime,
  session,
}: ChangesTabProps) => {
  const files = data.changes;
  const sessionId = session.id;
  const phone = useMediaQuery(PHONE_QUERY);
  const root = useWidth();
  const [stylePreference, setStylePreference] = useState<DiffStyle>("split");
  const canSplit =
    !compact && (root.width === null || root.width >= SPLIT_MIN_WIDTH);
  const diffStyle: DiffStyle = canSplit ? stylePreference : "unified";
  const knownUrlFile = files.some((item) => item.path === urlFile)
    ? urlFile
    : undefined;
  const [activePath, setActivePath] = useState<string>(
    knownUrlFile ?? files[0]?.path ?? ""
  );
  const [composer, setComposer] = useState<ComposerTarget | null>(null);
  const [selection, setSelection] = useState<LineSelection | null>(null);
  /** Files opened or closed by hand; the rest follow "viewed" (viewed = collapsed). */
  const [collapsedOverride, setCollapsedOverride] = useState<
    ReadonlyMap<string, boolean>
  >(new Map());

  const scrollerRef = useRef<HTMLDivElement>(null);
  const sections = useRef(new Map<string, HTMLElement>());
  const targets = useRef(new Map<string, ChangeTarget[]>());
  const hovered = useRef<LineAnchor | null>(null);
  /** Mirrors `selection` synchronously, to tell the diff's echoes from user picks. */
  const selectionRef = useRef<LineSelection | null>(null);
  const changeCursor = useRef<{ index: number; path: string } | null>(null);
  /** Last `file:line` we scrolled to, so our own URL writes don't re-scroll. */
  const scrolledKey = useRef<string | null>(null);
  const spyFrame = useRef<number | null>(null);

  useEffect(() => {
    setStylePreference(readStoredStyle());
  }, []);

  const visibleComments = useMemo(
    () =>
      runtime.comments.filter(
        (comment) => comment.state !== "draft" || isViewerComment(comment)
      ),
    [runtime.comments]
  );
  const counts = useMemo(
    () => commentCounts(visibleComments),
    [visibleComments]
  );
  const pending = pendingComments(runtime).length;
  const { viewed } = runtime;

  const setCollapsed = useCallback((path: string, collapsed: boolean) => {
    setCollapsedOverride((prev) =>
      prev.get(path) === collapsed ? prev : new Map(prev).set(path, collapsed)
    );
  }, []);

  const isCollapsed = useCallback(
    (path: string) => collapsedOverride.get(path) ?? viewed.includes(path),
    [collapsedOverride, viewed]
  );

  // ----- scrolling --------------------------------------------------------

  const registerSection = useCallback(
    (path: string, node: HTMLElement | null) => {
      if (node) {
        sections.current.set(path, node);
      } else {
        sections.current.delete(path);
      }
    },
    []
  );

  const scrollToFile = useCallback(
    (path: string, behavior: ScrollBehavior = scrollBehavior()) => {
      const scroller = scrollerRef.current;
      const section = sections.current.get(path);
      if (!(scroller && section)) {
        return;
      }
      const top =
        section.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop;
      scroller.scrollTo({ top, behavior });
    },
    []
  );

  const scrollToSelection = useCallback((path: string) => {
    // Looked up on every attempt: phones swap the rendered file.
    scrollToSelectedLine(() => sections.current.get(path));
  }, []);

  const onScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      if (phone || spyFrame.current !== null) {
        return;
      }
      const scroller = event.currentTarget;
      spyFrame.current = requestAnimationFrame(() => {
        spyFrame.current = null;
        const { top } = scroller.getBoundingClientRect();
        let current = files[0]?.path;
        for (const item of files) {
          const node = sections.current.get(item.path);
          if (node && node.getBoundingClientRect().top - top <= SPY_OFFSET) {
            current = item.path;
          }
        }
        if (current) {
          setActivePath(current);
        }
      });
    },
    [files, phone]
  );

  useEffect(
    () => () => {
      if (spyFrame.current !== null) {
        cancelAnimationFrame(spyFrame.current);
      }
    },
    []
  );

  // Follow `?file=` / `?line=` from links, the switcher and history.
  useEffect(() => {
    if (!knownUrlFile) {
      return;
    }
    const key = `${knownUrlFile}:${urlLine?.start ?? ""}-${urlLine?.end ?? ""}`;
    if (scrolledKey.current === key) {
      return;
    }
    scrolledKey.current = key;
    setActivePath(knownUrlFile);
    const target = files.find((item) => item.path === knownUrlFile);
    if (urlLine && target) {
      const next: LineSelection = {
        path: knownUrlFile,
        start: urlLine.start,
        end: urlLine.end,
        side: defaultSide(target),
      };
      selectionRef.current = next;
      setSelection(next);
      setCollapsed(knownUrlFile, false);
      scrollToSelection(knownUrlFile);
    } else {
      // Again once the lazily loaded files above it have their real height.
      window.setTimeout(() => scrollToFile(knownUrlFile, "auto"), 0);
      window.setTimeout(
        () => scrollToFile(knownUrlFile, "auto"),
        SETTLE_DELAY_MS
      );
    }
  }, [
    files,
    knownUrlFile,
    scrollToFile,
    scrollToSelection,
    setCollapsed,
    urlLine,
  ]);

  // ----- navigation -------------------------------------------------------

  const goToFile = useCallback(
    (path: string) => {
      scrolledKey.current = `${path}:-`;
      setActivePath(path);
      onSelectFile(path);
      if (phone) {
        scrollerRef.current?.scrollTo({ top: 0 });
      } else {
        scrollToFile(path);
      }
    },
    [onSelectFile, phone, scrollToFile]
  );

  const selectLine = useCallback(
    (path: string, start: number, end: number, side: DiffSide) => {
      scrolledKey.current = `${path}:${start}-${end}`;
      selectionRef.current = { path, start, end, side };
      setSelection({ path, start, end, side });
      setActivePath(path);
      onSelectFile(path, { start, end });
    },
    [onSelectFile]
  );

  const stepFile = useCallback(
    (delta: 1 | -1) => {
      const index = files.findIndex((item) => item.path === activePath);
      const next = files[index + delta];
      if (next) {
        goToFile(next.path);
      }
    },
    [activePath, files, goToFile]
  );

  const stepChange = useCallback(
    (delta: 1 | -1) => {
      // Continue from the last change while it's still the selected line
      // (scroll-spy may already name the file above it as current).
      const cursor = changeCursor.current;
      const continuing = cursor !== null && cursor.path === selection?.path;
      const found = findChange(
        files.map((item) => item.path),
        targets.current,
        continuing ? cursor.path : activePath,
        continuing ? cursor.index + delta : null,
        delta
      );
      if (!found) {
        return;
      }
      const { index, path, target } = found;
      changeCursor.current = { path, index };
      setCollapsed(path, false);
      selectLine(path, target.line, target.line, target.side);
      scrollToSelection(path);
    },
    [
      activePath,
      files,
      scrollToSelection,
      selectLine,
      selection?.path,
      setCollapsed,
    ]
  );

  const toggleViewed = useCallback(
    (path: string, value: boolean) => {
      setFileViewed(sessionId, path, value);
      // Back to following "viewed".
      setCollapsedOverride((prev) => {
        if (!prev.has(path)) {
          return prev;
        }
        const next = new Map(prev);
        next.delete(path);
        return next;
      });
      if (value && !phone) {
        const section = sections.current.get(path);
        const scroller = scrollerRef.current;
        // Keep the collapsed header in view instead of jumping past it.
        if (
          section &&
          scroller &&
          section.getBoundingClientRect().top <
            scroller.getBoundingClientRect().top
        ) {
          window.setTimeout(() => scrollToFile(path, "auto"), 0);
        }
      }
    },
    [phone, scrollToFile, sessionId]
  );

  const toggleCollapsed = useCallback(
    (path: string) => setCollapsed(path, !isCollapsed(path)),
    [isCollapsed, setCollapsed]
  );

  const openInFiles = useCallback(
    (path: string) => onOpenTab("files", { file: path }),
    [onOpenTab]
  );

  const onStyleChange = useCallback((value: string) => {
    if (value === "split" || value === "unified") {
      setStylePreference(value);
      storeStyle(value);
    }
  }, []);

  // ----- comments ---------------------------------------------------------

  const openComposer = useCallback(
    (anchor: LineAnchor) => {
      setCollapsed(anchor.path, false);
      setComposer({ path: anchor.path, line: anchor.line, side: anchor.side });
    },
    [setCollapsed]
  );

  const closeComposer = useCallback(() => setComposer(null), []);

  const submitComposer = useCallback(
    (body: string) => {
      if (!composer) {
        return;
      }
      if (composer.commentId) {
        updateComment(sessionId, composer.commentId, { body });
      } else {
        addComment(sessionId, {
          authorId: YOU_ID,
          path: composer.path,
          line: composer.line,
          side: composer.side,
          body,
        });
      }
      setComposer(null);
    },
    [composer, sessionId]
  );

  const threadActions = useCallback(
    (anchor: LineAnchor): CommentThreadActions => ({
      onCancel: closeComposer,
      onSubmit: submitComposer,
      onReply: () => openComposer(anchor),
      onEdit: (comment) =>
        setComposer({
          ...anchor,
          commentId: comment.id,
          initial: comment.body,
        }),
      onDelete: (commentId) => {
        deleteComment(sessionId, commentId);
        setComposer((prev) => (prev?.commentId === commentId ? null : prev));
      },
    }),
    [closeComposer, openComposer, sessionId, submitComposer]
  );

  /** `c`: the selected line, else the hovered one, else the file's first change. */
  const commentAtCursor = useCallback(() => {
    if (selection) {
      openComposer({
        path: selection.path,
        line: selection.end,
        side: selection.side,
      });
      return;
    }
    if (hovered.current?.path === activePath) {
      openComposer(hovered.current);
      return;
    }
    const first = targets.current.get(activePath)?.[0];
    if (first) {
      openComposer({ path: activePath, ...first });
    }
  }, [activePath, openComposer, selection]);

  const handlersFor = useCallback(
    (path: string): DiffFileHandlers => ({
      onComment: (event: DiffLineEvent) => openComposer({ path, ...event }),
      onLineEnter: (event: DiffLineEvent) => {
        hovered.current = { path, ...event };
      },
      onLineTap: (event: DiffLineEvent) => {
        if (phone) {
          selectLine(path, event.line, event.line, event.side);
          openComposer({ path, ...event });
        }
      },
      onSelect: (range) => {
        // The diff also reports selections we set (and clears the file we
        // moved away from); only react to the user's own picks.
        const { current } = selectionRef;
        if (!range) {
          if (current?.path === path) {
            selectionRef.current = null;
            setSelection(null);
          }
          return;
        }
        const start = Math.min(range.start, range.end);
        const end = Math.max(range.start, range.end);
        if (
          current?.path === path &&
          current.start === start &&
          current.end === end
        ) {
          return;
        }
        changeCursor.current = null;
        selectLine(path, start, end, range.side ?? "additions");
      },
    }),
    [openComposer, phone, selectLine]
  );

  const onTargets = useCallback((path: string, list: ChangeTarget[]) => {
    targets.current.set(path, list);
  }, []);

  // ----- review -----------------------------------------------------------

  const onSubmitReview = useCallback(
    (verdict: ReviewVerdict) => {
      setComposer(null);
      const { count, queued } = submitReview(sessionId, verdict);
      const comments = plural(count, "comment");
      if (queued) {
        toast(
          `Queued ${comments} for ${session.agent}. They're sent when you hand back.`
        );
        return;
      }
      if (count === 0) {
        toast.success(`Approved ${session.agent}'s changes`);
        return;
      }
      toast.success(`Sent ${comments} to ${session.agent}`);
    },
    [session.agent, sessionId]
  );

  // ----- keyboard: j/k file, n/p change, c comment, v viewed ---------------

  const keyActions = useRef<Record<string, () => void>>({});
  keyActions.current = {
    j: () => stepFile(1),
    k: () => stepFile(-1),
    n: () => stepChange(1),
    p: () => stepChange(-1),
    c: commentAtCursor,
    v: () => {
      if (activePath) {
        toggleViewed(activePath, !viewed.includes(activePath));
      }
    },
  };

  useEffect(() => {
    // On `document` so it runs before the shell's window listener (`c` is
    // also "new thread"), and stops propagation for the keys it handles.
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isTypingTarget(event.target)
      ) {
        return;
      }
      const action = keyActions.current[event.key];
      if (!action) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      action();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // ----- render -----------------------------------------------------------

  const shownFiles = phone
    ? files.filter((item) => item.path === activePath)
    : files;
  const sheetComposer = phone ? composer : null;
  const sheetFile = sheetComposer ? splitPath(sheetComposer.path).name : "";
  const usePicker =
    phone || (root.width !== null && root.width < LIST_MIN_WIDTH);

  const sheetTitle = sheetComposer?.commentId ? "Edit comment" : "Comment";

  const fileSections: ReactNode = shownFiles.map((item) => (
    <FileSection
      collapsed={!phone && isCollapsed(item.path)}
      comments={visibleComments}
      commentsCount={counts.get(item.path) ?? 0}
      composer={composer}
      diffStyle={diffStyle}
      file={item}
      handlers={handlersFor(item.path)}
      inlineComposer={!phone}
      key={item.path}
      onOpenInFiles={openInFiles}
      onTargets={onTargets}
      onToggleCollapsed={toggleCollapsed}
      onToggleViewed={toggleViewed}
      registerSection={registerSection}
      selected={selectionRange(selection, item.path)}
      showHeader={!phone}
      threadActions={threadActions}
      viewed={viewed.includes(item.path)}
      wrap={compact}
    />
  ));

  return (
    <div className="flex h-full min-h-0" ref={root.ref}>
      <ChangesToolbar
        compact={!canSplit}
        diffStyle={diffStyle}
        onStyleChange={onStyleChange}
        total={files.length}
        viewed={viewed.length}
      />
      {usePicker ? null : (
        <ChangedFileList
          activePath={activePath}
          commentCounts={counts}
          files={files}
          onSelect={goToFile}
          onToggleViewed={toggleViewed}
          viewed={viewed}
        />
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {usePicker ? (
          <MobileFilePicker
            activePath={activePath}
            files={files}
            onSelect={goToFile}
            onToggleViewed={toggleViewed}
            showViewed={phone}
            viewed={viewed}
          />
        ) : null}
        <div
          className="min-h-0 flex-1 overflow-y-auto"
          onScroll={onScroll}
          ref={scrollerRef}
        >
          {fileSections}
        </div>
        <ReviewBar
          agent={session.agent}
          driving={driving}
          onSubmit={onSubmitReview}
          pending={pending}
        />
      </div>
      <Sheet
        onOpenChange={closeComposerOnHide(closeComposer)}
        open={Boolean(sheetComposer)}
      >
        <SheetContent
          className="max-h-[92vh] gap-0 rounded-t-2xl p-0"
          showCloseButton={false}
          side="bottom"
        >
          <SheetHeader className="px-4 pt-3.5 pb-2">
            <SheetTitle className="text-md font-semibold">
              {sheetTitle}
            </SheetTitle>
            <SheetDescription className="text-fg-3 font-mono text-xs">
              {sheetFile}:{sheetComposer?.line}
            </SheetDescription>
          </SheetHeader>
          {sheetComposer ? (
            <CommentComposer
              className="mx-3 mb-3"
              initial={sheetComposer.initial}
              key={`${sheetComposer.path}:${sheetComposer.side}:${sheetComposer.line}:${sheetComposer.commentId ?? ""}`}
              onCancel={closeComposer}
              onSubmit={submitComposer}
              submitLabel={sheetComposer.commentId ? "Save" : "Add comment"}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
};

const closeComposerOnHide = (close: () => void) => (open: boolean) => {
  if (!open) {
    close();
  }
};

/** Changes tab: the session's diff, reviewed in place (see `ChangesReview`). */
export const ChangesTab = (props: ChangesTabProps) => {
  const { data, onOpenTab, session } = props;
  const browse = useCallback(() => onOpenTab("files"), [onOpenTab]);
  if (data.changes.length === 0) {
    return (
      <ChangesEmpty
        agent={session.agent}
        onBrowse={browse}
        reason={data.emptyChangesReason}
      />
    );
  }
  return <ChangesReview {...props} />;
};
