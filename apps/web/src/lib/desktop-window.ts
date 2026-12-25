/**
 * The window buttons of the desktop app on Windows and Linux, where the
 * window has no native title bar (apps/desktop/src-tauri/src/lib.rs):
 * minimize, maximize / restore and close, through the Tauri window plugin
 * (capabilities/desktop-window.json). Closing goes through the window's close
 * request, so the shell decides what closing does. Only used when `IS_DESKTOP`.
 */

interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  metadata?: { currentWindow?: { label?: string } };
}

export type WindowAction = "minimize" | "toggle_maximize" | "close";

const tauri = (): TauriInternals | undefined =>
  (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
    .__TAURI_INTERNALS__;

const currentLabel = (): string =>
  tauri()?.metadata?.currentWindow?.label ?? "main";

/** The window plugin command for a button, or the maximized check. */
export const windowCommand = (action: WindowAction | "is_maximized"): string =>
  `plugin:window|${action}`;

export const runWindowAction = async (action: WindowAction): Promise<void> => {
  await tauri()
    ?.invoke(windowCommand(action), { label: currentLabel() })
    .catch(() => undefined);
};

export const isWindowMaximized = async (): Promise<boolean> => {
  const value = await tauri()
    ?.invoke(windowCommand("is_maximized"), {
      label: currentLabel(),
    })
    .catch(() => false);
  return value === true;
};
