import type { PowerAction } from "@handoff/backend/convex/uiBlockModel";
import type { ShellResult } from "#/lib/local-files.ts";

/**
 * What a button an agent put under its message (components/ui-blocks) or a
 * checklist step does on this computer, through the desktop shell
 * (apps/desktop/src-tauri/src/actions.rs): open a web link, open an app, and
 * shut down / restart / sleep. Files and folders open through
 * lib/local-files.ts (`openPath`, `revealPath`). Only ever called from a
 * person's click; the power actions only after they confirmed.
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
  command: "open_url" | "open_app" | "system_power",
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

/** Opens an app on this computer by name or path. */
export const openApp = (app: string): Promise<ShellResult> =>
  invoke("open_app", { app });

/** Shuts down, restarts or sleeps the computer (after the person confirmed). */
export const systemPower = (action: PowerAction): Promise<ShellResult> =>
  invoke("system_power", { action });
