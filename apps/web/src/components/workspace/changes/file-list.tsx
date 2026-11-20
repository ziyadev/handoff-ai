import { cn } from "cn";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MessageSquareIcon,
} from "lucide-react";
import type { MouseEvent } from "react";
import { useCallback } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import {
  splitPath,
  statusLabel,
  statusLetter,
  statusTone,
} from "#/components/workspace/changes/changes-model.ts";
import type { ChangedFile } from "#/lib/mock-workspace.ts";

// The changed-file list (left column, ≥ 640px) and its phone form, a picker
// with previous/next.

export const StatusLetter = ({
  className,
  file,
}: {
  className?: string;
  file: ChangedFile;
}) => (
  <abbr
    className={cn(
      "w-3 shrink-0 text-center font-mono text-[11px] font-medium no-underline",
      statusTone[file.status],
      className
    )}
    title={statusLabel[file.status]}
  >
    {statusLetter[file.status]}
  </abbr>
);

export const LineCounts = ({
  className,
  file,
}: {
  className?: string;
  file: ChangedFile;
}) => (
  <span
    className={cn("shrink-0 text-xs whitespace-nowrap tabular-nums", className)}
  >
    <span className="text-green">+{file.additions}</span>{" "}
    <span className="text-red">−{file.deletions}</span>
    <span className="sr-only">
      , {file.additions} additions and {file.deletions} deletions
    </span>
  </span>
);

interface FileListProps {
  activePath: string | undefined;
  commentCounts: Map<string, number>;
  files: ChangedFile[];
  onSelect: (path: string) => void;
  onToggleViewed: (path: string, viewed: boolean) => void;
  viewed: readonly string[];
}

const FileRow = ({
  active,
  comments,
  file,
  onSelect,
  onToggleViewed,
  viewed,
}: {
  active: boolean;
  comments: number;
  file: ChangedFile;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
  onToggleViewed: (path: string, viewed: boolean) => void;
  viewed: boolean;
}) => {
  const { dir, name } = splitPath(file.path);
  const onCheckedChange = useCallback(
    (checked: boolean | "indeterminate") =>
      onToggleViewed(file.path, checked === true),
    [file.path, onToggleViewed]
  );
  return (
    <li
      className={cn(
        "group/row hover:bg-surface-2 relative flex min-h-8 items-center gap-2 pr-3 transition-colors",
        active && "bg-surface-2"
      )}
    >
      <button
        aria-current={active ? "true" : undefined}
        className="focus-visible:after:outline-ring flex min-w-0 flex-1 items-center gap-2 self-stretch py-1.5 pl-3 text-left outline-none after:absolute after:inset-0 focus-visible:after:rounded-sm focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
        data-path={file.path}
        onClick={onSelect}
        title={file.path}
        type="button"
      >
        <StatusLetter file={file} />
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sm leading-tight",
            viewed && "opacity-60"
          )}
        >
          <span className="text-fg-3">{dir}</span>
          <span className="text-foreground font-[450]">{name}</span>
        </span>
      </button>
      {comments > 0 ? (
        <span className="text-fg-3 relative flex items-center gap-1 text-xs tabular-nums">
          <MessageSquareIcon aria-hidden="true" className="size-3" />
          {comments}
          <span className="sr-only"> comments</span>
        </span>
      ) : null}
      <LineCounts className="relative" file={file} />
      <Checkbox
        aria-label={`Mark ${name} as viewed`}
        checked={viewed}
        className="relative size-[15px]"
        onCheckedChange={onCheckedChange}
      />
    </li>
  );
};

/** Left column: status · path · comments · +/− · viewed. Click scrolls to the file. */
export const ChangedFileList = ({
  activePath,
  commentCounts,
  files,
  onSelect,
  onToggleViewed,
  viewed,
}: FileListProps) => {
  const select = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const { path } = event.currentTarget.dataset;
      if (path) {
        onSelect(path);
      }
    },
    [onSelect]
  );
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return (
    <nav
      aria-label="Changed files"
      className="flex w-[260px] shrink-0 flex-col border-r"
    >
      <div className="text-fg-3 flex h-8 shrink-0 items-center gap-2 px-3 text-xs">
        <span className="text-fg-2 font-medium">
          {files.length} {files.length === 1 ? "file" : "files"}
        </span>
        <span className="ml-auto tabular-nums">
          <span className="text-green">+{additions}</span>{" "}
          <span className="text-red">−{deletions}</span>
        </span>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto pb-2">
        {files.map((file) => (
          <FileRow
            active={file.path === activePath}
            comments={commentCounts.get(file.path) ?? 0}
            file={file}
            key={file.path}
            onSelect={select}
            onToggleViewed={onToggleViewed}
            viewed={viewed.includes(file.path)}
          />
        ))}
      </ul>
    </nav>
  );
};

interface FilePickerProps {
  activePath: string;
  files: ChangedFile[];
  onSelect: (path: string) => void;
  onToggleViewed: (path: string, viewed: boolean) => void;
  /** Phones show one file without its header, so the picker holds "viewed". */
  showViewed: boolean;
  viewed: readonly string[];
}

/** Phones: "format.ts ▾ 2/4" with previous / next, one file at a time. */
export const MobileFilePicker = ({
  activePath,
  files,
  onSelect,
  onToggleViewed,
  showViewed,
  viewed,
}: FilePickerProps) => {
  const index = Math.max(
    0,
    files.findIndex((item) => item.path === activePath)
  );
  const file = files[index];
  const previous = files[index - 1];
  const next = files[index + 1];
  const goPrevious = useCallback(() => {
    if (previous) {
      onSelect(previous.path);
    }
  }, [onSelect, previous]);
  const goNext = useCallback(() => {
    if (next) {
      onSelect(next.path);
    }
  }, [next, onSelect]);
  const isViewed = file ? viewed.includes(file.path) : false;
  const onCheckedChange = useCallback(
    (checked: boolean | "indeterminate") => {
      if (file) {
        onToggleViewed(file.path, checked === true);
      }
    },
    [file, onToggleViewed]
  );
  if (!file) {
    return null;
  }
  const { name } = splitPath(file.path);
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
      <Button
        aria-label="Previous file"
        disabled={!previous}
        onClick={goPrevious}
        size="icon-sm"
        variant="ghost"
      >
        <ChevronLeftIcon strokeWidth={1.8} />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="hover:bg-surface-2 focus-visible:outline-ring flex h-7.5 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-left outline-none focus-visible:outline-2"
            type="button"
          >
            <StatusLetter file={file} />
            <span className="min-w-0 truncate text-base font-[450]">
              {name}
            </span>
            <ChevronDownIcon
              aria-hidden="true"
              className="text-fg-4 size-3 shrink-0"
            />
            <span className="text-fg-3 ml-auto shrink-0 text-xs tabular-nums">
              {index + 1}/{files.length}
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[min(320px,90vw)]">
          <DropdownMenuRadioGroup onValueChange={onSelect} value={file.path}>
            {files.map((item) => (
              <DropdownMenuRadioItem key={item.path} value={item.path}>
                <StatusLetter file={item} />
                <span className="min-w-0 flex-1 truncate">
                  {splitPath(item.path).name}
                </span>
                <LineCounts file={item} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        aria-label="Next file"
        disabled={!next}
        onClick={goNext}
        size="icon-sm"
        variant="ghost"
      >
        <ChevronRightIcon strokeWidth={1.8} />
      </Button>
      {showViewed ? (
        <Checkbox
          aria-label={`Mark ${name} as viewed`}
          checked={isViewed}
          className="mr-1.5 ml-1 size-[15px]"
          onCheckedChange={onCheckedChange}
        />
      ) : null}
    </div>
  );
};
