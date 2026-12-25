import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import type { FolderEntry } from "#/lib/local-files.ts";
import {
  listFolder,
  openPath,
  readTextFile,
  revealPath,
  useFilesToken,
} from "#/lib/local-files.ts";
import { TEXT_PREVIEW_LIMIT } from "#/lib/presented-files.ts";

/** Opens a file or folder in this computer's default app. */
export const openInDefaultApp = async (path: string): Promise<void> => {
  const result = await openPath(path);
  if (!result.ok) {
    toast.error(result.message);
  }
};

/** Shows it selected in Finder / Explorer / the file manager. */
export const showInFolder = async (path: string): Promise<void> => {
  const result = await revealPath(path);
  if (!result.ok) {
    toast.error(result.message);
  }
};

export const copyPath = async (path: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(path);
    toast.success("Path copied");
  } catch {
    toast.error("Couldn't copy the path.");
  }
};

/** A file shown in the viewer is read again when it's opened again. */
const PREVIEW_STALE_MS = 5000;

/** A text file's contents for the viewer (refused past the preview limit). */
export const useFileText = (path: string, enabled = true) => {
  const token = useFilesToken() ?? "";
  return useQuery({
    enabled: enabled && token !== "",
    queryFn: ({ signal }) =>
      readTextFile(path, token, TEXT_PREVIEW_LIMIT, signal),
    queryKey: ["local-files", "text", path],
    retry: false,
    staleTime: PREVIEW_STALE_MS,
  });
};

/** A folder's entries, folders first (folder cards and the folder viewer). */
export const useFolderEntries = (path: string, enabled = true) => {
  const token = useFilesToken() ?? "";
  return useQuery<FolderEntry[]>({
    enabled: enabled && token !== "",
    queryFn: ({ signal }) => listFolder(path, token, signal),
    queryKey: ["local-files", "list", path],
    retry: false,
    staleTime: PREVIEW_STALE_MS,
  });
};
