/**
 * The real auto-update, end to end, on Windows: two real NSIS installers
 * (the release's Windows artifact), version X and X+1, the second signed
 * with a key made for this run, served with a `latest.json` from a local
 * HTTP server. X is installed per user, quietly, like a person's install,
 * and runs on the real desktop of the machine (a GitHub Windows runner has
 * one): the idle time is Windows' own (GetLastInputInfo), the fullscreen
 * window is a real borderless, maximized, topmost window, the input is
 * SendInput's, and installing really runs the downloaded installer, which
 * replaces the app and starts it again.
 *
 * Checks, in order (screenshots of the screen at each state in E2E_OUT):
 *
 * a. the background check finds X+1 and downloads it on a thread in
 *    Windows' background mode, and keeps it on disk;
 * b. with a fullscreen window in front and nobody touching the computer, or
 *    with input every few seconds in a normal window, it does NOT install,
 *    past the time away;
 * c. once nobody touches the computer for the time away
 *    (HANDOFF_UPDATE_AWAY_MS, test builds only) with nothing fullscreen, it
 *    installs quietly: no window of the installer or of Handoff appears
 *    and the window in front never changes (watched every 100 ms), the
 *    installed app is X+1 and runs, in the tray (its icon, no window), and
 *    once opened it is back on the screen it was on;
 * d. "Restart to update" (a real click on the sidebar card) installs and
 *    starts X+1, in front;
 * e. quitting (a real right click on the tray icon, Quit Handoff) installs
 *    it without starting it again; the next launch is X+1.
 *
 * It installs Handoff for the Windows user running it and uses its data
 * folders: run it on a throwaway machine (CI), never on your own.
 *
 * Builds (unless E2E_SETUP_X and E2E_SETUP_Y name them): the resources must
 * be built (`bun run build:resources` in apps/desktop); this builds
 * `tauri build --bundles nsis --features e2e-updates` twice. The private key
 * lives in E2E_OUT only, never in the repository.
 *
 * Run: bun apps/desktop/e2e/update-real-windows.ts
 * Env: E2E_OUT, E2E_SETUP_X / E2E_SETUP_Y (+ .sig next to Y),
 * E2E_UPDATE_KEY_DIR (the key pair the builds were signed with).
 */
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const DESKTOP = resolve(import.meta.dirname, "..");
const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-update-real-"));
const SHOTS = join(OUT, "shots");
const VERSION_X = process.env.E2E_VERSION_X ?? "0.1.900";
const VERSION_Y = process.env.E2E_VERSION_Y ?? "0.1.901";
const NOTE = "Updates install by themselves, for real";
/** The test builds' time away (the release waits 10 minutes). */
const AWAY_MS = 20_000;
/** How often the web app asks whether it may install (AWAY_CHECK_MS). */
const AWAY_POLL_MS = 30_000;
/** Long enough for two of the web app's checks past the time away. */
const HOLD_MS = AWAY_MS + 2 * AWAY_POLL_MS + 10_000;
/** A page in the background may have its timers slowed to once a minute. */
const BACKGROUND_TIMER_MS = 60_000;
const SERVE_BYTES_PER_SECOND = 12 * 1024 * 1024;
const START_TIMEOUT_MS = 300_000;
const UPDATE_TIMEOUT_MS = 240_000;
const POLL_MS = 500;
const MAIN_MIN_WIDTH = 900;
const INPUT_EVERY_MS = 4000;
const ONE_HOUR_MS = 60 * 60_000;
/** The sidebar's Team and Home rows, and where to look at their color. */
const TEAM_ITEM = { x: 70, y: 225 };
const HOME_ITEM_Y = 76;
const ROW_PROBE_X = 250;
/** The highlighted sidebar row (as on Linux, update-real.ts). */
const ACTIVE_ROW = [234, 232, 227] as const;
const COLOR_SLACK = 3;
/** "Restart to update" on the sidebar card, from the client area's bottom. */
const RESTART_BUTTON = { x: 150, y: -82 };
const WEB_URL = "http://127.0.0.1:14000";
const CONVEX_URL = "http://127.0.0.1:13210";
const CONVEX_SITE_URL = "http://127.0.0.1:13211";
const LOCAL_ACCOUNT_EMAIL = "you@handoff.local";
const EXE_NAME = "handoff-desktop";
const DESK_LINE_FIELDS = 6;

const step = (text: string) => {
  process.stdout.write(`▶ ${text}\n`);
};
const note = (text: string) => {
  process.stdout.write(`  ${text}\n`);
};
const LINE_END = /\r?\n/u;
const sleep = (ms: number) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });
const fail = (message: string): never => {
  throw new Error(message);
};

const waitFor = async <T>(
  what: string,
  timeoutMs: number,
  probe: () => T | undefined | Promise<T | undefined>,
  deadline = Date.now() + timeoutMs
): Promise<T> => {
  const value = await probe();
  if (value !== undefined) {
    return value;
  }
  if (Date.now() > deadline) {
    return fail(`timed out waiting for ${what}`);
  }
  await sleep(POLL_MS);
  return waitFor(what, timeoutMs, probe, deadline);
};

if (process.platform !== "win32") {
  fail("this is the Windows test; update-real.ts is the Linux one");
}

const LOCAL_APP_DATA = process.env.LOCALAPPDATA ?? fail("no LOCALAPPDATA");
const APP_DATA = process.env.APPDATA ?? fail("no APPDATA");
const installDir = join(LOCAL_APP_DATA, "Handoff");
const installedExe = join(installDir, `${EXE_NAME}.exe`);
const dataDir = join(APP_DATA, "ai.handoff.desktop");
const updaterLog = join(dataDir, "logs", "updater.log");
if (!process.env.CI && (existsSync(installDir) || existsSync(dataDir))) {
  fail(
    "this installs Handoff over this Windows user's own install and data: run it on a throwaway machine (CI=1)"
  );
}

mkdirSync(SHOTS, { recursive: true });

// ---- the desktop helper (SendInput, windows, tray) ----------------------------

const CSC = join(
  process.env.WINDIR ?? "C:\\Windows",
  "Microsoft.NET",
  "Framework64",
  "v4.0.30319",
  "csc.exe"
);
const WINDESK = join(OUT, "windesk.exe");
execFileSync(
  CSC,
  [
    "/nologo",
    `/out:${WINDESK}`,
    "/r:System.Windows.Forms.dll",
    "/r:System.Drawing.dll",
    join(import.meta.dirname, "lib", "windesk.cs"),
  ],
  { stdio: ["ignore", "inherit", "inherit"], windowsHide: true }
);

const desk = (args: string[]): string =>
  execFileSync(WINDESK, args, {
    encoding: "utf8",
    timeout: 120_000,
    windowsHide: true,
  }).trim();

/** A desk command whose exit code says something (tray: 3 none, 4 hidden). */
const deskStatus = (args: string[]): { code: number; out: string } => {
  try {
    return { code: 0, out: desk(args) };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string };
    return {
      code: failed.status ?? 1,
      out: String(failed.stdout ?? "").trim(),
    };
  }
};

interface DeskWindow {
  bottom: number;
  cls: string;
  hwnd: number;
  left: number;
  name: string;
  pid: number;
  right: number;
  title: string;
  top: number;
}

const parseWindow = (line: string): DeskWindow | undefined => {
  const fields = line.split("\t");
  if (fields.length < DESK_LINE_FIELDS) {
    return undefined;
  }
  const [hwnd, pid, name, cls, rect, ...title] = fields;
  const [left, top, right, bottom] = (rect ?? "").split(",").map(Number);
  return {
    hwnd: Number(hwnd),
    pid: Number(pid),
    name: name ?? "",
    cls: cls ?? "",
    left: left ?? 0,
    top: top ?? 0,
    right: right ?? 0,
    bottom: bottom ?? 0,
    title: title.join("\t"),
  };
};

const foreground = (): DeskWindow | undefined =>
  parseWindow(desk(["foreground"]));
const visibleWindows = (): DeskWindow[] =>
  desk(["windows"])
    .split("\n")
    .map((line) => parseWindow(line.trim()))
    .filter((window): window is DeskWindow => window !== undefined);
const idleMs = () => Number(desk(["idle"]));
const [screenWidth, screenHeight] = desk(["screen"]).split("\t").map(Number);
const describe = (window: DeskWindow | undefined) =>
  window
    ? `${window.name} "${window.title}" (${window.hwnd}, ${window.right - window.left}x${window.bottom - window.top})`
    : "nothing";

let shotCount = 0;
const shot = (name: string) => {
  shotCount += 1;
  const path = join(SHOTS, `${String(shotCount).padStart(2, "0")}-${name}.png`);
  try {
    desk(["shot", path]);
  } catch (error) {
    note(`screenshot ${name} failed: ${String(error)}`);
  }
};

const children: ChildProcess[] = [];
/** A desk command that keeps running (a window, the input, the monitor). */
const deskBackground = (args: string[]): ChildProcess => {
  const child = spawn(WINDESK, args, {
    stdio: ["ignore", "pipe", "inherit"],
    windowsHide: true,
  });
  children.push(child);
  return child;
};
const firstLine = (child: ChildProcess, what: string) =>
  new Promise<string>((done, failed) => {
    let text = "";
    const timer = setTimeout(
      () => failed(new Error(`${what} didn't start`)),
      30_000
    );
    child.stdout?.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
      const end = text.indexOf("\n");
      if (end >= 0) {
        clearTimeout(timer);
        done(text.slice(0, end).trim());
      }
    });
  });
const killTree = (pid: number | undefined) => {
  if (!pid) {
    return;
  }
  try {
    execFileSync("taskkill", ["/F", "/T", "/PID", String(pid)], {
      stdio: "ignore",
      windowsHide: true,
    });
  } catch {
    // gone already
  }
};

/** Opens a window of its own in front: the fullscreen game, or "Working". */
const openWindow = async (args: string[]) => {
  const child = deskBackground(args);
  const line = await firstLine(child, args.join(" "));
  const window = parseWindow(line) ?? fail(`no window from ${args.join(" ")}`);
  return { child, window };
};

const powershell = (script: string, extraEnv: Record<string, string> = {}) =>
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      script,
    ],
    {
      encoding: "utf8",
      env: { ...process.env, ...extraEnv },
      windowsHide: true,
    }
  ).trim();

// ---- the two builds --------------------------------------------------------

const tauri = (args: string[], extraEnv: Record<string, string> = {}) =>
  execFileSync(process.execPath, ["x", "tauri", ...args], {
    cwd: DESKTOP,
    encoding: "utf8",
    env: { ...process.env, CI: "true", ...extraEnv },
    stdio: ["ignore", "inherit", "inherit"],
  });

const keyDir = process.env.E2E_UPDATE_KEY_DIR ?? join(OUT, "keys");
const keyPath = join(keyDir, "update.key");
if (!existsSync(keyPath)) {
  step("a throwaway updater key pair for this run (never committed)");
  mkdirSync(keyDir, { recursive: true });
  // --ci: no prompt, an empty password.
  tauri(["signer", "generate", "--ci", "-f", "-w", keyPath]);
}
const pubkey = readFileSync(`${keyPath}.pub`, "utf8").trim();

const BUNDLE_DIR = join(
  DESKTOP,
  "src-tauri",
  "target",
  "release",
  "bundle",
  "nsis"
);

/** Builds the NSIS installer of `version` (signed with the run's key). */
const buildInstaller = (version: string): string => {
  step(`building the real installer of ${version} (e2e-updates test build)`);
  const started = Date.now();
  const dir = join(OUT, "builds", version);
  mkdirSync(dir, { recursive: true });
  // A file, not an argument: nothing to escape on Windows' command line.
  const config = join(dir, "tauri.e2e.json");
  writeFileSync(
    config,
    JSON.stringify({
      version,
      // Plain http to the local server below: test builds only, the
      // release keeps refusing anything but https.
      plugins: { updater: { dangerousInsecureTransportProtocol: true } },
    })
  );
  tauri(
    [
      "build",
      "--bundles",
      "nsis",
      "--features",
      "e2e-updates",
      "--config",
      config,
    ],
    {
      TAURI_SIGNING_PRIVATE_KEY: readFileSync(keyPath, "utf8"),
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
    }
  );
  const name = readdirSync(BUNDLE_DIR).find(
    (file) => file.includes(`_${version}_`) && file.endsWith("-setup.exe")
  );
  if (!name) {
    return fail(`no installer for ${version} in ${BUNDLE_DIR}`);
  }
  const target = join(dir, `Handoff_${version}_x64-setup.exe`);
  copyFileSync(join(BUNDLE_DIR, name), target);
  copyFileSync(join(BUNDLE_DIR, `${name}.sig`), `${target}.sig`);
  note(`built in ${Math.round((Date.now() - started) / 1000)} s: ${target}`);
  return target;
};

const setupX = process.env.E2E_SETUP_X ?? buildInstaller(VERSION_X);
const setupY = process.env.E2E_SETUP_Y ?? buildInstaller(VERSION_Y);

// ---- the release server ----------------------------------------------------

const hits: string[] = [];
/** Until the test "releases" X+1, the server announces X (no update). */
let released = false;
const signature = readFileSync(`${setupY}.sig`, "utf8").trim();
const sizeY = statSync(setupY).size;
const INSTALLER_PATH = "/Handoff-Windows-x64-setup.exe";
const server = createServer((request, response) => {
  const path = request.url ?? "/";
  hits.push(`${new Date().toISOString()} ${path}`);
  if (path === "/latest.json") {
    const { port } = server.address() as AddressInfo;
    const artifact = {
      signature,
      url: `http://127.0.0.1:${port}${INSTALLER_PATH}`,
    };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        version: released ? VERSION_Y : VERSION_X,
        notes: `- ${NOTE}\n- Tested on a real Windows desktop`,
        pub_date: new Date().toISOString(),
        // As the release writes it: a setup.exe install updates from the
        // setup.exe.
        platforms: {
          "windows-x86_64": artifact,
          "windows-x86_64-nsis": artifact,
        },
      })
    );
    return;
  }
  if (path === INSTALLER_PATH) {
    response.writeHead(200, {
      "content-length": sizeY,
      "content-type": "application/octet-stream",
    });
    // Throttled: about 12 MB/s, like a decent connection.
    const stream = createReadStream(setupY, { highWaterMark: 256 * 1024 });
    const started = Date.now();
    let sent = 0;
    stream.on("data", (chunk) => {
      sent += chunk.length;
      response.write(chunk);
      const due =
        (sent / SERVE_BYTES_PER_SECOND) * 1000 - (Date.now() - started);
      if (due > 0) {
        stream.pause();
        setTimeout(() => stream.resume(), due);
      }
    });
    stream.on("end", () => response.end());
    return;
  }
  response.writeHead(404);
  response.end();
});
await new Promise<void>((done) => {
  server.listen(0, "127.0.0.1", done);
});
const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/latest.json`;

// ---- the app ---------------------------------------------------------------

const readLog = () =>
  existsSync(updaterLog) ? readFileSync(updaterLog, "utf8") : "";

/**
 * The test settings, for the app this test starts and for the one the
 * installer starts: the installer starts Handoff through Explorer (as the
 * signed-in user), so they are also the user's environment variables, which
 * Explorer reads again when it restarts.
 */
const appVars = (awayMs: number): Record<string, string> => ({
  HANDOFF_UPDATE_ENDPOINT: endpoint,
  HANDOFF_UPDATE_PUBKEY: pubkey,
  HANDOFF_UPDATE_AWAY_MS: String(awayMs),
  // Straight to the main window: the onboarding is not what's tested.
  HANDOFF_ONBOARDING: "never",
});

const setUserVars = (vars: Record<string, string | null>) => {
  const names = Object.keys(vars);
  const values = Object.fromEntries(
    names.map((name) => [`E2E_VALUE_${name}`, vars[name] ?? ""])
  );
  powershell(
    "foreach ($name in $env:E2E_NAMES.Split(',')) { $value = [Environment]::GetEnvironmentVariable('E2E_VALUE_' + $name); if ($value -eq '') { $value = $null }; [Environment]::SetEnvironmentVariable($name, $value, 'User') }",
    { E2E_NAMES: names.join(","), ...values }
  );
};

/** Explorer again: it reads the user's variables and tray settings anew. */
const restartExplorer = async () => {
  powershell(
    "Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 3; if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }"
  );
  await waitFor("Explorer and its taskbar", 60_000, () =>
    deskStatus(["exists", "Shell_TrayWnd"]).code === 0 ? true : undefined
  );
  await sleep(5000);
};

/**
 * The tray shows Handoff's icon itself, not in the closed overflow (a
 * person drags it there once): Windows 11 keeps that per app under
 * NotifyIconSettings, Windows 10 and Server 2022 under EnableAutoTray.
 */
const promoteTrayIcon = () =>
  powershell(
    "Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer' -Name EnableAutoTray -Value 0 -Type DWord; $found = 0; if (Test-Path 'HKCU:\\Control Panel\\NotifyIconSettings') { Get-ChildItem 'HKCU:\\Control Panel\\NotifyIconSettings' | ForEach-Object { $path = (Get-ItemProperty $_.PSPath).ExecutablePath; if ($path -like '*handoff-desktop.exe') { Set-ItemProperty $_.PSPath -Name IsPromoted -Value 1 -Type DWord; $found++ } } }; \"promoted $found\""
  );

let launches = 0;
const launch = (awayMs: number) => {
  // (A second launch while one runs only hands over to the running one.)
  launches += 1;
  const log = openSync(join(OUT, `app-${launches}.log`), "a");
  const child = spawn(installedExe, [], {
    detached: true,
    env: { ...process.env, ...appVars(awayMs) },
    stdio: ["ignore", log, log],
  });
  child.unref();
};

interface AppProcess {
  path: string;
  pid: number;
  started: string;
}

/** The installed Handoff's processes (the shell, not the host). */
const appProcesses = (): AppProcess[] =>
  desk(["procs", EXE_NAME])
    .split("\n")
    .map((line) => line.trim().split("\t"))
    .filter((fields) => fields.length === 3)
    .map(([pid, started, path]) => ({
      pid: Number(pid),
      started: started ?? "",
      path: path ?? "",
    }))
    .filter(
      (process) => process.path.toLowerCase() === installedExe.toLowerCase()
    );
const appPids = () => appProcesses().map((process) => process.pid);

/** The version the installer registered, written once it has copied the
 * files. Waiting on this instead of reading the exe's version: reading it
 * maps the file, and the installer skips a file it can't write (silently,
 * in a quiet install), so polling the exe could make the install fail. */
const UNINSTALL_KEY =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Handoff";
const DISPLAY_VERSION = /DisplayVersion\s+REG_SZ\s+(?<version>\S+)/u;
const registeredVersion = (): string | undefined => {
  try {
    const out = execFileSync(
      "reg",
      ["query", UNINSTALL_KEY, "/v", "DisplayVersion"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    );
    return DISPLAY_VERSION.exec(out)?.groups?.version;
  } catch {
    return undefined;
  }
};

/** The version of the installed exe. Only while no install can be running. */
const installedVersion = (): string | undefined => {
  if (!existsSync(installedExe)) {
    return undefined;
  }
  try {
    return desk(["version", installedExe]);
  } catch {
    // Being replaced right now.
    return undefined;
  }
};

/** Handoff's main window, on screen (the splash is 300 px wide). */
const mainWindow = (pids: number[]): DeskWindow | undefined =>
  visibleWindows().find(
    (window) =>
      pids.includes(window.pid) &&
      window.title === "Handoff" &&
      window.right - window.left >= MAIN_MIN_WIDTH
  );

const waitForMain = async () =>
  await waitFor("Handoff's main window on screen", START_TIMEOUT_MS, () =>
    mainWindow(appPids())
  );

/**
 * True once the web app answers. Never a bind probe while the host starts:
 * holding the port for a moment then makes its own bind fail ("Is port
 * 14000 in use?").
 */
const webAnswers = async () => {
  try {
    await fetch(WEB_URL, { redirect: "manual" });
    return true;
  } catch {
    return false;
  }
};

/** Only while no host is starting (see webAnswers). */
const portFree = async (port: number) =>
  await new Promise<boolean>((done) => {
    const probe = createServer();
    probe.once("error", () => done(false));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => done(true));
    });
  });

const stopApp = async () => {
  for (const pid of appPids()) {
    // The host and the Convex backend are its children.
    killTree(pid);
  }
  await waitFor("the app to stop", 30_000, () =>
    appPids().length === 0 ? true : undefined
  );
  await waitFor("the host's ports to be free", 60_000, async () =>
    (await portFree(14_000)) && (await portFree(13_210)) ? true : undefined
  );
};

/** Installs `setup` for this user, quietly, as `setup.exe /S` does. */
const install = (setup: string) => {
  execFileSync(setup, ["/S"], { stdio: "ignore", windowsHide: true });
};

const resetToX = async () => {
  await stopApp();
  install(setupX);
  if (installedVersion() !== VERSION_X) {
    fail(`reinstalling ${VERSION_X} left ${installedVersion()}`);
  }
  rmSync(join(dataDir, "updates"), { recursive: true, force: true });
  rmSync(updaterLog, { force: true });
};

const updateReady = () =>
  readLog().includes(`downloaded ${VERSION_Y}, ready to install`)
    ? true
    : undefined;

// ---- the page: where things are in the main window ------------------------

/** The window's client area on the screen: left, top, width, height. */
const clientArea = (hwnd: number) => {
  const [left, top, width, height] = desk(["client", String(hwnd)])
    .split("\t")
    .map(Number);
  return {
    left: left ?? 0,
    top: top ?? 0,
    width: width ?? 0,
    height: height ?? 0,
  };
};

/** The color on the screen at (x, y): [r, g, b]. */
const pixel = (x: number, y: number): number[] =>
  desk(["pixel", String(x), String(y)])
    .split(",")
    .map(Number);
const sameColor = (color: number[], expected: readonly number[]) =>
  expected.every(
    (value, index) => Math.abs((color[index] ?? -1) - value) <= COLOR_SLACK
  );

/**
 * The main window shows Team: its sidebar row is the highlighted one (the
 * active row is darker than the others), not Home's.
 */
const onTeam = (hwnd: number) => {
  const area = clientArea(hwnd);
  const team = pixel(area.left + ROW_PROBE_X, area.top + TEAM_ITEM.y);
  const home = pixel(area.left + ROW_PROBE_X, area.top + HOME_ITEM_Y);
  note(`sidebar rows: Team ${team.join(",")}, Home ${home.join(",")}`);
  return sameColor(team, ACTIVE_ROW) && !sameColor(home, ACTIVE_ROW);
};

/** The main window's sidebar is drawn: Home or Team is highlighted. */
const sidebarDrawn = (hwnd: number) => {
  const area = clientArea(hwnd);
  return [HOME_ITEM_Y, TEAM_ITEM.y].some((y) =>
    sameColor(pixel(area.left + ROW_PROBE_X, area.top + y), ACTIVE_ROW)
  );
};

/**
 * Clicks at (x, y) of the window's client area with the real mouse (the
 * page's layout is in CSS pixels, at 100% scale on the runner). A window
 * larger than the screen is maximized first.
 */
const clickInWindow = async (hwnd: number, point: { x: number; y: number }) => {
  const area = clientArea(hwnd);
  const fits =
    area.left >= 0 &&
    area.top >= 0 &&
    area.left + area.width <= (screenWidth ?? 0) &&
    area.top + area.height <= (screenHeight ?? 0);
  if (!fits) {
    desk(["maximize", String(hwnd)]);
    await sleep(2000);
  }
  const now = clientArea(hwnd);
  const x = now.left + point.x;
  const y = now.top + (point.y < 0 ? now.height + point.y : point.y);
  desk(["click", String(x), String(y)]);
};

/**
 * Marks the first-run onboarding done as this computer's account (the
 * host's own sign-in, apps/desktop/host/src/onboarding.ts): the update is
 * what's tested, from the app's main screens.
 */
const completeOnboarding = async () => {
  const secrets = JSON.parse(
    readFileSync(join(dataDir, "secrets.json"), "utf8")
  ) as { DESKTOP_ACCOUNT_PASSWORD: string };
  const signIn = await fetch(`${CONVEX_SITE_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB_URL },
    body: JSON.stringify({
      email: LOCAL_ACCOUNT_EMAIL,
      password: secrets.DESKTOP_ACCOUNT_PASSWORD,
    }),
  });
  const cookies = signIn.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
  const tokenReply = await fetch(`${CONVEX_SITE_URL}/api/auth/convex/token`, {
    headers: { Cookie: cookies, Origin: WEB_URL },
  });
  const { token } = (await tokenReply.json()) as { token: string };
  const done = await fetch(`${CONVEX_URL}/api/mutation`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      path: "onboarding:complete",
      args: { name: "Update Tester" },
      format: "json",
    }),
  });
  const body = (await done.json()) as { status: string };
  if (body.status !== "success") {
    fail(`onboarding:complete failed: ${JSON.stringify(body)}`);
  }
};

/** The download thread's priority while it runs (Windows background mode). */
const sampleDownloadThread = (): string | undefined => {
  for (const pid of appPids()) {
    const line = deskStatus(["threads", String(pid), "handoff-update"]).out;
    if (line) {
      return line.split("\n")[0];
    }
  }
  return undefined;
};

/** The tray icon (a real right click on it), then Quit Handoff. */
const trayRect = (pid: number) =>
  waitFor("Handoff's tray icon", 60_000, () => {
    const found = deskStatus(["tray", String(pid)]);
    return found.code === 0 ? found.out : undefined;
  });

const quitFromTray = async (pid: number) => {
  if (deskStatus(["tray", String(pid)]).code === 4) {
    // In the closed overflow: Explorer may only now have written the
    // icon's settings. Shown again, the app puts its icon back.
    note(`the icon is in the overflow; ${promoteTrayIcon()}`);
    await restartExplorer();
  }
  const tray = await trayRect(pid).catch(() => {
    shot("e-tray-icon-not-found");
    return fail(
      `the tray icon can't be found: ${deskStatus(["tray", String(pid)]).out}`
    );
  });
  const [, , left, top, right, bottom] = tray.split("\t").map(Number);
  const x = Math.round(((left ?? 0) + (right ?? 0)) / 2);
  const y = Math.round(((top ?? 0) + (bottom ?? 0)) / 2);
  note(`tray icon at ${x},${y}`);
  desk(["click", String(x), String(y), "right"]);
  await sleep(1500);
  shot("e-tray-menu");
  // The last item is Quit Handoff.
  desk(["keys", "Up", "Return"]);
};

const summary: string[] = [];
const passed = (text: string) => {
  summary.push(`✓ ${text}`);
  note(`✓ ${text}`);
};

const cleanup = () => {
  server.close();
  if (existsSync(join(dataDir, "logs"))) {
    cpSync(join(dataDir, "logs"), join(OUT, "app-logs"), { recursive: true });
  }
  for (const pid of appPids()) {
    killTree(pid);
  }
  for (const child of children) {
    killTree(child.pid);
  }
  try {
    setUserVars(
      Object.fromEntries(Object.keys(appVars(0)).map((name) => [name, null]))
    );
  } catch {
    // best effort
  }
};

try {
  step(`the screen: ${screenWidth}x${screenHeight}`);
  // The app's ports are fixed: another Handoff on this machine must be gone.
  await waitFor("ports 14000 and 13210 to be free", 600_000, async () =>
    (await portFree(14_000)) && (await portFree(13_210)) ? true : undefined
  );

  step(`installing ${VERSION_X} for this user, quietly (setup.exe /S)`);
  install(setupX);
  if (installedVersion() !== VERSION_X) {
    fail(`the installed app is ${installedVersion()}, not ${VERSION_X}`);
  }
  passed(`${VERSION_X} installed per user in ${installDir}`);
  setUserVars(appVars(AWAY_MS));

  step(`first run of ${VERSION_X}`);
  launch(AWAY_MS);
  await waitForMain();
  await completeOnboarding();
  shot("x-first-run");
  await stopApp();
  note(promoteTrayIcon());
  await restartExplorer();

  step(`${VERSION_Y} is released; launching ${VERSION_X} again`);
  released = true;
  rmSync(updaterLog, { force: true });
  launch(AWAY_MS);
  // Someone at the computer until the checks begin (real input): with the
  // test's 20 s away, a slow start would otherwise install before them.
  const present = deskBackground(["jiggle", "1800", String(INPUT_EVERY_MS)]);
  // From the start: the download may be over before the window is ready.
  const threadSamples: string[] = [];
  const sampler = setInterval(() => {
    const sample = sampleDownloadThread();
    if (sample) {
      threadSamples.push(sample);
    }
  }, POLL_MS);
  const main = await waitForMain();
  passed(`${VERSION_X} started: ${describe(main)}`);
  await waitFor("the web app (its sidebar)", START_TIMEOUT_MS, () =>
    sidebarDrawn(main.hwnd) ? true : undefined
  );
  desk(["activate", String(main.hwnd)]);
  // The screen to come back to after the update: Team (a real click on
  // the sidebar).
  await clickInWindow(main.hwnd, TEAM_ITEM);
  await waitFor("the Team screen", 30_000, () =>
    onTeam(main.hwnd) ? true : undefined
  );
  shot("x-running-on-team");

  // ---- a. found and downloaded in the background, at low priority ---------
  step(
    "a. the background check finds and downloads the update, at low priority"
  );
  await waitFor("the download to finish", UPDATE_TIMEOUT_MS, updateReady);
  clearInterval(sampler);
  const priority =
    threadSamples[0] ?? fail("the download thread was never seen running");
  // tid, name, GetThreadPriority, base priority, .NET's priority level.
  const [, threadName, threadPriority, basePriority] = priority.split("\t");
  note(`download thread (${threadSamples.length} samples): ${priority}`);
  // A normal thread of a normal process: relative 0, base 8.
  if (!(Number(threadPriority) < 0 && Number(basePriority) < 8)) {
    fail(`the download doesn't run below normal priority: ${priority}`);
  }
  if (!existsSync(join(dataDir, "updates", "pending.bin"))) {
    fail("the downloaded update was not kept on disk");
  }
  if (installedVersion() !== VERSION_X) {
    fail("the app changed before anything allowed an install");
  }
  passed(
    `a. found ${VERSION_Y} on its own and downloaded it (${threadName}: priority ${threadPriority}, base ${basePriority}); kept on disk, nothing installed`
  );
  await sleep(1500);
  shot("x-update-ready");

  // ---- b. never over a fullscreen window, never while someone types --------
  step("b1. a fullscreen window in front, nobody touching the computer");
  const [pidBefore] = appPids();
  killTree(present.pid);
  const game = await openWindow(["fullscreen", "Fullscreen game"]);
  const inFront = await waitFor(
    "the fullscreen window on screen and in front",
    20_000,
    () =>
      foreground()?.hwnd === game.window.hwnd &&
      visibleWindows().some((window) => window.hwnd === game.window.hwnd)
        ? foreground()
        : undefined
  );
  const coversScreen =
    inFront.left <= 0 &&
    inFront.top <= 0 &&
    inFront.right >= (screenWidth ?? 0) &&
    inFront.bottom >= (screenHeight ?? 0);
  if (!coversScreen) {
    fail(
      `the fullscreen window doesn't cover the screen: ${describe(inFront)}`
    );
  }
  note(`in front: ${describe(inFront)}`);
  await sleep(HOLD_MS);
  const idleB1 = idleMs();
  note(`idle ${idleB1} ms (time away ${AWAY_MS} ms), fullscreen in front`);
  if (idleB1 < AWAY_MS) {
    fail(
      "the computer was not idle long enough for the check to mean anything"
    );
  }
  if (foreground()?.hwnd !== game.window.hwnd) {
    fail(`the fullscreen window lost the front to ${describe(foreground())}`);
  }
  if (installedVersion() !== VERSION_X || appPids()[0] !== pidBefore) {
    fail("it installed over a fullscreen window");
  }
  shot("b-fullscreen-not-installed");
  passed(
    `b. fullscreen in front, idle ${Math.round(idleB1 / 1000)} s: not installed`
  );
  killTree(game.child.pid);

  step("b2. a normal window in front, someone moving the mouse");
  const working = await openWindow([
    "window",
    "Working",
    "160",
    "120",
    "900",
    "560",
  ]);
  await waitFor("the working window on screen and in front", 20_000, () =>
    foreground()?.hwnd === working.window.hwnd &&
    visibleWindows().some((window) => window.hwnd === working.window.hwnd)
      ? true
      : undefined
  );
  const jiggle = deskBackground([
    "jiggle",
    String(Math.round(HOLD_MS / 1000)),
    String(INPUT_EVERY_MS),
  ]);
  await sleep(HOLD_MS);
  const idleB2 = idleMs();
  killTree(jiggle.pid);
  if (idleB2 > INPUT_EVERY_MS * 2) {
    fail(`the input didn't reach Windows (idle ${idleB2} ms)`);
  }
  if (installedVersion() !== VERSION_X || appPids()[0] !== pidBefore) {
    fail("it installed while someone used the computer");
  }
  shot("b-in-use-not-installed");
  passed(
    `b. input every ${INPUT_EVERY_MS / 1000} s for ${HOLD_MS / 1000} s: not installed`
  );

  // ---- c. away, nothing fullscreen: installs quietly, back in the tray ----
  step("c. nobody touches the computer, nothing fullscreen: it installs");
  const front = foreground();
  if (front?.hwnd !== working.window.hwnd) {
    fail(`"Working" is not in front: ${describe(front)}`);
  }
  const monitorLog = join(OUT, "c-windows.log");
  const monitor = deskBackground(["monitor", monitorLog, "1200"]);
  await waitFor("the window monitor", 30_000, () =>
    existsSync(monitorLog) &&
    readFileSync(monitorLog, "utf8").includes("started")
      ? true
      : undefined
  );
  const installTimeout =
    AWAY_MS + 2 * AWAY_POLL_MS + 2 * BACKGROUND_TIMER_MS + UPDATE_TIMEOUT_MS;
  await waitFor("the install", installTimeout, () =>
    registeredVersion() === VERSION_Y ? true : undefined
  );
  note(`the installer registered ${VERSION_Y}`);
  const relaunched = await waitFor(
    `${VERSION_Y} running`,
    START_TIMEOUT_MS,
    () => appProcesses().find((process) => process.pid !== pidBefore)
  );
  // The host is up again (the web app answers) before looking at windows.
  await waitFor("the relaunched host", START_TIMEOUT_MS, async () =>
    (await webAnswers()) ? true : undefined
  );
  await sleep(10_000);
  shot("c-relaunched-in-tray");
  note(`in front: ${describe(foreground())}`);
  // windesk writes Windows line ends.
  const watched = readFileSync(monitorLog, "utf8").split(LINE_END);
  const afterStart = watched.slice(
    watched.findIndex((line) => line.endsWith("\tstarted")) + 1
  );
  const gone = afterStart.filter((line) => line.split("\t")[1] === "gone");
  note(`windows gone during the install: ${gone.length}`);
  const appeared = afterStart.filter((line) => line.split("\t")[1] === "new");
  const focusChanges = afterStart.filter(
    (line) => line.split("\t")[1] === "front"
  );
  if (appeared.length > 0) {
    fail(`windows appeared during the install:\n${appeared.join("\n")}`);
  }
  if (focusChanges.length > 0) {
    fail(`the window in front changed:\n${focusChanges.join("\n")}`);
  }
  if (foreground()?.hwnd !== working.window.hwnd) {
    fail(`the relaunch took the front: ${describe(foreground())}`);
  }
  const shown = visibleWindows().filter((window) =>
    appPids().includes(window.pid)
  );
  if (shown.length > 0) {
    fail(
      `the relaunched app showed a window: ${shown.map(describe).join(", ")}`
    );
  }
  const trayIcon = deskStatus(["tray", String(relaunched.pid)]);
  if (trayIcon.code !== 0 && trayIcon.code !== 4) {
    fail(`the relaunched app has no tray icon: ${trayIcon.out}`);
  }
  const installs = readLog()
    .split("\n")
    .filter((line) => line.endsWith(`installing ${VERSION_Y} and restarting`));
  if (installs.length !== 1) {
    fail(
      `the unattended install ran ${installs.length} times (once expected):\n${readLog()}`
    );
  }
  if (installedVersion() !== VERSION_Y) {
    fail(`the installed exe is ${installedVersion()}, not ${VERSION_Y}`);
  }
  killTree(monitor.pid);
  passed(
    `c. installed while away: no installer or Handoff window appeared and "Working" kept the front (watched every 100 ms); ${VERSION_Y} runs (pid ${relaunched.pid}) in the tray with no window`
  );

  step("c. opening Handoff shows the screen it was on");
  // A second launch focuses the running app (like the tray icon).
  launch(AWAY_MS);
  const reopened = await waitForMain();
  await waitFor("the web app (its sidebar)", START_TIMEOUT_MS, () =>
    sidebarDrawn(reopened.hwnd) ? true : undefined
  );
  await sleep(3000);
  shot("c-opened-same-screen");
  if (!onTeam(reopened.hwnd)) {
    fail("the reopened window is not on Team, the screen it was on");
  }
  if (reopened.pid !== relaunched.pid) {
    fail("opening Handoff started another copy");
  }
  passed(
    `c. opened: ${VERSION_Y}'s window is back on Team, the screen it was on`
  );
  killTree(working.child.pid);

  // ---- d. Restart to update ----------------------------------------------
  step(`d. Restart to update: back to ${VERSION_X}, wait for the update`);
  await resetToX();
  setUserVars(appVars(ONE_HOUR_MS));
  launch(ONE_HOUR_MS);
  const mainD = await waitForMain();
  await waitFor("the update to be ready", UPDATE_TIMEOUT_MS, updateReady);
  desk(["activate", String(mainD.hwnd)]);
  await sleep(12_000);
  shot("d-update-card");
  await clickInWindow(mainD.hwnd, RESTART_BUTTON);
  await waitFor("the install", UPDATE_TIMEOUT_MS, () =>
    registeredVersion() === VERSION_Y ? true : undefined
  );
  const mainY = await waitFor(
    `${VERSION_Y} on screen`,
    START_TIMEOUT_MS,
    () => {
      const window = mainWindow(appPids());
      return window && window.pid !== mainD.pid ? window : undefined;
    }
  );
  // Long enough for the page to draw.
  await sleep(10_000);
  shot("d-restarted-as-new-version");
  if (foreground()?.hwnd !== mainY.hwnd) {
    fail(
      `after Restart to update, the new version isn't in front: ${describe(foreground())}`
    );
  }
  if (installedVersion() !== VERSION_Y) {
    fail(`the installed exe is ${installedVersion()}, not ${VERSION_Y}`);
  }
  passed(`d. Restart to update installed ${VERSION_Y} and started it in front`);

  // ---- e. quitting installs it ------------------------------------------
  step("e. quitting installs the downloaded update");
  await resetToX();
  launch(ONE_HOUR_MS);
  await waitForMain();
  await waitFor("the update to be ready", UPDATE_TIMEOUT_MS, updateReady);
  const [pidE] = appPids();
  await quitFromTray(pidE ?? fail("Handoff isn't running"));
  await waitFor("the app to quit", 60_000, () =>
    appPids().length === 0 ? true : undefined
  );
  await waitFor("the install on quit", UPDATE_TIMEOUT_MS, () =>
    registeredVersion() === VERSION_Y ? true : undefined
  );
  await sleep(10_000);
  if (appPids().length > 0) {
    fail("quitting started the app again");
  }
  if (installedVersion() !== VERSION_Y) {
    fail(`the installed exe is ${installedVersion()}, not ${VERSION_Y}`);
  }
  shot("e-quit-installed");
  rmSync(updaterLog, { force: true });
  launch(ONE_HOUR_MS);
  await waitFor(`${VERSION_Y} on the next launch`, START_TIMEOUT_MS, () =>
    readLog().includes(`checked: ${VERSION_Y} is the latest version`)
      ? true
      : undefined
  );
  await waitForMain();
  shot("e-next-launch-new-version");
  passed(
    `e. Quit Handoff installed ${VERSION_Y} (not started again); the next launch runs it`
  );
  await stopApp();

  writeFileSync(join(OUT, "summary.txt"), `${summary.join("\n")}\n`);
  step("all real update checks passed");
} catch (error) {
  shot("failure");
  writeFileSync(
    join(OUT, "summary.txt"),
    `${summary.join("\n")}\nFAILED: ${String(error)}\n`
  );
  writeFileSync(join(OUT, "hits.txt"), hits.join("\n"));
  process.stdout.write(`updater.log:\n${readLog()}\n`);
  process.stdout.write(
    `visible windows:\n${visibleWindows().map(describe).join("\n")}\n`
  );
  cleanup();
  throw error;
}
cleanup();
process.exit(0);
