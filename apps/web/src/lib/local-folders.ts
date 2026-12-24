import { api } from "@handoff/backend/convex/_generated/api";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useState } from "react";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { errorMessage } from "#/lib/repositories.ts";

// Local folders (desktop app): repositories that are git folders on the
// user's computer. Agents clone them into their sandbox and push their
// `handoff/` branches back into them; GitHub is not used at all.

/** The desktop app's build of the web app (GitHub is hidden there). */
export { IS_DESKTOP } from "./desktop.ts";

type AddLocalResult = FunctionReturnType<typeof api.repositories.addLocal>;

interface TauriGlobal {
  core?: {
    invoke?: (command: string, args?: Record<string, unknown>) => unknown;
  };
  dialog?: {
    open?: (options: Record<string, unknown>) => Promise<unknown>;
  };
}

const tauri = (): TauriGlobal | undefined =>
  typeof window === "undefined"
    ? undefined
    : (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;

/** Whether the desktop shell's window offers its own folder picker here. */
export const hasWindowPicker = (): boolean => {
  const global = tauri();
  return (
    typeof global?.dialog?.open === "function" ||
    typeof global?.core?.invoke === "function"
  );
};

const firstPath = (picked: unknown): string | null => {
  if (typeof picked === "string") {
    return picked;
  }
  if (Array.isArray(picked) && typeof picked[0] === "string") {
    return picked[0];
  }
  return null;
};

/** Opens the window's own folder picker; null when cancelled or unavailable. */
export const pickFolderInWindow = async (
  title: string
): Promise<string | null> => {
  const global = tauri();
  const options = { directory: true, multiple: false, title };
  if (typeof global?.dialog?.open === "function") {
    return firstPath(await global.dialog.open(options));
  }
  if (typeof global?.core?.invoke === "function") {
    return firstPath(
      await global.core.invoke("plugin:dialog|open", { options })
    );
  }
  return null;
};

const PATH_SEPARATORS = /[\\/]/u;

/** `C:\Users\me\app` → `app`; `/home/me/app/` → `app`. */
export const folderName = (path: string): string =>
  path.split(PATH_SEPARATORS).filter(Boolean).at(-1) ?? path;

export interface AddFolderState {
  add: (path: string, initGit?: boolean) => Promise<AddLocalResult | null>;
  /** Set while a folder is being checked or added. */
  pending: boolean;
}

/** `repositories.addLocal`, with errors turned into a toast-ready message. */
export const useAddLocalFolder = (
  onError: (message: string) => void
): AddFolderState => {
  const addLocal = useAction(api.repositories.addLocal);
  const [pending, setPending] = useState(false);
  const add = useCallback(
    async (path: string, initGit?: boolean) => {
      setPending(true);
      try {
        return await addLocal({
          path,
          ...(initGit ? { initGit: true } : {}),
        });
      } catch (error) {
        onError(errorMessage(error, "Couldn't add that folder. Try again."));
        return null;
      } finally {
        setPending(false);
      }
    },
    [addLocal, onError]
  );
  return { add, pending };
};

/** What Browse… gives back: a path, nothing (cancelled), or why it failed. */
export type BrowseResult =
  | { path: string }
  | { cancelled: true }
  | { error: string };

/**
 * Browse… in Add a folder (desktop app): the window's own picker when the
 * shell injected it, else the local runtime opens the native dialog
 * (`repositories.pickLocalFolder`). The page may be served to the window
 * without the Tauri globals (Windows WebView2), so the second path matters.
 */
export const useBrowseFolder = (): {
  available: boolean;
  browse: (title: string) => Promise<BrowseResult>;
} => {
  const pickOnComputer = useAction(api.repositories.pickLocalFolder);
  const browse = useCallback(
    async (title: string): Promise<BrowseResult> => {
      try {
        if (hasWindowPicker()) {
          const picked = await pickFolderInWindow(title);
          return picked ? { path: picked } : { cancelled: true };
        }
        const result = await pickOnComputer({});
        if (result.ok) {
          return { path: result.path };
        }
        return result.code === "cancelled"
          ? { cancelled: true }
          : { error: result.message };
      } catch (error) {
        return {
          error: errorMessage(
            error,
            "Couldn't open the folder picker. Type the path instead."
          ),
        };
      }
    },
    [pickOnComputer]
  );
  return { available: IS_DESKTOP || hasWindowPicker(), browse };
};
