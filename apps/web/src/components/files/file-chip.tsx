import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { FileKindIcon } from "#/components/files/file-glyph.tsx";
import { useFileOpener } from "#/components/files/file-opener.ts";

// A local file named in message text (a path, a `file://` link, a link to a
// path) that the message presents: an inline chip that opens it in the
// message's viewer (←/→ through its other files). A path it doesn't present
// (not there, or not one Handoff may show) renders as the text it was.

interface FileChipProps {
  /** How the text reads without a chip. */
  children: ReactNode;
  /** The link's text; the file's name when absent. */
  label?: string;
  path: string;
}

const ChipButton = ({
  file,
  label,
  open,
}: {
  file: PresentedFile;
  label: string;
  open: (file: PresentedFile) => void;
}) => {
  const onClick = useCallback(() => open(file), [file, open]);
  return (
    <button
      className="bg-surface-2 hover:bg-surface-3 text-foreground mx-px inline-flex max-w-full items-center gap-1 rounded-sm px-1 align-bottom text-[0.92em] leading-[1.45] font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      data-file-chip
      onClick={onClick}
      title={file.path}
      type="button"
    >
      <FileKindIcon className="size-[1.05em]" kind={file.kind} />
      <span className="truncate">{label}</span>
    </button>
  );
};

export const FileChip = ({ children, label, path }: FileChipProps) => {
  const opener = useFileOpener();
  const file = opener?.fileAt(path);
  if (!(opener && file)) {
    return children;
  }
  return (
    <ChipButton file={file} label={label || file.name} open={opener.open} />
  );
};
