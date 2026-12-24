/**
 * The native "choose a folder" dialog on the user's computer, opened by the
 * local runtime (desktop app). Used by Add a folder when the window's own
 * picker isn't available, and by the orchestrator's add_folder tool, so a
 * person can say "pick a folder" in a thread.
 *
 * - Windows: PowerShell + System.Windows.Forms.FolderBrowserDialog, topmost.
 * - macOS: `osascript` `choose folder`.
 * - Linux: `zenity`, then `kdialog`.
 */
import { spawn } from "node:child_process";

export type PickResult =
  | { ok: true; path: string }
  | { ok: false; code: "cancelled" | "unavailable"; message: string };

/** How long the dialog may stay open before it counts as cancelled. */
export const PICK_TIMEOUT_MS = 10 * 60_000;

const WINDOWS_SCRIPT = [
  "Add-Type -AssemblyName System.Windows.Forms",
  "$owner = New-Object System.Windows.Forms.Form",
  "$owner.TopMost = $true",
  "$owner.ShowInTaskbar = $false",
  "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
  "$dialog.Description = $env:HANDOFF_PICK_TITLE",
  "$dialog.ShowNewFolderButton = $true",
  "if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
].join("; ");

export interface PickerCommand {
  args: string[];
  program: string;
}

const commandsFor = (
  platform: NodeJS.Platform,
  title: string
): PickerCommand[] => {
  if (platform === "win32") {
    return [
      {
        program: "powershell.exe",
        args: [
          "-NoProfile",
          "-STA",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-Command",
          WINDOWS_SCRIPT,
        ],
      },
    ];
  }
  if (platform === "darwin") {
    const prompt = title.replaceAll('"', "'");
    return [
      {
        program: "osascript",
        args: ["-e", `POSIX path of (choose folder with prompt "${prompt}")`],
      },
    ];
  }
  return [
    {
      program: "zenity",
      args: ["--file-selection", "--directory", `--title=${title}`],
    },
    {
      program: "kdialog",
      args: ["--getexistingdirectory", ".", "--title", title],
    },
  ];
};

export interface Ran {
  code: number;
  missing: boolean;
  stdout: string;
}

const runPicker = (command: PickerCommand, title: string): Promise<Ran> =>
  new Promise((resolve) => {
    let stdout = "";
    let settled = false;
    const done = (ran: Ran) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(ran);
      }
    };
    const child = spawn(command.program, command.args, {
      env: { ...process.env, HANDOFF_PICK_TITLE: title },
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: false,
    });
    const timer = setTimeout(() => {
      child.kill();
      done({ code: 1, missing: false, stdout: "" });
    }, PICK_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.once("error", () => done({ code: -1, missing: true, stdout: "" }));
    child.once("close", (code) =>
      done({ code: code ?? 1, missing: false, stdout })
    );
  });

/** zenity, kdialog and osascript exit 1 when the person cancels. */
const CANCEL_EXIT_CODE = 1;

const TRAILING_SEPARATOR = /[\\/]+$/u;

/** Strips the trailing separator macOS adds, but keeps a bare root. */
export const cleanPickedPath = (raw: string): string => {
  const path = raw.trim();
  const stripped = path.replace(TRAILING_SEPARATOR, "");
  return stripped === "" || stripped.endsWith(":") ? path : stripped;
};

/** Linux and other Unixes need a desktop session to show a dialog. */
const hasDisplay = (
  platform: NodeJS.Platform,
  environment: Record<string, string | undefined>
): boolean => {
  // Headless runs (tests, CI) can turn the dialog off.
  if (environment.HANDOFF_FOLDER_DIALOG === "off") {
    return false;
  }
  return (
    platform === "win32" ||
    platform === "darwin" ||
    Boolean(environment.DISPLAY || environment.WAYLAND_DISPLAY)
  );
};

const unavailable = (platform: NodeJS.Platform): PickResult => ({
  ok: false,
  code: "unavailable",
  message:
    platform === "win32" || platform === "darwin"
      ? "The folder dialog couldn't open. Type the folder's path instead."
      : "No folder dialog is available on this computer (install zenity). Type the folder's path instead.",
});

export interface PickOptions {
  environment?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  run?: (command: PickerCommand, title: string) => Promise<Ran>;
}

/** Opens the native folder dialog and waits for the person's choice. */
export const pickFolder = async (
  title = "Choose a project folder for Handoff",
  options: PickOptions = {}
): Promise<PickResult> => {
  const platform = options.platform ?? process.platform;
  const run = options.run ?? runPicker;
  if (!hasDisplay(platform, options.environment ?? process.env)) {
    return unavailable(platform);
  }
  for (const command of commandsFor(platform, title)) {
    // biome-ignore lint/performance/noAwaitInLoops: fallbacks, in order.
    const ran = await run(command, title);
    // Missing, or it crashed (no display, no GTK): try the next one.
    if (ran.missing || ran.code > CANCEL_EXIT_CODE || ran.code < 0) {
      continue;
    }
    const path = cleanPickedPath(ran.stdout);
    if (ran.code === 0 && path) {
      return { ok: true, path };
    }
    return {
      ok: false,
      code: "cancelled",
      message: "No folder was chosen.",
    };
  }
  return unavailable(platform);
};
