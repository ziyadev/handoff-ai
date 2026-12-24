import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { AttachmentView } from "@handoff/backend/convex/attachmentModel";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createContext, use, useMemo } from "react";
import {
  fileExtension,
  formatBytes,
} from "#/components/composer/use-attachments.ts";
import { Icon } from "#/components/ui/icon.tsx";

// Files sent with thread messages (attachments.forThread): one subscription
// per thread, grouped by message; a message renders its images as
// thumbnails and other files as download chips (DESIGN.md 12 Composer chips).

type ByActivity = ReadonlyMap<string, AttachmentView[]>;

const EMPTY: ByActivity = new Map();
const AttachmentsContext = createContext<ByActivity>(EMPTY);
const THUMB_SIZE = 160;

interface ThreadAttachmentsProviderProps {
  children: ReactNode;
  threadId: Id<"threads"> | undefined;
}

export const ThreadAttachmentsProvider = ({
  children,
  threadId,
}: ThreadAttachmentsProviderProps) => {
  const { data } = useQuery(
    convexQuery(api.attachments.forThread, threadId ? { threadId } : "skip")
  );
  const byActivity = useMemo(() => {
    if (!data || data.length === 0) {
      return EMPTY;
    }
    const map = new Map<string, AttachmentView[]>();
    for (const attachment of data) {
      const list = map.get(attachment.activityId) ?? [];
      list.push(attachment);
      map.set(attachment.activityId, list);
    }
    return map;
  }, [data]);
  return <AttachmentsContext value={byActivity}>{children}</AttachmentsContext>;
};

const ImageThumb = ({ file }: { file: AttachmentView }) =>
  file.url ? (
    <li>
      <a
        aria-label={`Open ${file.name}`}
        className="bg-sunken block overflow-hidden rounded-lg shadow-[0_0_0_1px_var(--border)] outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        href={file.url}
        rel="noopener noreferrer"
        target="_blank"
      >
        <img
          alt={file.name}
          className="max-h-40 max-w-60 object-cover"
          height={THUMB_SIZE}
          loading="lazy"
          src={file.url}
          width={THUMB_SIZE}
        />
      </a>
    </li>
  ) : null;

const FileChip = ({ file }: { file: AttachmentView }) => {
  const body = (
    <>
      <span className="bg-sunken text-fg-2 grid size-8 shrink-0 place-items-center rounded-md font-mono text-[10.5px] tracking-[-0.01em]">
        {fileExtension(file.name)}
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-medium">{file.name}</span>
        <span className="text-fg-3 text-2xs tabular-nums">
          {file.url ? formatBytes(file.size) : "Unavailable"}
        </span>
      </span>
      {file.url ? (
        <Icon
          aria-hidden="true"
          className="text-fg-3 size-3.5"
          icon={Download01Icon}
        />
      ) : null}
    </>
  );
  const className =
    "bg-background flex h-10 max-w-[240px] items-center gap-2 rounded-lg py-1 pr-2.5 pl-1 shadow-[0_0_0_1px_var(--border)]";
  return (
    <li>
      {file.url ? (
        <a
          aria-label={`Download ${file.name}`}
          className={`${className} hover:bg-surface-2 outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]`}
          download={file.name}
          href={file.url}
          rel="noopener noreferrer"
          target="_blank"
        >
          {body}
        </a>
      ) : (
        <span className={className}>{body}</span>
      )}
    </li>
  );
};

/** A message's files: image thumbnails, then download chips. */
export const MessageAttachments = ({ activityId }: { activityId: string }) => {
  const files = use(AttachmentsContext).get(activityId);
  if (!files || files.length === 0) {
    return null;
  }
  const images = files.filter((file) => file.kind === "image" && file.url);
  const others = files.filter((file) => !images.includes(file));
  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      {images.length > 0 ? (
        <ul aria-label="Images" className="flex flex-wrap gap-1.5">
          {images.map((file) => (
            <ImageThumb file={file} key={file._id} />
          ))}
        </ul>
      ) : null}
      {others.length > 0 ? (
        <ul aria-label="Files" className="flex flex-wrap gap-1.5">
          {others.map((file) => (
            <FileChip file={file} key={file._id} />
          ))}
        </ul>
      ) : null}
    </div>
  );
};
