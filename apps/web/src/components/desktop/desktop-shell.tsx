import { useEffect } from "react";
import { WindowControls } from "#/components/desktop/window-controls.tsx";
import { SettingsWindowHost } from "#/components/settings/settings-window.tsx";
import { installCrashReporting } from "#/lib/crash-reports.ts";
import { installDesktopShell } from "#/lib/desktop-shell.ts";

/**
 * Desktop app only (`IS_DESKTOP`): installs the app behaviours (no browser
 * menu, reload or print; one fixed zoom level), a strip along the top that moves the
 * window on pages without a title bar of their own (desktop.css hides it when
 * a page has one) and, on Windows and Linux, where the window has no native
 * title bar, the minimize / maximize / close buttons at its top right.
 */
export const DesktopShell = () => {
  useEffect(() => installDesktopShell(), []);
  // This window's errors, while crash reports are on.
  useEffect(() => installCrashReporting(), []);
  return (
    <>
      <div aria-hidden className="desktop-drag-strip" data-tauri-drag-region />
      <WindowControls />
      <SettingsWindowHost />
    </>
  );
};
