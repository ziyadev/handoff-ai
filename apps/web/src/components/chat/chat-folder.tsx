import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  AUTO_FOLDER,
  FolderPicker,
  useFolderActions,
} from "#/components/chat/composer/folder-picker.tsx";
import { repositoryLabel } from "#/lib/repo-label.ts";
import type { Repository } from "#/lib/repositories.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// A chat's folder lives in its header, never in the composer: the chip
// names it and changes it, and a chat without one shows only a quiet folder
// button. Handoff finds a folder named in the ask itself (or asks), so a
// new chat starts with none.

const NO_REPOSITORIES: readonly Repository[] = [];

/** The workspace's folders (repositories); undefined while loading. */
export const useRepositories = (): readonly Repository[] | undefined => {
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  return overview === null ? NO_REPOSITORIES : overview?.repositories;
};

/**
 * Changes a started chat's folder (chats.setRepository): big jobs (200 CVs,
 * a video) get one at any time. Tasks already started keep theirs.
 * Undefined before the chat exists.
 */
export const useChatFolderChange = (
  chatId: Id<"threads"> | undefined,
  repositories: readonly Repository[] | undefined
): ((id: string) => void) | undefined => {
  const setRepository = useMutation(api.chats.setRepository);
  const change = useCallback(
    (id: string) => {
      if (!chatId) {
        return;
      }
      const picked = repositories?.find((repo) => repo._id === id);
      setRepository({
        chatId,
        repositoryId: id ? (id as Id<"repositories">) : null,
      })
        .then(() => {
          toast.success(
            picked
              ? `This chat works in ${repositoryLabel(picked)} now`
              : "This chat works without a folder now"
          );
        })
        .catch((error: unknown) => {
          toast.error(
            threadErrorMessage(error, "Couldn't change the folder. Try again.")
          );
        });
    },
    [chatId, repositories, setRepository]
  );
  return chatId ? change : undefined;
};

/** The chat header's folder: its name to change it, or a folder button. */
export const ChatFolder = ({
  chatId,
  repositoryId,
}: {
  chatId: Id<"threads">;
  repositoryId?: Id<"repositories">;
}) => {
  const repositories = useRepositories();
  const change = useChatFolderChange(chatId, repositories);
  const actions = useFolderActions(change);
  const [open, setOpen] = useState(false);
  if (!change) {
    return null;
  }
  return (
    <>
      <FolderPicker
        actions={actions}
        onChange={change}
        onOpenChange={setOpen}
        open={open}
        repositories={repositories}
        value={repositoryId ?? AUTO_FOLDER}
      />
      {actions.dialog}
    </>
  );
};
