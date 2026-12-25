import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { BubbleChatSearchIcon, Folder01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useMemo } from "react";
import { useConnectGithub } from "#/components/connections/use-connect-github.tsx";
import type { PickerGroup } from "#/components/home/entity-picker.tsx";
import { EntityPicker } from "#/components/home/entity-picker.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { useAddFolderDialog } from "#/components/repositories/add-folder-dialog.tsx";
import { RepoKindIcon } from "#/components/repositories/repo-kind-icon.tsx";
import { RepoTile } from "#/components/repositories/repo-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { saveComposerDraft } from "#/lib/composer-draft.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { repositoryLabel } from "#/lib/repo-label.ts";
import type { Repository } from "#/lib/repositories.ts";
import { NO_FOLDER_LABEL } from "#/lib/thread-kind.ts";
import { useViewer } from "#/lib/viewer.ts";
import { useCan } from "#/lib/workspace.ts";

/** Picker value for "let Handoff pick a repository". */
export const AUTO_REPO = "";
/** Picker value for "no folder": research or discussion, nothing to ship. */
export const NO_FOLDER = "__no_folder__";
/** Matches no option, so the chip shows its empty label. */
const NOTHING_PICKED = "__none__";
/** Picker glyph size (matches the orchestrator avatars). */
const ICON_SIZE = 16;

const noFolderGroup: PickerGroup = {
  id: "none",
  options: [
    {
      id: NO_FOLDER,
      label: NO_FOLDER_LABEL,
      icon: (
        <Icon
          className="text-fg-3"
          icon={BubbleChatSearchIcon}
          size={ICON_SIZE}
        />
      ),
      meta: "Research, discussion",
    },
  ],
};

const folderGroups = (repositories: readonly Repository[]): PickerGroup[] =>
  repositories.length === 0
    ? []
    : [
        {
          id: "repositories",
          heading: IS_DESKTOP ? "Folders" : "Repositories",
          options: repositories.map((repo) => ({
            id: repo._id,
            label: repositoryLabel(repo),
            icon: (
              <RepoTile
                className="rounded-[5px]"
                local={repo.kind === "local"}
                size={ICON_SIZE}
              />
            ),
          })),
        },
        {
          id: "auto",
          options: [
            {
              id: AUTO_REPO,
              label: "Let Handoff pick",
              icon: <LeadAvatar size={ICON_SIZE} />,
            },
          ],
        },
      ];

const repositoryGroups = (
  repositories: readonly Repository[],
  withNone: boolean
): PickerGroup[] => {
  const groups = folderGroups(repositories);
  return withNone ? [noFolderGroup, ...groups] : groups;
};

interface RepositoryChipProps {
  /**
   * Offer "No folder" (research / discussion) first; picked with
   * `NO_FOLDER`. The picker shows even before there is any folder.
   */
  noFolder?: boolean;
  onChange: (id: string) => void;
  /** Undefined while loading. */
  repositories: readonly Repository[] | undefined;
  /** The composer's text, kept while the user is at GitHub. */
  text: string;
  /** The link's repository isn't connected: nothing is picked for them. */
  unset: boolean;
  value: string;
}

/** Desktop app: "Add a folder" until there is one (no GitHub). */
const AddFolderChip = ({ onChange }: { onChange: (id: string) => void }) => {
  const canAdd = useCan("integration:manage");
  const { dialog, open } = useAddFolderDialog(onChange);
  if (!canAdd) {
    return null;
  }
  return (
    <>
      <Button onClick={open} size="sm" variant="secondary">
        <Icon icon={Folder01Icon} />
        Add a folder
      </Button>
      {dialog}
    </>
  );
};

/**
 * Where the work happens; "Connect GitHub" until there is a repository
 * ("Add a folder" in the desktop app).
 */
export const RepositoryChip = (props: RepositoryChipProps) => {
  if (IS_DESKTOP && props.repositories?.length === 0 && !props.noFolder) {
    return <AddFolderChip onChange={props.onChange} />;
  }
  return <GithubRepositoryChip {...props} />;
};

const GithubRepositoryChip = ({
  noFolder = false,
  onChange,
  repositories,
  text,
  unset,
  value,
}: RepositoryChipProps) => {
  const canConnect = useCan("integration:manage");
  const { id: userId } = useViewer();
  const keepText = useCallback(
    () => saveComposerDraft(userId, text),
    [text, userId]
  );
  const { connect, dialog, pending } = useConnectGithub({
    beforeLeave: keepText,
  });
  const groups = useMemo(
    () => repositoryGroups(repositories ?? [], noFolder),
    [noFolder, repositories]
  );
  // Desktop app: another folder is one click away from the picker.
  const { dialog: addFolderDialog, open: openAddFolder } =
    useAddFolderDialog(onChange);
  const noRepositories = repositories?.length === 0;
  const pickerAction = useMemo(() => {
    if (!canConnect) {
      return;
    }
    if (IS_DESKTOP) {
      return {
        icon: <Icon className="size-4" icon={Folder01Icon} />,
        label: "Add a folder…",
        onSelect: openAddFolder,
      };
    }
    // "No folder" is picked; GitHub is one click away from the picker.
    if (noRepositories) {
      return {
        icon: <RepoKindIcon size={14} />,
        label: "Connect GitHub…",
        onSelect: connect,
      };
    }
  }, [canConnect, connect, noRepositories, openAddFolder]);
  if (repositories === undefined) {
    return <Skeleton className="h-6.5 w-24 rounded-md" />;
  }
  if (repositories.length > 0 || noFolder) {
    return (
      <>
        <EntityPicker
          action={pickerAction}
          emptyLabel={IS_DESKTOP ? "No folder yet" : "No repo yet"}
          groups={groups}
          label={IS_DESKTOP ? "Folder" : "Repository"}
          onChange={onChange}
          searchPlaceholder={
            IS_DESKTOP ? "Search folders…" : "Search repositories…"
          }
          value={unset ? NOTHING_PICKED : value}
        />
        {addFolderDialog}
        {dialog}
      </>
    );
  }
  if (!canConnect) {
    return null;
  }
  return (
    <>
      <Button
        className="text-fg-2"
        disabled={pending}
        onClick={connect}
        size="sm"
        variant="ghost"
      >
        <RepoKindIcon size={14} />
        Connect GitHub
      </Button>
      {dialog}
    </>
  );
};

type LinkedRepository = FunctionReturnType<typeof api.repositories.resolveUrl>;

/** What a pasted GitHub URL points at in this workspace. */
export const useLinkedRepository = (
  url: string | undefined
): { checking: boolean; linked: LinkedRepository | undefined } => {
  const { data, isPending } = useQuery(
    convexQuery(api.repositories.resolveUrl, url ? { url } : "skip")
  );
  return {
    checking: url !== undefined && isPending,
    linked: url ? data : undefined,
  };
};

interface ConnectRepositoryNoteProps {
  /** Sending stopped here: ask what to do about the repository. */
  asking: "backlog" | "todo" | undefined;
  /** `owner/name` from the pasted URL. */
  fullName: string;
  /** The GitHub App is on that account: the repository only needs picking. */
  installed: boolean;
  onSendWithout: () => void;
  sending: boolean;
  text: string;
}

/**
 * Under the text when a pasted URL's repository isn't connected yet. Sending
 * then asks: connect it, or go on without a repository.
 */
export const ConnectRepositoryNote = ({
  asking,
  fullName,
  installed,
  onSendWithout,
  sending,
  text,
}: ConnectRepositoryNoteProps) => {
  const canConnect = useCan("integration:manage");
  const { id: userId } = useViewer();
  const keepText = useCallback(
    () => saveComposerDraft(userId, text),
    [text, userId]
  );
  const { connect, dialog, pending } = useConnectGithub({
    beforeLeave: keepText,
    installed,
  });
  const next = canConnect
    ? "Connect it, or send without a repo?"
    : "Ask an admin to connect it, or send without a repo.";
  return (
    <div className="animate-rise-in flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 px-3.5 pb-1.5 text-sm">
      <p
        className="text-fg-2 w-full [overflow-wrap:anywhere]"
        role={asking ? "alert" : undefined}
      >
        {fullName} isn't connected.{asking ? ` ${next}` : null}
      </p>
      {canConnect ? (
        <Button
          disabled={pending || sending}
          onClick={connect}
          size="sm"
          variant={asking ? "default" : "secondary"}
        >
          <RepoKindIcon size={14} />
          Connect it
        </Button>
      ) : null}
      {asking ? (
        <Button
          disabled={sending}
          onClick={onSendWithout}
          size="sm"
          variant="secondary"
        >
          {asking === "backlog" ? "Save without a repo" : "Send without a repo"}
        </Button>
      ) : null}
      {dialog}
    </div>
  );
};
