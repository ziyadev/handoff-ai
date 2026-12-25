import {
  ArrowDown01Icon,
  Folder01Icon,
  FolderOpenIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { useAddFolderDialog } from "#/components/repositories/add-folder-dialog.tsx";
import { RepoTile } from "#/components/repositories/repo-parts.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import {
  folderName,
  IS_DESKTOP,
  useAddLocalFolder,
  useBrowseFolder,
} from "#/lib/local-folders.ts";
import type { Repository } from "#/lib/repositories.ts";
import { useCan } from "#/lib/workspace.ts";

// The composer's folder picker (in its docked footer strip): which folder (repository) this chat's work is
// about. Lists the added folders, "Let Handoff pick", "Find a folder…" (type
// or browse a path) and, in the desktop app, "Browse…" straight to the
// computer's own folder picker.

/** Radio value for "let Handoff pick". */
export const AUTO_FOLDER = "";

const TRIGGER =
  "text-fg-2 hover:text-foreground hover:bg-surface-2 data-[state=open]:bg-surface-2 inline-flex h-6 max-w-[200px] min-w-0 items-center gap-1 rounded-md px-1.5 text-xs outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]";

const repoLabel = (repo: Repository) =>
  repo.kind === "local" ? repo.name : repo.fullName;

const repoWhere = (repo: Repository) => repo.localPath ?? repo.fullName;

interface FolderPickerProps {
  actions: FolderActions;
  onChange: (id: string) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** Undefined while loading. */
  repositories: readonly Repository[] | undefined;
  value: string;
}

export interface FolderActions {
  /** The computer has a folder picker to browse with. */
  available: boolean;
  /** Browse… straight to the computer's picker, then adds and picks it. */
  browse: () => void;
  /** The "Add a folder" dialog while it is open. */
  dialog: ReactNode;
  /** Opens "Add a folder" (type or browse a path). */
  openDialog: () => void;
}

/** Find a folder / Browse…, shared by the chip's menu and the `/` commands. */
export const useFolderActions = (
  onPicked: ((id: string) => void) | undefined
): FolderActions => {
  const { dialog, open: openDialog } = useAddFolderDialog(onPicked);
  const picker = useBrowseFolder();
  const { add } = useAddLocalFolder(toast.error);
  const browseAndAdd = useCallback(async () => {
    const picked = await picker.browse("Choose a project folder");
    if ("error" in picked) {
      toast.error(picked.error);
      return;
    }
    if (!("path" in picked)) {
      return;
    }
    const result = await add(picked.path);
    if (!result) {
      return;
    }
    if (!result.ok) {
      toast(result.message);
      // Not a git folder yet: the dialog offers to set it up.
      openDialog();
      return;
    }
    toast.success(`Working in ${folderName(picked.path)}`);
    onPicked?.(result.repositoryId);
  }, [add, onPicked, openDialog, picker]);
  const browse = useCallback(() => {
    browseAndAdd().catch(() => undefined);
  }, [browseAndAdd]);
  return { available: picker.available, browse, dialog, openDialog };
};

export const FolderPicker = ({
  actions,
  onChange,
  onOpenChange,
  open,
  repositories,
  value,
}: FolderPickerProps) => {
  const canAdd = useCan("integration:manage");
  const { available, browse, openDialog } = actions;
  const selected = useMemo(
    () => repositories?.find((repo) => repo._id === value),
    [repositories, value]
  );
  const noun = IS_DESKTOP ? "folder" : "repository";
  const label = selected ? repoLabel(selected) : "Any folder";
  const where = selected
    ? repoWhere(selected)
    : `Handoff picks the ${noun} from what you ask`;

  return (
    <DropdownMenu onOpenChange={onOpenChange} open={open}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              aria-label={`Folder: ${label}`}
              className={TRIGGER}
              data-slot="composer-folder"
              type="button"
            >
              {selected ? (
                <RepoTile
                  className="rounded-[4px]"
                  local={selected.kind === "local"}
                  size={13}
                />
              ) : (
                <Icon className="size-3.5 shrink-0" icon={Folder01Icon} />
              )}
              <span className="truncate">{label}</span>
              <Icon
                className="text-fg-4 size-3 shrink-0"
                icon={ArrowDown01Icon}
              />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent className="max-w-80 font-mono text-xs break-all">
          {where}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        className="w-[300px] max-w-[calc(100vw-16px)]"
        collisionPadding={8}
        side="top"
      >
        <DropdownMenuLabel>Work in</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={onChange} value={value}>
          <DropdownMenuRadioItem value={AUTO_FOLDER}>
            <LeadAvatar size={16} />
            <span className="flex min-w-0 flex-col">
              <span>Let Handoff pick</span>
              <span className="text-fg-3 text-xs">
                From what you ask, or none
              </span>
            </span>
          </DropdownMenuRadioItem>
          {(repositories ?? []).map((repo) => (
            <DropdownMenuRadioItem key={repo._id} value={repo._id}>
              <RepoTile
                className="rounded-[4px]"
                local={repo.kind === "local"}
                size={16}
              />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{repoLabel(repo)}</span>
                <span className="text-fg-3 truncate font-mono text-[11px]">
                  {repoWhere(repo)}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {canAdd && IS_DESKTOP ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={openDialog}>
              <Icon icon={Search01Icon} />
              Find a folder…
            </DropdownMenuItem>
            {available ? (
              <DropdownMenuItem onSelect={browse}>
                <Icon icon={FolderOpenIcon} />
                Browse…
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

interface FolderBadgeProps {
  repository: Repository | undefined;
}

/** A started chat's folder: shown, not changed (the chat already works there). */
export const FolderBadge = ({ repository }: FolderBadgeProps) => {
  const label = repository ? repoLabel(repository) : "Any folder";
  const where = repository
    ? repoWhere(repository)
    : "Handoff picks a folder for each task";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`Folder: ${label}`}
          className={cn(TRIGGER, "cursor-default hover:bg-transparent")}
          data-slot="composer-folder"
          type="button"
        >
          {repository ? (
            <RepoTile
              className="rounded-[4px]"
              local={repository.kind === "local"}
              size={13}
            />
          ) : (
            <Icon className="size-3.5 shrink-0" icon={Folder01Icon} />
          )}
          <span className="truncate">{label}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-80 font-mono text-xs break-all">
        {where}
      </TooltipContent>
    </Tooltip>
  );
};
