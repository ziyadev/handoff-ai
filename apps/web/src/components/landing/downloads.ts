import { useSyncExternalStore } from "react";

// Desktop installers. The release workflow (.github/workflows/desktop-release.yml)
// uploads every installer under these fixed names, so `latest/download/<file>`
// always points at the newest release.

const RELEASES_URL = "https://github.com/ziyadev/handoff-ai/releases";

export const ALL_RELEASES_URL = `${RELEASES_URL}/latest`;

export type DesktopPlatform = "mac" | "windows" | "linux";

export interface DesktopInstaller {
  file: string;
  label: string;
}

export interface DesktopDownload {
  installers: readonly DesktopInstaller[];
  name: string;
  note: string;
  platform: DesktopPlatform;
}

export const installerUrl = (file: string): string =>
  `${RELEASES_URL}/latest/download/${file}`;

export const DESKTOP_DOWNLOADS: readonly DesktopDownload[] = [
  {
    platform: "mac",
    name: "macOS",
    note: "macOS 11 or later.",
    installers: [
      { file: "Handoff-macOS-arm64.dmg", label: "Apple silicon (.dmg)" },
      { file: "Handoff-macOS-x64.dmg", label: "Intel (.dmg)" },
    ],
  },
  {
    platform: "windows",
    name: "Windows",
    note: "Windows 10 or later. Agents need Git for Windows.",
    installers: [
      { file: "Handoff-Windows-x64-setup.exe", label: "Installer (.exe)" },
      { file: "Handoff-Windows-x64.msi", label: "MSI package (.msi)" },
    ],
  },
  {
    platform: "linux",
    name: "Linux",
    note: "x64. Needs git.",
    installers: [
      { file: "Handoff-Linux-x64.AppImage", label: "AppImage" },
      { file: "Handoff-Linux-x64.deb", label: "Debian / Ubuntu (.deb)" },
    ],
  },
];

const MAC_PATTERN = /mac/iu;
const WINDOWS_PATTERN = /win/iu;
const LINUX_PATTERN = /linux|x11/iu;
const MOBILE_PATTERN = /android|iphone|ipad/iu;

const detectPlatform = (): DesktopPlatform | null => {
  const agent = navigator.userAgent;
  if (MOBILE_PATTERN.test(agent)) {
    return null;
  }
  if (MAC_PATTERN.test(agent)) {
    return "mac";
  }
  if (WINDOWS_PATTERN.test(agent)) {
    return "windows";
  }
  if (LINUX_PATTERN.test(agent)) {
    return "linux";
  }
  return null;
};

const subscribe = () => () => undefined;

/** The visitor's desktop OS, or null on the server, phones and unknown agents. */
export const useDesktopPlatform = (): DesktopPlatform | null =>
  useSyncExternalStore(subscribe, detectPlatform, () => null);
