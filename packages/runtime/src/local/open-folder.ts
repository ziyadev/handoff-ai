/**
 * Shows a folder in the computer's file manager (desktop app: "Open folder"
 * on a thread or session). Explorer on Windows, Finder on macOS, the
 * desktop's default file manager (`xdg-open`) elsewhere.
 */
import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { normalizeLocalPath } from "../local-repo-spec.ts";

export type OpenFolderResult =
  | { ok: true }
  | { ok: false; code: "not_found" | "unavailable"; message: string };

export interface OpenerCommand {
  args: string[];
  program: string;
}

/** The program that opens `path` in the file manager on `platform`. */
export const openerFor = (
  platform: NodeJS.Platform,
  path: string
): OpenerCommand => {
  if (platform === "win32") {
    return { program: "explorer.exe", args: [path.replaceAll("/", "\\")] };
  }
  if (platform === "darwin") {
    return { program: "open", args: [path] };
  }
  return { program: "xdg-open", args: [path] };
};

const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/**
 * Starts the file manager on a folder. Answers once the program started:
 * Explorer exits 1 even when it opened the window, so its exit code says
 * nothing.
 */
export const openFolder = (
  raw: unknown,
  platform: NodeJS.Platform = process.platform
): Promise<OpenFolderResult> => {
  const normalized = normalizeLocalPath(raw);
  if (!normalized.ok) {
    return Promise.resolve({
      ok: false,
      code: "not_found",
      message: normalized.message,
    });
  }
  if (!isFolder(normalized.path)) {
    return Promise.resolve({
      ok: false,
      code: "not_found",
      message: `${normalized.path} isn't a folder on this computer anymore.`,
    });
  }
  const command = openerFor(platform, normalized.path);
  return new Promise((resolve) => {
    const child = spawn(command.program, command.args, {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.once("error", () =>
      resolve({
        ok: false,
        code: "unavailable",
        message: `Couldn't open a file manager here (${command.program}).`,
      })
    );
    child.once("spawn", () => {
      child.unref();
      resolve({ ok: true });
    });
  });
};
