import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import { createContext, use } from "react";

// How a chip or card opens the file viewer without importing it (the viewer
// renders Markdown, which renders chips): `FilesScope` provides it, one per
// message, update or report.

export interface FileOpener {
  /** The scope's file a path in the text names, if it presents one. */
  fileAt: (path: string) => PresentedFile | undefined;
  /** The file a bare name in the text means ("orders.md"), if any. */
  fileNamed: (name: string) => PresentedFile | undefined;
  /** Matches the names `fileNamed` knows, in prose; none: no names. */
  namePattern: RegExp | undefined;
  open: (file: PresentedFile) => void;
}

export const FileOpenerContext = createContext<FileOpener | null>(null);

/** Opens a file in the nearest `FilesScope`'s viewer; `null` outside one. */
export const useFileOpener = (): FileOpener | null => use(FileOpenerContext);
