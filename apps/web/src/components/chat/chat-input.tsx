import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type {
  ChangeEvent,
  ClipboardEvent,
  KeyboardEvent,
  RefObject,
} from "react";
import { useCallback } from "react";
import {
  AttachButton,
  AttachmentChip,
  ComposerFooter,
  ComposerFrame,
  ComposerHeader,
  ComposerSubmit,
  ComposerTextarea,
} from "#/components/composer/composer-frame.tsx";
import type { AttachmentsState } from "#/components/composer/use-attachments.ts";
import {
  AUTO_REPO,
  RepositoryChip,
} from "#/components/home/composer-repository.tsx";
import type { Repository } from "#/lib/repositories.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";

export interface ChatInputProps {
  attachments: AttachmentsState;
  /** The greeting's big composer (more lines) or the docked one. */
  docked: boolean;
  onChange: (text: string) => void;
  /** Picks the folder (repository) a new chat looks at; omitted once it exists. */
  onRepositoryChange?: (id: string) => void;
  onSubmit: () => void;
  placeholder: string;
  /** `undefined` = Handoff picks (the default folder). */
  repositoryId?: Id<"repositories">;
  sending: boolean;
  text: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

const NO_REPOSITORIES: readonly Repository[] = [];

/**
 * The Home chat's composer: text, attachments and (before the chat exists)
 * the folder it is about. No permission or autonomy picker: chats run with
 * full permissions.
 */
export const ChatInput = ({
  attachments,
  docked,
  onChange,
  onRepositoryChange,
  onSubmit,
  placeholder,
  repositoryId,
  sending,
  text,
  textareaRef,
}: ChatInputProps) => {
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const repositories =
    overview === null ? NO_REPOSITORIES : overview?.repositories;
  const blocked =
    text.trim().length === 0 ||
    sending ||
    attachments.uploading ||
    attachments.failed;

  const change = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => onChange(event.target.value),
    [onChange]
  );
  const { add: addFiles } = attachments;
  const paste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const files = Array.from(event.clipboardData.files);
      if (files.length > 0 && !event.clipboardData.getData("text/plain")) {
        event.preventDefault();
        addFiles(files);
      }
    },
    [addFiles]
  );
  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) {
        return;
      }
      if (event.key === "Escape") {
        event.currentTarget.blur();
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (!blocked) {
          onSubmit();
        }
      }
    },
    [blocked, onSubmit]
  );

  return (
    <ComposerFrame onFiles={attachments.add}>
      <ComposerHeader
        className="px-2.5 pt-2.5 pb-0"
        open={attachments.attachments.length > 0}
      >
        {attachments.attachments.map((attachment) => (
          <AttachmentChip
            attachment={attachment}
            key={attachment.id}
            onRemove={attachments.remove}
          />
        ))}
      </ComposerHeader>
      <ComposerTextarea
        aria-label="Message Handoff"
        className={cn(
          "px-4 leading-[1.5]",
          docked
            ? "max-h-[40vh] min-h-[calc(1lh+24px)] pt-3.5 pb-2"
            : "max-h-[40vh] min-h-[calc(2lh+28px)] pt-4 pb-3 text-lg"
        )}
        onChange={change}
        onKeyDown={keyDown}
        onPaste={paste}
        placeholder={placeholder}
        ref={textareaRef}
        value={text}
      />
      <ComposerFooter className="gap-0.5 px-2 pt-0.5 pb-2">
        <AttachButton onFiles={attachments.add} />
        {onRepositoryChange ? (
          <RepositoryChip
            onChange={onRepositoryChange}
            repositories={repositories}
            text={text}
            unset={false}
            value={repositoryId ?? AUTO_REPO}
          />
        ) : null}
        <ComposerSubmit
          action="send"
          disabled={blocked}
          label="Send"
          loading={sending}
          onClick={onSubmit}
        />
      </ComposerFooter>
    </ComposerFrame>
  );
};
