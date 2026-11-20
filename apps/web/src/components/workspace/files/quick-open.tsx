import { cn } from "cn";
import { FileIcon } from "lucide-react";
import { useCallback } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "#/components/ui/command.tsx";
import {
  splitPath,
  statusLabel,
  statusLetter,
  statusTone,
} from "#/components/workspace/files/file-meta.ts";
import type { ChangeStatus } from "#/lib/mock-workspace.ts";

// ⌘P "Go to file" for the Files tab, on the shared Command palette recipe
// (DESIGN.md 5.14). Changed files come first, then the rest of the repo; cmdk
// fuzzy-matches the full path, so "pay test" finds the Paystream test.

interface QuickOpenProps {
  onOpenChange: (open: boolean) => void;
  /** Opens the file pinned (an explicit pick, like VS Code's quick open). */
  onPick: (path: string) => void;
  open: boolean;
  paths: string[];
  repo: string;
  statusOf: (path: string) => ChangeStatus | undefined;
}

const FileRow = ({
  onPick,
  path,
  status,
}: {
  onPick: (path: string) => void;
  path: string;
  status: ChangeStatus | undefined;
}) => {
  const { dir, name } = splitPath(path);
  const select = useCallback(() => onPick(path), [onPick, path]);
  return (
    <CommandItem onSelect={select} value={path}>
      <FileIcon strokeWidth={1.8} />
      <span className="min-w-0 truncate">
        <span className="font-[450]">{name}</span>
        {dir ? <span className="text-fg-3 ml-2 text-sm">{dir}</span> : null}
      </span>
      {status ? (
        <span
          className={cn(
            "ml-auto shrink-0 font-mono text-[11px]",
            statusTone[status]
          )}
          title={statusLabel[status]}
        >
          {statusLetter[status]}
        </span>
      ) : null}
    </CommandItem>
  );
};

export const QuickOpen = ({
  onOpenChange,
  onPick,
  open,
  paths,
  repo,
  statusOf,
}: QuickOpenProps) => {
  const pick = useCallback(
    (path: string) => {
      onOpenChange(false);
      onPick(path);
    },
    [onOpenChange, onPick]
  );
  const changed = paths.filter((path) => statusOf(path));
  const rest = paths.filter((path) => !statusOf(path));
  return (
    <CommandDialog
      description={`Search the files in ${repo}`}
      onOpenChange={onOpenChange}
      open={open}
      title="Go to file"
    >
      <CommandInput placeholder="Go to file…" />
      <CommandList>
        <CommandEmpty>No files match.</CommandEmpty>
        {changed.length > 0 ? (
          <CommandGroup heading="Changed in this session">
            {changed.map((path) => (
              <FileRow
                key={path}
                onPick={pick}
                path={path}
                status={statusOf(path)}
              />
            ))}
          </CommandGroup>
        ) : null}
        <CommandGroup heading={repo}>
          {rest.map((path) => (
            <FileRow key={path} onPick={pick} path={path} status={undefined} />
          ))}
        </CommandGroup>
      </CommandList>
      <CommandFooter>
        <span>↑↓ navigate</span>
        <span>↵ open</span>
        <span>Esc close</span>
      </CommandFooter>
    </CommandDialog>
  );
};
