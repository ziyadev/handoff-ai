/**
 * Where Google's CLIs and the Antigravity desktop app live on this computer,
 * per OS, besides the user's PATH. A desktop app gets a thin PATH (macOS
 * apps start without the shell's PATH; Windows keeps the PATH from login),
 * and the official Antigravity CLI installer doesn't add its folder to PATH
 * on Windows, so `agy` is looked for where its installers put it:
 *
 * - Official installer: `~/.local/bin/agy` (macOS, Linux; install.sh) and
 *   `%LOCALAPPDATA%\agy\bin\agy.exe` (Windows; install.ps1 / install.cmd).
 * - winget (`Google.AntigravityCLI`): `%LOCALAPPDATA%\Microsoft\WinGet\Links`.
 * - Homebrew: `/opt/homebrew/bin`, `/usr/local/bin`,
 *   `/home/linuxbrew/.linuxbrew/bin`.
 *
 * The Antigravity desktop app does not ship `agy` (its `resources/bin` has
 * only its language server and desktop helpers), but it shares its Google
 * sign-in with the CLI through the OS keyring: once `agy` is installed, a
 * user signed in to the app is signed in to `agy` too. The app's install
 * location is only used to say so.
 */
import { existsSync } from "node:fs";
import { join, win32 } from "node:path";

export interface HostPlaces {
  env: Record<string, string | undefined>;
  home: string;
  platform: NodeJS.Platform;
}

/** `%LOCALAPPDATA%`, else its default under the profile. */
const localAppData = ({ env, home }: HostPlaces): string =>
  env.LOCALAPPDATA ?? win32.join(home, "AppData", "Local");

/** Folders the Antigravity CLI's installers put `agy` in, per OS. */
export const antigravityCliDirs = (places: HostPlaces): string[] => {
  const { env, home, platform } = places;
  if (platform === "win32") {
    const local = localAppData(places);
    return [
      win32.join(local, "agy", "bin"),
      win32.join(local, "Microsoft", "WinGet", "Links"),
      win32.join(home, ".local", "bin"),
    ];
  }
  const dirs = [join(home, ".local", "bin")];
  if (env.XDG_BIN_HOME) {
    dirs.push(env.XDG_BIN_HOME);
  }
  if (platform === "darwin") {
    dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  } else {
    dirs.push("/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin");
  }
  return dirs;
};

/** Where the Antigravity desktop app is installed, per OS (any one found). */
export const antigravityAppPaths = (places: HostPlaces): string[] => {
  const { env, home, platform } = places;
  if (platform === "win32") {
    const programFiles = env.ProgramFiles ?? "C:\\Program Files";
    return [
      win32.join(localAppData(places), "Programs", "Antigravity"),
      win32.join(programFiles, "Antigravity"),
    ];
  }
  if (platform === "darwin") {
    return [
      "/Applications/Antigravity.app",
      join(home, "Applications", "Antigravity.app"),
    ];
  }
  return [
    "/usr/bin/antigravity-app",
    "/usr/local/bin/antigravity-app",
    "/opt/Antigravity",
    join(home, ".local", "bin", "antigravity-app"),
  ];
};

/** Whether the Antigravity desktop app is installed on this computer. */
export const hasAntigravityApp = (
  places: HostPlaces,
  exists: (path: string) => boolean = existsSync
): boolean => antigravityAppPaths(places).some((path) => exists(path));
