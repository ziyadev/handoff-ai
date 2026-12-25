import { useCallback, useMemo } from "react";
import { FileKindIcon } from "#/components/files/file-glyph.tsx";
import { useFileOpener } from "#/components/files/file-opener.ts";
import type { PresentedFile } from "#/lib/presented-files.ts";
import { fileFromPath } from "#/lib/presented-files.ts";

// A local file named in message text (a path, a `file://` link, a link to a
// path): an inline chip that opens the file viewer, instead of a link that
// goes nowhere. Inside a message it opens in the message's viewer (←/→
// through its other files); elsewhere, in the app's (file-opener.ts).

interface FileChipProps {
  /** The link's text; the file's name when absent. */
  label?: string;
  path: string;
}

const ChipButton = ({
  file,
  label,
}: {
  file: PresentedFile;
  label: string;
}) => {
  const opener = useFileOpener();
  const open = useCallback(() => opener?.open(file), [file, opener]);
  return (
    <button
      className="bg-surface-2 hover:bg-surface-3 text-foreground mx-px inline-flex max-w-full items-center gap-1 rounded-sm px-1 align-bottom text-[0.92em] leading-[1.45] font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      data-file-chip
      onClick={open}
      title={file.path}
      type="button"
    >
      <FileKindIcon className="size-[1.05em]" kind={file.kind} />
      <span className="truncate">{label}</span>
    </button>
  );
};

export const FileChip = ({ label, path }: FileChipProps) => {
  const file = useMemo(() => fileFromPath(path), [path]);
  return <ChipButton file={file} label={label || file.name} />;
};
