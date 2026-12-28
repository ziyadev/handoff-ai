// "Do this on my computer": a button an agent puts under its message
// (uiBlockModel.ts, kind `run_on_computer`) carries a plain sentence for the
// person ("Lock your screen") and a command the agent wrote for this
// computer's shell. The local runtime runs it (packages/runtime
// local/computer.ts) in its own folder, with a timeout, and the person sees
// what came out.
//
// The guardrails live here, in code, not in any prompt:
// - `blocked`: never runs, confirmed or not (wiping a disk, everything in
//   the home folder, downloading and running a script, hiding the command).
// - `destructive`: the person confirms on every click (shutting down,
//   restarting, logging out, deleting, moving, killing apps, admin rights,
//   uninstalling, writing anywhere outside the action's own folder).
// - `normal`: the person confirms the plain sentence the first time only
//   (computerActions.ts remembers it).
// Pure module (no Convex imports): the web app imports it too.

export const COMMAND_SHELLS = ["powershell", "zsh", "bash"] as const;
export type CommandShell = (typeof COMMAND_SHELLS)[number];

export const COMMAND_MAX = 4000;
export const SAYS_MAX = 120;
export const DEFAULT_TIMEOUT_SECONDS = 60;
export const MAX_TIMEOUT_SECONDS = 300;

export type CommandRisk =
  | { level: "blocked"; reason: string }
  | { level: "destructive"; reason: string }
  | { level: "normal" };

interface Rule {
  pattern: RegExp;
  reason: string;
}

/** Where a command starts: line start, or after ; & | ( ` { or `then`/`do`. */
const AT = String.raw`(?:^|[;&|({\x60\n]|\b(?:then|do|else|sudo|exec|xargs|env|nohup|time)\s)\s*`;
const cmd = (names: string): RegExp =>
  new RegExp(`${AT}(?:${names})(?=$|[\\s;&|)])`, "imu");

const BLOCKED: readonly Rule[] = [
  {
    pattern:
      /--no-preserve-root|\brm\s+(?:--?[a-zA-Z-]*\s+)*-[a-zA-Z]*[rR][a-zA-Z]*\s+(?:--?[a-zA-Z-]*\s+)*(?:\/|\/\*|~|~\/|~\/\*|\$HOME|\$HOME\/\*|"\$HOME"|\/(?:Users|home|System|usr|etc|bin|var|Library|Applications))(?:\s|$|;)/u,
    reason: "It would erase the whole computer or your home folder.",
  },
  {
    pattern:
      /\b(?:mkfs(?:\.\w+)?|fdisk|parted|wipefs|diskpart|Format-Volume|Clear-Disk|Initialize-Disk)\b|\bdiskutil\s+(?:erase\w*|zeroDisk|randomDisk|secureErase|partitionDisk)\b|\bformat\s+[a-z]:/iu,
    reason: "It would erase a disk.",
  },
  {
    pattern: /\bdd\b[^\n]*\bof=\/dev\/|>\s*\/dev\/(?:sd|nvme|disk|hd)/u,
    reason: "It would write straight onto a disk.",
  },
  {
    pattern: /:\s*\(\s*\)\s*\{[^}]*:\s*\|\s*:/u,
    reason: "It would freeze the computer.",
  },
  {
    pattern:
      /\b(?:curl|wget|fetch)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b|\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b[^\n]*\|\s*(?:iex|Invoke-Expression)\b|\b(?:iex|Invoke-Expression)\b[^\n]*\b(?:DownloadString|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b/iu,
    reason: "It would download a program from the internet and run it.",
  },
  {
    pattern:
      /\s-(?:e|ec|enc|encodedcommand)\s+[A-Za-z0-9+/=]{16,}|\bbase64\s+(?:-d|--decode|-D)\b[^\n]*\|\s*(?:ba|z)?sh\b|\bFromBase64String\b/iu,
    reason: "It hides what it does, so it can't be checked.",
  },
  {
    pattern:
      /\b(?:Remove-Item|rm|ri|del|erase|rd|rmdir)\b[^\n]*(?:\s|['"])[A-Za-z]:\\?(?:['"]|\s|$)|\b(?:Remove-Item|ri)\b[^\n]*(?:\$env:(?:USERPROFILE|HOMEDRIVE|SystemRoot|windir)|\$HOME|~)\\?\*?(?:['"]|\s|$)/iu,
    reason: "It would erase a whole drive or your home folder.",
  },
  {
    pattern:
      /\bvssadmin\b[^\n]*\bdelete\b|\bwbadmin\b[^\n]*\bdelete\b|\bbcdedit\b|\bcipher\s+\/w\b|\bcsrutil\s+disable\b|\bspctl\s+--master-disable\b|\bSet-MpPreference\b[^\n]*-Disable|\bsetenforce\s+0\b|\btmutil\s+(?:delete|disable)\b/iu,
    reason:
      "It would switch off the computer's protection or delete its backups.",
  },
  {
    pattern:
      /\bchmod\s+-R\s+\d*7{2,}\s+\/(?:\s|$)|\bchown\s+-R\b[^\n]*\s\/(?:\s|$)/u,
    reason: "It would change permissions on the whole computer.",
  },
];

const DESTRUCTIVE: readonly Rule[] = [
  {
    pattern: cmd(
      "shutdown|reboot|halt|poweroff|Stop-Computer|Restart-Computer|logout|Logoff|tsdiscon"
    ),
    reason: "It shuts down, restarts or signs out of the computer.",
  },
  {
    pattern:
      /\bsystemctl\s+(?:poweroff|reboot|halt|kexec|suspend|hibernate|hybrid-sleep)\b|\bloginctl\s+(?:terminate|kill)|\bpmset\s+sleepnow\b|\bshut\s*down\b|\b(?:restart|log\s*out)\b[^\n]*\bSystem Events\b|\bSystem Events\b[^\n]*\b(?:restart|shut down|log out)\b|\bSetSuspendState\b|\bgnome-session-quit\b/iu,
    reason: "It shuts down, restarts, sleeps or signs out of the computer.",
  },
  {
    pattern: cmd(
      "rm|rmdir|unlink|shred|srm|del|erase|rd|Remove-Item|ri|Clear-Content|Clear-RecycleBin|trash|gio\\s+trash|truncate"
    ),
    reason: "It deletes files.",
  },
  {
    pattern:
      /\bempty\s+(?:the\s+)?trash\b|\bfind\b[^\n]*\s-delete\b|\bfind\b[^\n]*-exec\s+rm\b|\bgit\s+(?:clean\b|reset\s+--hard|push\b[^\n]*(?:--force|-f\b)|branch\s+-D)/iu,
    reason: "It deletes files or work that can't be brought back.",
  },
  {
    pattern: cmd("mv|move|Move-Item|mi|ren|rename|Rename-Item"),
    reason: "It moves or renames files.",
  },
  {
    pattern: cmd("kill|pkill|killall|taskkill|Stop-Process|spps|xkill"),
    reason: "It closes apps, and anything unsaved in them may be lost.",
  },
  {
    pattern:
      /(?:^|[;&|(\n]\s*)(?:sudo|doas|runas|pkexec|su)\b|-Verb\s+RunAs\b|\bosascript\b[^\n]*with administrator privileges/imu,
    reason: "It asks for administrator rights.",
  },
  {
    pattern:
      /\b(?:apt|apt-get|dnf|yum|pacman|zypper|snap|flatpak)\s+(?:remove|purge|autoremove|erase|uninstall|-R)\b|\bbrew\s+(?:uninstall|remove|rm|zap)\b|\bwinget\s+uninstall\b|\bchoco\s+uninstall\b|\bUninstall-(?:Package|Module)\b|\bRemove-AppxPackage\b|\b(?:npm|pnpm|yarn|bun)\s+(?:uninstall|remove|rm)\s+-g\b/iu,
    reason: "It uninstalls software.",
  },
  {
    pattern:
      /\breg\s+(?:delete|add|import)\b|\b(?:Remove-ItemProperty|Set-ItemProperty|New-ItemProperty)\b[^\n]*\bHK(?:LM|CU)|\bcrontab\s+-r\b|\blaunchctl\s+(?:unload|remove|bootout|disable)\b|\bsystemctl\s+(?:stop|disable|mask)\b|\bschtasks\b[^\n]*\/delete\b|\bnetsh\b[^\n]*\b(?:delete|reset)\b|\bnetworksetup\b[^\n]*-remove/iu,
    reason: "It changes how the computer is set up.",
  },
  {
    pattern:
      /\bchmod\b[^\n]*\s-R\b|\bchown\b|\bicacls\b|\btakeown\b|\bSet-Acl\b/iu,
    reason: "It changes who may open files.",
  },
];

/** A path that leaves the action's own folder: absolute, home, or `..`. */
const OUTSIDE_PATH =
  /^(?:\/|~|\$HOME|\$env:|%[A-Za-z]+%|[A-Za-z]:[\\/]|\\\\)|(?:^|[\\/])\.\.(?:[\\/]|$)/u;
const HARMLESS_TARGET =
  /^(?:\/dev\/null|\$null|nul|NUL|&\d|\/dev\/std(?:out|err))$/u;

/** Where a command writes: `>` / `>>` targets and writing commands' paths. */
const writeTargets = (command: string): string[] => {
  const targets: string[] = [];
  for (const match of command.matchAll(
    /(?<![0-9&<-])\d?>>?\s*(?<target>"[^"]+"|'[^']+'|[^\s;&|)]+)/gu
  )) {
    targets.push(match.groups?.target ?? "");
  }
  for (const match of command.matchAll(
    /\b(?:tee(?:\s+-a)?|Out-File(?:\s+-FilePath)?|Set-Content(?:\s+-Path)?|Add-Content(?:\s+-Path)?|New-Item(?:\s+-Path)?|-OutFile|-Destination|cp(?:\s+-[a-zA-Z]+)*\s+\S+|Copy-Item\s+\S+|ln(?:\s+-s)?\s+\S+|mkdir(?:\s+-p)?|touch|curl[^\n]*?\s-o|wget[^\n]*?\s-O)\s+(?<target>"[^"]+"|'[^']+'|[^\s;&|)]+)/giu
  )) {
    targets.push(match.groups?.target ?? "");
  }
  return targets
    .map((target) => target.replace(/^["']|["']$/gu, ""))
    .filter((target) => target.length > 0 && !HARMLESS_TARGET.test(target));
};

/**
 * How careful Handoff is with a command: never run it, confirm every click,
 * or confirm the plain sentence once. Checked by the server when the button
 * is made and again before every run.
 */
export const commandRisk = (command: string): CommandRisk => {
  const text = command.trim();
  if (text.length === 0) {
    return { level: "blocked", reason: "There's nothing to run." };
  }
  if (text.length > COMMAND_MAX) {
    return { level: "blocked", reason: "It's too long to check." };
  }
  for (const rule of BLOCKED) {
    if (rule.pattern.test(text)) {
      return { level: "blocked", reason: rule.reason };
    }
  }
  for (const rule of DESTRUCTIVE) {
    if (rule.pattern.test(text)) {
      return { level: "destructive", reason: rule.reason };
    }
  }
  if (writeTargets(text).some((target) => OUTSIDE_PATH.test(target))) {
    return {
      level: "destructive",
      reason: "It changes files outside Handoff's own folder.",
    };
  }
  return { level: "normal" };
};

export const isCommandShell = (value: unknown): value is CommandShell =>
  typeof value === "string" &&
  (COMMAND_SHELLS as readonly string[]).includes(value);

/** "PowerShell", "zsh", "bash": for the Details line. */
export const SHELL_NAMES: Record<CommandShell, string> = {
  powershell: "PowerShell",
  zsh: "zsh",
  bash: "bash",
};

/**
 * What the person agreed to: the sentence they read and the exact command
 * behind it. A changed sentence or command asks again.
 */
export const approvalText = (input: {
  command: string;
  says: string;
  shell: CommandShell;
}): string => `${input.shell}\n${input.says.trim()}\n${input.command.trim()}`;

/** How much of a command's output is kept and shown. */
export const OUTPUT_MAX = 8000;

/** The shells a command may be written for, by the computer's OS. */
const SHELLS_BY_OS: Record<string, { name: string; shells: CommandShell[] }> = {
  win32: { name: "Windows", shells: ["powershell"] },
  darwin: { name: "macOS", shells: ["zsh", "bash"] },
  linux: { name: "Linux", shells: ["bash", "zsh"] },
};

/**
 * Why a command written for `shell` can't run on this computer (`os` is
 * Node's platform name), or undefined when it fits or the OS is unknown.
 */
export const wrongShellReason = (
  shell: CommandShell,
  os: string | undefined
): string | undefined => {
  const known = os ? SHELLS_BY_OS[os] : undefined;
  if (!known || known.shells.includes(shell)) {
    return;
  }
  const [first] = known.shells;
  return `This computer runs ${known.name}: write the command for ${first ? SHELL_NAMES[first] : "its shell"}.`;
};
