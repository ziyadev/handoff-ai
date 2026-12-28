import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import type { ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { orderForStrip } from "#/components/files/attachment-strip.tsx";
import { FileOpenerContext } from "#/components/files/file-opener.ts";
import { FileViewer } from "#/components/files/file-viewer.tsx";
import { useKnownFiles } from "#/components/files/known-files.tsx";
import {
  fileNamePattern,
  mergeFiles,
  presentedFileAt,
  presentedFileNamed,
} from "#/lib/presented-files.ts";

// The files one message (or update, or report) presents: whatever opens one
// of them, a card in the strip or a chip in the text, opens the viewer on
// that file with ←/→ through the rest, in strip order. A file the task or
// chat presented elsewhere (known-files.tsx) opens too when the text names
// it, by path or by name.

interface FilesScopeProps {
  children: ReactNode;
  /** The row's presented files (`attachments`). */
  files: readonly PresentedFile[] | undefined;
}

const NO_FILES: readonly PresentedFile[] = [];

export const FilesScope = ({ children, files = NO_FILES }: FilesScopeProps) => {
  const ordered = useMemo(() => orderForStrip(files), [files]);
  const known = useKnownFiles();
  const all = useMemo(() => mergeFiles(ordered, known), [ordered, known]);
  const namePattern = useMemo(() => fileNamePattern(all), [all]);
  const [viewing, setViewing] = useState<{
    files: PresentedFile[];
    index: number;
  } | null>(null);
  const open = useCallback(
    (file: PresentedFile) => {
      const at = ordered.findIndex((item) => item.path === file.path);
      // Not one of this row's own: it opens on its own after them.
      setViewing(
        at === -1
          ? { files: [...ordered, file], index: ordered.length }
          : { files: ordered, index: at }
      );
    },
    [ordered]
  );
  const fileAt = useCallback(
    (path: string) => presentedFileAt(all, path),
    [all]
  );
  const fileNamed = useCallback(
    (name: string) => presentedFileNamed(all, name),
    [all]
  );
  const close = useCallback(() => setViewing(null), []);
  const opener = useMemo(
    () => ({ fileAt, fileNamed, namePattern, open }),
    [fileAt, fileNamed, namePattern, open]
  );
  return (
    <FileOpenerContext value={opener}>
      {children}
      {viewing === null ? null : (
        <FileViewer
          files={viewing.files}
          initialIndex={viewing.index}
          onClose={close}
        />
      )}
    </FileOpenerContext>
  );
};
