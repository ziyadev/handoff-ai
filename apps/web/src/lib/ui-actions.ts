import type { ShellResult } from "#/lib/local-files.ts";

/**
 * The built-in shortcut a button an agent put under its message
 * (components/ui-blocks) or a checklist step takes on this computer: open a
 * web link, through the desktop shell (apps/desktop/src-tauri/src/
 * actions.rs). Files and folders open through lib/local-files.ts
 * (`openPath`, `revealPath`); anything else on the computer is a
 * "do this on my computer" command (api.computerActions.run). Only ever
 * called from a person's click.
 */

interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const shell = (): TauriInternals | undefined =>
  typeof window === "undefined"
    ? undefined
    : (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
        .__TAURI_INTERNALS__;

const invoke = async (
  command: "open_url",
  args: Record<string, unknown>
): Promise<ShellResult> => {
  const app = shell();
  if (!app) {
    return { message: "Do this from the Handoff desktop app.", ok: false };
  }
  try {
    await app.invoke(command, args);
    return { ok: true };
  } catch (error) {
    return {
      message:
        typeof error === "string" && error
          ? error
          : "Couldn't do that on this computer.",
      ok: false,
    };
  }
};

const WEB_URL = /^https?:\/\//iu;

/** Opens a web link in the person's browser (a new tab on the web). */
export const openUrl = async (url: string): Promise<ShellResult> => {
  if (!WEB_URL.test(url)) {
    return { message: "Only web links open from here.", ok: false };
  }
  if (shell()) {
    return await invoke("open_url", { url });
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return { ok: true };
};
