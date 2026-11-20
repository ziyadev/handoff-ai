import { useCallback, useEffect, useRef, useState } from "react";

// Client-side attachments for a composer (DESIGN.md 12 Composer). Files stay in
// memory with object-URL previews until an upload backend exists.

export interface ComposerAttachment {
  file: File;
  id: string;
  /** Object URL for image thumbnails; revoked on remove and unmount. */
  previewUrl?: string;
}

const MAX_ATTACHMENTS = 10;

const isImage = (file: File) => file.type.startsWith("image/");

const fileKey = (file: File) =>
  `${file.name}:${file.size}:${file.lastModified}`;

const revoke = (attachment: ComposerAttachment) => {
  if (attachment.previewUrl) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
};

export const useAttachments = () => {
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const latest = useRef(attachments);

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

  const add = useCallback((files: Iterable<File>) => {
    setAttachments((current) => {
      const seen = new Set(current.map((item) => fileKey(item.file)));
      const next = [...current];
      for (const file of files) {
        if (next.length >= MAX_ATTACHMENTS) {
          break;
        }
        const key = fileKey(file);
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        next.push({
          file,
          id: `${key}:${crypto.randomUUID()}`,
          previewUrl: isImage(file) ? URL.createObjectURL(file) : undefined,
        });
      }
      return next;
    });
  }, []);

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

  return { add, attachments, clear, remove };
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
