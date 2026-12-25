import { createContext, use } from "react";
import type { PresentedFile } from "#/lib/presented-files.ts";

// How a chip or card opens the file viewer without importing it (the viewer
// renders Markdown, which renders chips): `FilesScope` provides it, one per
// message and one for the whole app (app-shell.tsx) for chips elsewhere.

export interface FileOpener {
  open: (file: PresentedFile) => void;
}

export const FileOpenerContext = createContext<FileOpener | null>(null);

/** Opens a file in the nearest `FilesScope`'s viewer; `null` outside one. */
export const useFileOpener = (): FileOpener | null => use(FileOpenerContext);
