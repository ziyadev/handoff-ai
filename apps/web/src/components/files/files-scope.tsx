import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import type { ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { orderForStrip } from "#/components/files/attachment-strip.tsx";
import { FileOpenerContext } from "#/components/files/file-opener.ts";
import { FileViewer } from "#/components/files/file-viewer.tsx";
import { presentedFileAt } from "#/lib/presented-files.ts";

// The files one message (or update, or report) presents: whatever opens one
// of them, a card in the strip or a chip in the text, opens the viewer on
// that file with ←/→ through the rest, in strip order.

interface FilesScopeProps {
  children: ReactNode;
  /** The row's presented files (`attachments`). */
  files: readonly PresentedFile[] | undefined;
}

const NO_FILES: readonly PresentedFile[] = [];

export const FilesScope = ({ children, files = NO_FILES }: FilesScopeProps) => {
  const ordered = useMemo(() => orderForStrip(files), [files]);
  const [index, setIndex] = useState<number | null>(null);
  const open = useCallback(
    (file: PresentedFile) => {
      const at = ordered.findIndex((item) => item.path === file.path);
      setIndex(at === -1 ? null : at);
    },
    [ordered]
  );
  const fileAt = useCallback(
    (path: string) => presentedFileAt(ordered, path),
    [ordered]
  );
  const close = useCallback(() => setIndex(null), []);
  const opener = useMemo(() => ({ fileAt, open }), [fileAt, open]);
  return (
    <FileOpenerContext value={opener}>
      {children}
      {index === null ? null : (
        <FileViewer files={ordered} initialIndex={index} onClose={close} />
      )}
    </FileOpenerContext>
  );
};
