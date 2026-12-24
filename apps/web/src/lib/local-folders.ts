import { api } from "@handoff/backend/convex/_generated/api";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useState } from "react";
import { errorMessage } from "#/lib/repositories.ts";

// Local folders (desktop app): repositories that are git folders on the
// user's computer. Agents clone them into their sandbox and push their
// `handoff/` branches back into them; GitHub is not used at all.

/** The desktop app's build of the web app (GitHub is hidden there). */
export const IS_DESKTOP = import.meta.env.VITE_HANDOFF_DESKTOP === "1";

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

/** Whether the desktop shell offers its native folder picker here. */
export const canPickFolder = (): boolean => {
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

/** Opens the native folder picker; null when cancelled or unavailable. */
export const pickFolder = async (title: string): Promise<string | null> => {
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
