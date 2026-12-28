import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import type { ReactNode } from "react";
import { createContext, use, useMemo } from "react";
import { mergeFiles } from "#/lib/presented-files.ts";

// Files the surrounding task or chat already presented: a message that names
// one ("The list is in orders.md") shows it as a chip even when another
// message (a worker's update, the task's card) presented it. Nested
// providers add to the outer ones.

const NO_FILES: readonly PresentedFile[] = [];

const KnownFilesContext = createContext<readonly PresentedFile[]>(NO_FILES);

/** The files every message under the nearest providers may name. */
export const useKnownFiles = (): readonly PresentedFile[] =>
  use(KnownFilesContext);

export const KnownFilesProvider = ({
  children,
  files,
}: {
  children: ReactNode;
  files: readonly PresentedFile[];
}) => {
  const outer = use(KnownFilesContext);
  const merged = useMemo(
    () => (outer.length === 0 ? files : mergeFiles(files, outer)),
    [files, outer]
  );
  return <KnownFilesContext value={merged}>{children}</KnownFilesContext>;
};
