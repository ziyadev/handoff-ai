import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUpRight01Icon,
  Cancel01Icon,
  Copy01Icon,
  FolderOpenIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { KeyboardEvent } from "react";
import { useCallback, useState } from "react";
import {
  copyPath,
  openInDefaultApp,
  showInFolder,
} from "#/components/files/file-actions.ts";
import { FileGlyph } from "#/components/files/file-glyph.tsx";
import { FilePreview } from "#/components/files/file-previews.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { FolderEntry } from "#/lib/local-files.ts";
import { CAN_SHOW_LOCAL_FILES, revealLabel } from "#/lib/local-files.ts";
import {
  formatFileSize,
  keepsArrowKeys,
  kindLabel,
  viewerStep,
} from "#/lib/presented-files.ts";

// The file viewer: a large dialog (DESIGN.md §5.15, top-aligned) with the
// file's name, its actions (Open, Show in folder, Copy path) and a preview
// by kind. ←/→ step through the message's files; Esc closes, or goes back
// up when a folder's file is open. Radix traps focus and restores it to the
// chip or card that opened it.

/** One list the viewer steps through: a message's files or a folder's. */
interface Level {
  files: PresentedFile[];
  index: number;
  /** The folder this level lists (absent for the message's own files). */
  parent?: PresentedFile;
}

const asPresented = (entry: FolderEntry): PresentedFile => ({
  kind: entry.kind,
  mime: entry.mime,
  name: entry.name,
  path: entry.path,
  size: entry.size,
});

const metaLine = (file: PresentedFile, index: number, count: number) =>
  [
    kindLabel(file.kind),
    formatFileSize(file.size),
    count > 1 ? `${index + 1} of ${count}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

const HeaderIconButton = ({
  disabled,
  icon,
  label,
  onClick,
}: {
  disabled?: boolean;
  icon: typeof Copy01Icon;
  label: string;
  onClick: () => void;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={icon} />
      </Button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

interface FileViewerProps {
  files: PresentedFile[];
  /** Which file shows first. */
  initialIndex: number;
  onClose: () => void;
}

/** Previews a message's files, one at a time. Mount it to open it. */
export const FileViewer = ({
  files,
  initialIndex,
  onClose,
}: FileViewerProps) => {
  const [levels, setLevels] = useState<Level[]>(() => [
    { files, index: initialIndex },
  ]);
  const level = levels.at(-1) ?? { files, index: initialIndex };
  const file = level.files[level.index] ?? files[0];
  const count = level.files.length;

  const goTo = useCallback((index: number) => {
    setLevels((current) => {
      const top = current.at(-1);
      return top ? [...current.slice(0, -1), { ...top, index }] : current;
    });
  }, []);
  const back = useCallback(() => {
    setLevels((current) =>
      current.length > 1 ? current.slice(0, -1) : current
    );
  }, []);
  const openEntry = useCallback(
    (entry: FolderEntry, entries: FolderEntry[]) => {
      setLevels((current) => {
        const parent = current.at(-1);
        const folder = parent?.files[parent.index];
        return [
          ...current,
          {
            files: entries.map(asPresented),
            index: Math.max(
              0,
              entries.findIndex((item) => item.path === entry.path)
            ),
            parent: folder,
          },
        ];
      });
    },
    []
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        keepsArrowKeys(event.target as HTMLElement)
      ) {
        return;
      }
      const next = viewerStep(event.key, level.index, count);
      if (next !== undefined) {
        event.preventDefault();
        goTo(next);
      }
    },
    [count, goTo, level.index]
  );
  const onEscape = useCallback(
    (event: globalThis.KeyboardEvent) => {
      if (levels.length > 1) {
        event.preventDefault();
        back();
      }
    },
    [back, levels.length]
  );
  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        onClose();
      }
    },
    [onClose]
  );
  const previous = useCallback(
    () => goTo(level.index - 1),
    [goTo, level.index]
  );
  const next = useCallback(() => goTo(level.index + 1), [goTo, level.index]);

  if (!file) {
    return null;
  }
  const openFile = () => openInDefaultApp(file.path);
  const reveal = () => showInFolder(file.path);
  const copy = () => copyPath(file.path);
  const { parent } = level;

  return (
    <Dialog onOpenChange={onOpenChange} open>
      <DialogContent
        className="h-[80vh] max-w-[min(1120px,calc(100%-2rem))] gap-0 overflow-hidden p-0"
        data-file-viewer
        onEscapeKeyDown={onEscape}
        onKeyDown={onKeyDown}
        showCloseButton={false}
      >
        <header className="border-divider flex h-12 shrink-0 items-center gap-1.5 border-b pr-2 pl-3">
          {parent ? (
            <HeaderIconButton
              icon={ArrowLeft01Icon}
              label={`Back to ${parent.name}`}
              onClick={back}
            />
          ) : null}
          <FileGlyph kind={file.kind} size="sm" />
          <div className="ml-1 flex min-w-0 flex-1 items-baseline gap-2">
            <DialogTitle className="truncate text-base leading-normal">
              {parent ? (
                <span className="text-fg-3 font-normal">{parent.name} / </span>
              ) : null}
              {file.name}
            </DialogTitle>
            <span className="text-fg-3 shrink-0 text-xs tabular-nums max-sm:hidden">
              {metaLine(file, level.index, count)}
            </span>
          </div>
          <DialogDescription className="sr-only">{file.path}</DialogDescription>
          {CAN_SHOW_LOCAL_FILES ? (
            <>
              <Button onClick={openFile} size="sm" variant="secondary">
                <Icon icon={ArrowUpRight01Icon} />
                Open
              </Button>
              <Button onClick={reveal} size="sm" variant="ghost">
                <Icon icon={FolderOpenIcon} />
                <span className="max-md:sr-only">{revealLabel()}</span>
              </Button>
            </>
          ) : null}
          <HeaderIconButton
            icon={Copy01Icon}
            label="Copy path"
            onClick={copy}
          />
          {count > 1 ? (
            <div className="border-divider ml-1 flex items-center gap-0.5 border-l pl-1.5">
              <HeaderIconButton
                disabled={level.index === 0}
                icon={ArrowLeft01Icon}
                label="Previous file"
                onClick={previous}
              />
              <HeaderIconButton
                disabled={level.index === count - 1}
                icon={ArrowRight01Icon}
                label="Next file"
                onClick={next}
              />
            </div>
          ) : null}
          <DialogPrimitive.Close asChild>
            <Button
              aria-label="Close"
              className={cn(count > 1 ? "" : "ml-1")}
              size="icon-sm"
              variant="ghost"
            >
              <Icon icon={Cancel01Icon} />
            </Button>
          </DialogPrimitive.Close>
        </header>
        <div className="bg-sunken min-h-0 flex-1 overflow-auto">
          <FilePreview file={file} key={file.path} onOpenEntry={openEntry} />
        </div>
        <footer className="border-divider text-fg-3 flex h-8 shrink-0 items-center border-t px-3.5 font-mono text-[12px]">
          <span className="truncate" data-selectable title={file.path}>
            {file.path}
          </span>
        </footer>
      </DialogContent>
    </Dialog>
  );
};
