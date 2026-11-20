import { cn } from "cn";
import {
  ChevronLeftIcon,
  FileCode2Icon,
  FileX2Icon,
  GitCompareArrowsIcon,
  SearchIcon,
} from "lucide-react";
import { useCallback, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { CodeView } from "#/components/workspace/files/code-view.tsx";
import {
  languageLabel,
  lineCount,
  splitPath,
  statusLabel,
  statusLetter,
  statusTone,
} from "#/components/workspace/files/file-meta.ts";
import type { LineRange } from "#/components/workspace/types.ts";
import type { ChangeStatus, WorkspaceData } from "#/lib/mock-workspace.ts";

// The right side of the Files tab: a header for the open file (path, git
// status, "Open in Changes") and its body (code, or an empty / missing /
// deleted state).

const statusBadge: Record<ChangeStatus, "green" | "amber" | "red"> = {
  added: "green",
  modified: "amber",
  deleted: "red",
};

/** `src / payments / format.ts`; folders drop first when space runs out. */
const PathCrumbs = ({ path }: { path: string }) => {
  const { dir, name } = splitPath(path);
  return (
    <p className="flex min-w-0 items-center gap-1 text-sm" title={path}>
      {dir ? (
        <span className="text-fg-3 min-w-0 truncate max-sm:hidden">
          {dir.split("/").join(" / ")}
          <span aria-hidden="true" className="text-fg-4">
            {" "}
            /
          </span>
        </span>
      ) : null}
      <span className="text-foreground shrink-0 font-medium">{name}</span>
    </p>
  );
};

interface ViewerHeaderProps {
  contents: string | undefined;
  onBack?: () => void;
  onOpenInChanges?: () => void;
  path: string;
  status: ChangeStatus | undefined;
}

export const ViewerHeader = ({
  contents,
  onBack,
  onOpenInChanges,
  path,
  status,
}: ViewerHeaderProps) => (
  <div className="flex h-9 shrink-0 items-center gap-2 border-b pr-2 pl-3">
    {onBack ? (
      <Button
        aria-label="Back to files"
        className="-ml-1.5"
        onClick={onBack}
        size="icon-sm"
        variant="ghost"
      >
        <ChevronLeftIcon className="size-4" strokeWidth={1.8} />
      </Button>
    ) : null}
    <PathCrumbs path={path} />
    {status ? (
      <Badge className="shrink-0" variant={statusBadge[status]}>
        {statusLabel[status]}
      </Badge>
    ) : null}
    <span className="text-fg-3 max-nav:hidden ml-auto shrink-0 text-xs tabular-nums">
      {languageLabel(path)}
      {contents === undefined ? null : ` · ${lineCount(contents)} lines`}
    </span>
    {onOpenInChanges ? (
      <Button
        className="max-nav:ml-auto shrink-0"
        onClick={onOpenInChanges}
        size="sm"
        variant="ghost"
      >
        <GitCompareArrowsIcon strokeWidth={1.8} />
        <span className="max-sm:sr-only">Open in Changes</span>
      </Button>
    ) : null}
  </div>
);

const ChangedFileRow = ({
  onOpen,
  path,
  status,
}: {
  onOpen: (path: string) => void;
  path: string;
  status: ChangeStatus;
}) => {
  const { dir, name } = splitPath(path);
  const open = useCallback(() => onOpen(path), [onOpen, path]);
  return (
    <li>
      <button
        className="hover:bg-surface-2 flex h-7.5 w-full items-center gap-2 rounded-md px-2 text-left text-sm"
        onClick={open}
        type="button"
      >
        <span
          className={cn(
            "w-3 shrink-0 font-mono text-[11px]",
            statusTone[status]
          )}
          title={statusLabel[status]}
        >
          {statusLetter[status]}
        </span>
        <span className="text-foreground shrink-0 font-[450]">{name}</span>
        <span className="text-fg-3 min-w-0 truncate">{dir}</span>
      </button>
    </li>
  );
};

/** "Pick a file", with shortcuts to the files this session changed. */
const PickAFile = ({
  data,
  modKey,
  onOpen,
  onQuickOpen,
}: {
  data: WorkspaceData;
  modKey: string;
  onOpen: (path: string) => void;
  onQuickOpen: () => void;
}) => (
  <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto">
    <EmptyState
      description={
        <>
          Browse <span className="text-foreground">{data.repo}</span> as it is
          in the sandbox on{" "}
          <span className="font-mono text-[11px]">{data.branch}</span>.
        </>
      }
      icon={FileCode2Icon}
      title="Pick a file"
    >
      <Button onClick={onQuickOpen} size="sm" variant="secondary">
        <SearchIcon strokeWidth={1.8} />
        Go to file
        <Kbd className="ml-0.5">{modKey} P</Kbd>
      </Button>
    </EmptyState>
    {data.changes.length > 0 ? (
      <section
        aria-labelledby="files-changed-heading"
        className="-mt-6 w-full max-w-[420px] px-6 pb-10"
      >
        <h3
          className="text-fg-3 text-2xs px-2 pb-1 font-semibold tracking-[0.06em] uppercase"
          id="files-changed-heading"
        >
          Changed in this session
        </h3>
        <ul className="flex flex-col">
          {data.changes.map((change) => (
            <ChangedFileRow
              key={change.path}
              onOpen={onOpen}
              path={change.path}
              status={change.status}
            />
          ))}
        </ul>
      </section>
    ) : null}
  </div>
);

interface ViewerBodyProps {
  data: WorkspaceData;
  /** `?file=` as given (may not exist in this sandbox). */
  file: string | undefined;
  line: LineRange | undefined;
  modKey: string;
  onBack: () => void;
  onOpenInChanges: () => void;
  onOpenPinned: (path: string) => void;
  onQuickOpen: () => void;
  onSelectLines: (range: LineRange | undefined) => void;
  /** `file` when it exists in the tree. */
  selected: string | undefined;
}

export const ViewerBody = ({
  data,
  file,
  line,
  modKey,
  onBack,
  onOpenInChanges,
  onOpenPinned,
  onQuickOpen,
  onSelectLines,
  selected,
}: ViewerBodyProps) => {
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);
  if (file && !selected) {
    return (
      <EmptyState
        description={
          <>
            <span className="font-mono text-[11px]">{file}</span> isn't in this
            session's sandbox.
          </>
        }
        icon={FileX2Icon}
        title="File not found"
      >
        <Button onClick={onBack} size="sm" variant="secondary">
          Back to files
        </Button>
      </EmptyState>
    );
  }
  if (!selected) {
    return (
      <PickAFile
        data={data}
        modKey={modKey}
        onOpen={onOpenPinned}
        onQuickOpen={onQuickOpen}
      />
    );
  }
  const contents = data.files[selected];
  if (contents === undefined) {
    return (
      <EmptyState
        description="This file was deleted in this session. Its last contents are in the diff."
        icon={FileX2Icon}
        title="Deleted file"
      >
        <Button onClick={onOpenInChanges} size="sm" variant="secondary">
          <GitCompareArrowsIcon strokeWidth={1.8} />
          Open in Changes
        </Button>
      </EmptyState>
    );
  }
  return (
    <section
      aria-label={`Contents of ${selected}`}
      className="min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2"
      ref={setScrollRoot}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the code region scrolls, so it must take focus for keyboard scrolling
      tabIndex={0}
    >
      <CodeView
        cacheKey={`${data.sessionId}:${selected}`}
        contents={contents}
        key={selected}
        line={line}
        onSelectLines={onSelectLines}
        path={selected}
        scrollRoot={scrollRoot}
      />
    </section>
  );
};
