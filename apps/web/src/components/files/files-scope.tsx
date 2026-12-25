import type { ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { orderForStrip } from "#/components/files/attachment-strip.tsx";
import { FileOpenerContext } from "#/components/files/file-opener.ts";
import { FileViewer } from "#/components/files/file-viewer.tsx";
import type { PresentedFile } from "#/lib/presented-files.ts";
import { fileFromPath, findLocalPaths } from "#/lib/presented-files.ts";

// The files of one message (its attachments, then the paths its text points
// at): whatever opens one of them, a card in the strip or a chip in the text,
// opens the viewer on that file with ←/→ through the rest. A file that isn't
// in `files` opens on its own (the app-wide scope has none).

interface Viewing {
  files: PresentedFile[];
  index: number;
}

interface FilesScopeProps {
  children: ReactNode;
  /** What ←/→ step through, in order. */
  files: readonly PresentedFile[];
}

export const FilesScope = ({ children, files }: FilesScopeProps) => {
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const open = useCallback(
    (file: PresentedFile) => {
      const index = files.findIndex((item) => item.path === file.path);
      setViewing(
        index === -1
          ? { files: [file], index: 0 }
          : { files: [...files], index }
      );
    },
    [files]
  );
  const close = useCallback(() => setViewing(null), []);
  const opener = useMemo(() => ({ open }), [open]);
  return (
    <FileOpenerContext value={opener}>
      {children}
      {viewing ? (
        <FileViewer
          files={viewing.files}
          initialIndex={viewing.index}
          onClose={close}
        />
      ) : null}
    </FileOpenerContext>
  );
};

/**
 * The scope of one message: its attachments in strip order, then the local
 * files its text names that aren't among them.
 */
export const MessageFilesScope = ({
  attachments,
  body,
  children,
}: {
  attachments: readonly PresentedFile[] | undefined;
  body: string;
  children: ReactNode;
}) => {
  const files = useMemo(() => {
    const ordered = orderForStrip(attachments ?? []);
    const known = new Set(ordered.map((file) => file.path));
    const named = findLocalPaths(body)
      .filter((path) => !known.has(path))
      .map(fileFromPath);
    return [...ordered, ...named];
  }, [attachments, body]);
  return <FilesScope files={files}>{children}</FilesScope>;
};
