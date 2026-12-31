import {
  ArrowDown01Icon,
  BubbleChatSearchIcon,
  Folder01Icon,
  FolderOpenIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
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
import { repositoryLabel } from "#/lib/repo-label.ts";
import type { Repository } from "#/lib/repositories.ts";
import { NO_FOLDER_LABEL } from "#/lib/thread-kind.ts";
import { useCan } from "#/lib/workspace.ts";

// A chat's folder picker, in the chat header (chat-folder.tsx): which folder
// (repository) this chat's work is about. The chip names the folder; a chat
// without one shows only a quiet folder button (never a "No folder" label).
// The menu: "No folder" first (research and discussion need none, and a
// folder named in the message is still found), the added folders, "Find a
// folder…" (type or browse a path) and, in the desktop app, "Browse…"
// straight to the computer's own folder picker.

/** Radio value for "No folder" (Handoff still finds one named in the ask). */
export const AUTO_FOLDER = "";

/** The folder's chip (DESIGN.md: the header's pill tag). */
const CHIP =
  "text-fg-3 bg-surface-2/70 hover:bg-surface-2 hover:text-foreground data-[state=open]:bg-surface-2 rounded-pill inline-flex h-6 max-w-[220px] min-w-0 shrink items-center gap-1 px-2 text-xs outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]";
/** No folder yet: a ghost icon button, like the header's other actions. */
const EMPTY =
  "text-fg-4 hover:text-foreground hover:bg-surface-2 data-[state=open]:bg-surface-2 inline-grid size-7 shrink-0 place-items-center rounded-md outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]";

const repoLabel = (repo: Repository) => repositoryLabel(repo);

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
  const label = selected ? repoLabel(selected) : NO_FOLDER_LABEL;
  const where = selected
    ? repoWhere(selected)
    : `Choose a ${noun} for this chat. Research and discussion need none; name one and Handoff finds it`;
  const trigger = selected ? (
    <button
      aria-label={`Folder: ${label}`}
      className={CHIP}
      data-slot="chat-folder"
      type="button"
    >
      <RepoTile
        className="rounded-[4px]"
        local={selected.kind === "local"}
        size={13}
      />
      <span className="truncate">{label}</span>
      <Icon className="text-fg-4 size-3 shrink-0" icon={ArrowDown01Icon} />
    </button>
  ) : (
    <button
      aria-label={`Choose a ${noun}`}
      className={EMPTY}
      data-slot="chat-folder"
      type="button"
    >
      <Icon className="size-4" icon={Folder01Icon} />
    </button>
  );

  return (
    <DropdownMenu onOpenChange={onOpenChange} open={open}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent
          className={
            selected ? "max-w-80 font-mono text-xs break-all" : "max-w-80"
          }
        >
          {where}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        className="w-[300px] max-w-[calc(100vw-16px)]"
        collisionPadding={8}
        side="bottom"
      >
        <DropdownMenuLabel>Work in</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={onChange} value={value}>
          <DropdownMenuRadioItem value={AUTO_FOLDER}>
            <Icon className="text-fg-3 size-4" icon={BubbleChatSearchIcon} />
            <span className="flex min-w-0 flex-col">
              <span>{NO_FOLDER_LABEL}</span>
              <span className="text-fg-3 text-xs">
                Research, discussion, or name a {noun} when you ask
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
