import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  attachmentProblem,
  MAX_MESSAGE_ATTACHMENTS,
  tooManyFilesText,
  uploadContentType,
} from "@handoff/backend/convex/attachmentModel";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

// Composer attachments (DESIGN.md 12 Composer). Each file uploads as soon as
// it's added (attachments.generateUploadUrl with the file's hash -> POST ->
// attachments.register)
// and is sent with the message by id; image chips preview from an object URL.

export type AttachmentStatus = "error" | "ready" | "uploading";

export interface ComposerAttachment {
  /** Set once registered; sent with the message. */
  attachmentId?: Id<"threadAttachments">;
  error?: string;
  file: File;
  id: string;
  /** Object URL for image thumbnails; revoked on remove and unmount. */
  previewUrl?: string;
  status: AttachmentStatus;
}

const isImage = (file: File) => file.type.startsWith("image/");

const fileKey = (file: File) =>
  `${file.name}:${file.size}:${file.lastModified}`;

const revoke = (attachment: ComposerAttachment) => {
  if (attachment.previewUrl) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
};

const UPLOAD_FAILED = "Upload failed";

/** Lowercase hex SHA-256 of a file (attachments.generateUploadUrl). */
const sha256Hex = async (file: File) => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer()
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

/** The type to upload a file with, or why it can't be attached. */
const checkFile = (
  file: File
): { contentType: string } | { problem: string } => {
  const contentType = uploadContentType(file.name, file.type);
  const problem = attachmentProblem(
    file.name,
    contentType ?? file.type,
    file.size
  );
  if (problem || !contentType) {
    return { problem: problem ?? `${file.name} can't be attached.` };
  }
  return { contentType };
};

/** Long enough to read the note and reach its button. */
const TOO_MANY_NOTE_MS = 12_000;

export const useAttachments = () => {
  /**
   * What "Use a folder instead" does when more files are offered than one
   * message holds (the chat composer sets it: pick a folder for the chat);
   * unset, the note only explains.
   */
  const folderOffer = useRef<(() => void) | null>(null);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const latest = useRef(attachments);
  const generateUploadUrl = useMutation(api.attachments.generateUploadUrl);
  const register = useMutation(api.attachments.register);

  useEffect(() => {
    latest.current = attachments;
  }, [attachments]);

  useEffect(
    () => () => {
      for (const attachment of latest.current) {
        revoke(attachment);
      }
    },
    []
  );

  const update = useCallback(
    (id: string, fields: Partial<ComposerAttachment>) =>
      setAttachments((current) =>
        current.map((item) => (item.id === id ? { ...item, ...fields } : item))
      ),
    []
  );

  const upload = useCallback(
    async (id: string, file: File, contentType: string) => {
      try {
        // The upload ticket binds this file's hash and size to the caller.
        const url = await generateUploadUrl({
          sha256: await sha256Hex(file),
          size: file.size,
        });
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": contentType },
          body: file,
        });
        if (!response.ok) {
          throw new Error(UPLOAD_FAILED);
        }
        const { storageId } = (await response.json()) as {
          storageId: Id<"_storage">;
        };
        const result = await register({ storageId, name: file.name });
        if (result.ok) {
          update(id, { attachmentId: result.attachmentId, status: "ready" });
        } else {
          update(id, { error: result.message, status: "error" });
        }
      } catch {
        update(id, { error: UPLOAD_FAILED, status: "error" });
      }
    },
    [generateUploadUrl, register, update]
  );

  const add = useCallback(
    (files: Iterable<File>) => {
      const seen = new Set(latest.current.map((item) => fileKey(item.file)));
      let room = MAX_MESSAGE_ATTACHMENTS - latest.current.length;
      const added: ComposerAttachment[] = [];
      const offered = [...files];
      for (const file of offered) {
        const key = fileKey(file);
        if (seen.has(key)) {
          continue;
        }
        if (room <= 0) {
          // Say how many made it and how to give agents all of them: a
          // folder, one click away where the composer offers one.
          const pickFolder = folderOffer.current;
          toast.error(
            tooManyFilesText(
              latest.current.length + added.length,
              latest.current.length + offered.length
            ),
            pickFolder
              ? {
                  action: {
                    label: "Use a folder instead",
                    onClick: pickFolder,
                  },
                  duration: TOO_MANY_NOTE_MS,
                }
              : undefined
          );
          break;
        }
        const check = checkFile(file);
        if ("problem" in check) {
          toast.error(check.problem);
          continue;
        }
        const { contentType } = check;
        seen.add(key);
        room -= 1;
        const id = `${key}:${crypto.randomUUID()}`;
        added.push({
          file,
          id,
          previewUrl: isImage(file) ? URL.createObjectURL(file) : undefined,
          status: "uploading",
        });
        upload(id, file, contentType).catch(() => undefined);
      }
      if (added.length > 0) {
        setAttachments((current) => [...current, ...added]);
      }
    },
    [upload]
  );

  const remove = useCallback((id: string) => {
    setAttachments((current) => {
      const target = current.find((item) => item.id === id);
      if (target) {
        revoke(target);
      }
      return current.filter((item) => item.id !== id);
    });
  }, []);

  const clear = useCallback(() => {
    setAttachments((current) => {
      for (const attachment of current) {
        revoke(attachment);
      }
      return [];
    });
  }, []);

  /** Removes the chips of these (sent) attachments; newer ones stay. */
  const removeSent = useCallback((sent: readonly Id<"threadAttachments">[]) => {
    setAttachments((current) =>
      current.filter((item) => {
        const gone =
          item.attachmentId !== undefined && sent.includes(item.attachmentId);
        if (gone) {
          revoke(item);
        }
        return !gone;
      })
    );
  }, []);

  const attachmentIds = useMemo(
    () =>
      attachments.flatMap((item) =>
        item.attachmentId ? [item.attachmentId] : []
      ),
    [attachments]
  );
  const uploading = attachments.some((item) => item.status === "uploading");
  const failed = attachments.some((item) => item.status === "error");

  return {
    add,
    attachmentIds,
    attachments,
    clear,
    failed,
    folderOffer,
    remove,
    removeSent,
    uploading,
  };
};

export type AttachmentsState = ReturnType<typeof useAttachments>;

const KB = 1024;
const MB = KB * KB;

export const formatBytes = (bytes: number) => {
  if (bytes >= MB) {
    return `${(bytes / MB).toFixed(1)} MB`;
  }
  if (bytes >= KB) {
    return `${Math.round(bytes / KB)} KB`;
  }
  return `${bytes} B`;
};

/** Short uppercase extension for the file tag ("PNG", "PDF"). */
export const fileExtension = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1, dot + 5).toUpperCase() : "FILE";
};
