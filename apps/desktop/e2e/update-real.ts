/**
 * The real auto-update, end to end, on Linux: two real AppImages (the
 * release's Linux artifact), version X and X+1, the second signed with a
 * key made for this run, served with a `latest.json` from a local HTTP
 * server. Version X runs under a real X server (Xvfb, a window manager,
 * a tray) with nothing faked in the shell: the system idle time is
 * xprintidle's, the fullscreen window is a real fullscreen xterm, the input
 * is xdotool's, and installing really replaces the AppImage and relaunches.
 *
 * Checks, in order (screenshots of the desktop at each state in E2E_OUT):
 *
 * a. the background check finds X+1 and downloads it at the lowest CPU and
 *    disk priority (the download thread's nice 19 and idle I/O class, read
 *    from /proc and ionice while it runs), and keeps it on disk;
 * b. with a fullscreen window in front and nobody touching the computer, or
 *    with recent input in a normal window, it does NOT install, past the
 *    time away;
 * c. once nobody touches the computer for the time away
 *    (HANDOFF_UPDATE_AWAY_MS, test builds only) with nothing fullscreen, it
 *    installs quietly: the AppImage is now X+1, the app relaunches as X+1
 *    in the tray (its window not shown) while the other window keeps the
 *    focus, and its window, once opened, is on the screen it was on;
 * d. "Restart to update" (a real click on the sidebar card) installs and
 *    relaunches as X+1, in front;
 * e. quitting (the tray menu's Quit Handoff) installs it without
 *    relaunching; the next launch is X+1.
 *
 * Builds (unless E2E_APPIMAGE_X and E2E_APPIMAGE_Y name them): the resources
 * must be built (`bun run build:resources` in apps/desktop); this builds
 * `tauri build --bundles appimage --features e2e-updates` twice. The
 * private key lives in E2E_OUT only, never in the repository.
 *
 * Needs: Xvfb, openbox, stalonetray, xdotool, xprintidle, xprop/xwininfo
 * (x11-utils), xterm, import (ImageMagick), dbus-daemon, ionice and FUSE
 * for the AppImage. Run: bun apps/desktop/e2e/update-real.ts
 * Env: E2E_OUT, E2E_APPIMAGE_X / E2E_APPIMAGE_Y (+ .sig next to Y),
 * E2E_UPDATE_KEY_DIR (the key pair the builds were signed with).
 */
import { Database } from "bun:sqlite";
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const DESKTOP = resolve(import.meta.dirname, "..");
const TAURI_CLI = join(DESKTOP, "node_modules", ".bin", "tauri");
const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-update-real-"));
const SHOTS = join(OUT, "shots");
const VERSION_X = process.env.E2E_VERSION_X ?? "0.1.900";
const VERSION_Y = process.env.E2E_VERSION_Y ?? "0.1.901";
const NOTE = "Updates install by themselves, for real";
/** The test builds' time away (HANDOFF_UPDATE_AWAY_MS): 20 s, not 10 min. */
const AWAY_MS = 20_000;
/** The web app asks whether the person is away every 30 s (app-update.tsx). */
const AWAY_POLL_MS = 30_000;
/** Long enough that the web app asked at least twice past the time away. */
const HOLD_MS = AWAY_MS + 2 * AWAY_POLL_MS + 10_000;
/** The download is served at this rate, so its thread can be looked at. */
const SERVE_BYTES_PER_SECOND = 12 * 1024 * 1024;
const SCREEN = { width: 1920, height: 1080 };
/** The first start pushes the Convex functions: slow. */
const START_TIMEOUT_MS = 240_000;
const UPDATE_TIMEOUT_MS = 180_000;
const POLL_MS = 500;
/** The main window, not the 300x360 splash. */
const MAIN_MIN_WIDTH = 900;
const INPUT_EVERY_MS = 4000;
const WIDTH_LINE = /Width: (?<width>\d+)/u;
const PID_NAME = /^\d+$/u;
const POSITION_LINE = /Position: (?<x>\d+),(?<y>\d+)/u;
const TRAY_ICON_CENTER = 12;
const HEIGHT_LINE = /Height: (?<height>\d+)/u;
/** Measured on the 1280x820 main window at the app's zoom. */
const RESTART_BUTTON = { x: 150, fromBottom: 82 };
/** The pointer rests on the button this long before pressing. */
const HOVER_MS = 500;
/**
 * From the click to "installing …" in the updater log: the web app waits
 * up to 5 s for unsent changes first (RESTART_SEND_WAIT_MS, app-update.tsx).
 */
const RESTART_STARTS_MS = 15_000;
const RESTART_CLICKS = 3;
/** The sidebar's Team item, from the main window's top left. */
const TEAM_ITEM = { x: 70, y: 225 };
const HOME_ITEM_Y = 76;
/** Right of the row's label: only the row's background. */
const ROW_PROBE_X = 250;
const ACTIVE_ROW = "srgb(234,232,227)";
const LEFT_LINE = /Absolute upper-left X:\s+(?<x>\d+)/u;
const TOP_LINE = /Absolute upper-left Y:\s+(?<y>\d+)/u;

const step = (text: string) => {
  process.stdout.write(`▶ ${text}\n`);
};
const note = (text: string) => {
  process.stdout.write(`  ${text}\n`);
};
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

const sha256 = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

mkdirSync(SHOTS, { recursive: true });

// ---- the two builds --------------------------------------------------------

const tauri = (args: string[], extraEnv: Record<string, string> = {}) =>
  execFileSync(TAURI_CLI, args, {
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
  tauri(["signer", "generate", "--ci", "-p", "", "-f", "-w", keyPath]);
}
const pubkey = readFileSync(`${keyPath}.pub`, "utf8").trim();

const BUNDLE_DIR = join(
  DESKTOP,
  "src-tauri",
  "target",
  "release",
  "bundle",
  "appimage"
);

/** Builds the AppImage of `version` (signed with the run's key). */
const buildAppImage = (version: string): string => {
  step(`building the real AppImage of ${version} (e2e-updates test build)`);
  const started = Date.now();
  tauri(
    [
      "build",
      "--bundles",
      "appimage",
      "--features",
      "e2e-updates",
      "--config",
      // Plain http to the local server below: test builds only, the
      // release keeps refusing anything but https.
      JSON.stringify({
        version,
        plugins: { updater: { dangerousInsecureTransportProtocol: true } },
      }),
    ],
    {
      TAURI_SIGNING_PRIVATE_KEY: readFileSync(keyPath, "utf8"),
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
    }
  );
  const name = readdirSync(BUNDLE_DIR).find(
    (file) => file.includes(`_${version}_`) && file.endsWith(".AppImage")
  );
  if (!name) {
    return fail(`no AppImage for ${version} in ${BUNDLE_DIR}`);
  }
  const dir = join(OUT, "builds", version);
  mkdirSync(dir, { recursive: true });
  const target = join(dir, "Handoff.AppImage");
  copyFileSync(join(BUNDLE_DIR, name), target);
  copyFileSync(join(BUNDLE_DIR, `${name}.sig`), `${target}.sig`);
  note(`built in ${Math.round((Date.now() - started) / 1000)} s: ${target}`);
  return target;
};

const appImageX = process.env.E2E_APPIMAGE_X ?? buildAppImage(VERSION_X);
const appImageY = process.env.E2E_APPIMAGE_Y ?? buildAppImage(VERSION_Y);
const hashX = sha256(appImageX);
const hashY = sha256(appImageY);
if (hashX === hashY) {
  fail("X and X+1 are the same file");
}

// ---- the release server ----------------------------------------------------

const hits: string[] = [];
/** Until the test "releases" X+1, the server announces X (no update). */
let released = false;
const signature = readFileSync(`${appImageY}.sig`, "utf8").trim();
const sizeY = statSync(appImageY).size;
const server = createServer((request, response) => {
  const path = request.url ?? "/";
  hits.push(path);
  if (path === "/latest.json") {
    const { port } = server.address() as AddressInfo;
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        version: released ? VERSION_Y : VERSION_X,
        notes: `- ${NOTE}\n- Tested on a real X server`,
        pub_date: new Date().toISOString(),
        platforms: {
          "linux-x86_64": {
            signature,
            url: `http://127.0.0.1:${port}/Handoff-Linux-x64.AppImage`,
          },
        },
      })
    );
    return;
  }
  if (path === "/Handoff-Linux-x64.AppImage") {
    response.writeHead(200, {
      "content-length": sizeY,
      "content-type": "application/octet-stream",
    });
    // Throttled: about 12 MB/s, like a decent connection.
    const stream = createReadStream(appImageY, { highWaterMark: 256 * 1024 });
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

// ---- the X server, a window manager and a tray -----------------------------

const children: ChildProcess[] = [];
const background = (
  command: string,
  args: string[],
  childEnv: NodeJS.ProcessEnv,
  log?: string
): ChildProcess => {
  const child = spawn(command, args, {
    env: childEnv,
    stdio: ["ignore", log ? "pipe" : "ignore", log ? "pipe" : "ignore"],
    detached: true,
  });
  if (log) {
    const lines: string[] = [];
    const keep = (chunk: Buffer) => {
      lines.push(chunk.toString());
      writeFileSync(log, lines.join(""));
    };
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
  }
  children.push(child);
  return child;
};

const displayNumber = 90 + (process.pid % 9);
const DISPLAY = `:${displayNumber}`;
const home = join(OUT, "home");
for (const dir of [".config", ".local/share", ".cache", "Applications"]) {
  mkdirSync(join(home, dir), { recursive: true });
}
const baseEnv: NodeJS.ProcessEnv = {
  ...process.env,
  DISPLAY,
  HOME: home,
  XDG_CONFIG_HOME: join(home, ".config"),
  XDG_DATA_HOME: join(home, ".local", "share"),
  XDG_CACHE_HOME: join(home, ".cache"),
  // X11 only: the probes and xdotool talk to the Xvfb display.
  WAYLAND_DISPLAY: undefined,
};

background(
  "Xvfb",
  [
    DISPLAY,
    "-screen",
    "0",
    `${SCREEN.width}x${SCREEN.height}x24`,
    "-nolisten",
    "tcp",
  ],
  baseEnv
);
const xServerUp = (): true | undefined => {
  try {
    execFileSync("xprop", ["-root"], { env: baseEnv, stdio: "ignore" });
    return true;
  } catch {
    // not accepting connections yet
  }
};
await waitFor("the X server", 10_000, xServerUp);
const bus = execFileSync(
  "dbus-daemon",
  ["--session", "--fork", "--print-address=1", "--print-pid=1"],
  { env: baseEnv, encoding: "utf8" }
)
  .trim()
  .split("\n");
const busPid = Number(bus[1]);
const deskEnv: NodeJS.ProcessEnv = {
  ...baseEnv,
  DBUS_SESSION_BUS_ADDRESS: bus[0],
};
background("openbox", [], deskEnv, join(OUT, "openbox.log"));
background(
  "stalonetray",
  [
    "--geometry",
    "4x1-0+0",
    "--icon-size",
    "24",
    "--kludges",
    "force_icons_size",
  ],
  deskEnv,
  join(OUT, "stalonetray.log")
);
await sleep(1000);

const x11 = (command: string, args: string[]): string => {
  try {
    return execFileSync(command, args, {
      env: deskEnv,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
};

let shotCount = 0;
const shot = (name: string) => {
  shotCount += 1;
  const file = join(SHOTS, `${String(shotCount).padStart(2, "0")}-${name}.png`);
  x11("import", ["-window", "root", file]);
  note(`screenshot ${file}`);
};

const idleMs = () => Number(x11("xprintidle", [])) || 0;
const activeWindow = () =>
  Number.parseInt(x11("xdotool", ["getactivewindow"]), 10);
const isViewable = (id: number) =>
  x11("xwininfo", ["-id", String(id)]).includes("Map State: IsViewable");
const windowWidth = (id: number) => {
  const match = WIDTH_LINE.exec(x11("xwininfo", ["-id", String(id)]));
  return Number(match?.groups?.width ?? 0);
};
const windowPid = (id: number) =>
  Number(x11("xdotool", ["getwindowpid", String(id)])) || 0;

/** Handoff's windows on screen (a hidden GTK window has no X window). */
const visibleHandoff = (): number[] =>
  x11("xdotool", ["search", "--onlyvisible", "--name", "^Handoff$"])
    .split("\n")
    .filter(Boolean)
    .map(Number);

/** The color of the screen at (x, y), as "srgb(r,g,b)". */
const pixel = (x: number, y: number) => {
  const file = join(OUT, "pixel.png");
  x11("import", ["-window", "root", file]);
  return x11("convert", [file, "-format", `%[pixel:p{${x},${y}}]`, "info:"]);
};

/**
 * The main window shows Team: its sidebar row is the highlighted one (the
 * active row is darker than the others), not Home's.
 */
const onTeam = (id: number) => {
  const info = x11("xwininfo", ["-id", String(id)]);
  const left = Number(LEFT_LINE.exec(info)?.groups?.x ?? 0);
  const top = Number(TOP_LINE.exec(info)?.groups?.y ?? 0);
  const team = pixel(left + ROW_PROBE_X, top + TEAM_ITEM.y);
  const homeRow = pixel(left + ROW_PROBE_X, top + HOME_ITEM_Y);
  note(`sidebar rows: Team ${team}, Home ${homeRow}`);
  return team === ACTIVE_ROW && homeRow !== ACTIVE_ROW;
};

/** Handoff's main window (mapped or not): the widest window named Handoff. */
const mainWindow = (): number | undefined => {
  const ids = x11("xdotool", ["search", "--name", "^Handoff$"])
    .split("\n")
    .filter(Boolean)
    .map(Number);
  return ids.find((id) => windowWidth(id) >= MAIN_MIN_WIDTH);
};

// ---- the app ---------------------------------------------------------------

const installed = join(home, "Applications", "Handoff.AppImage");
const dataDir = join(home, ".local", "share", "ai.handoff.desktop");
const updaterLog = join(dataDir, "logs", "updater.log");
const readLog = () =>
  existsSync(updaterLog) ? readFileSync(updaterLog, "utf8") : "";

const appEnv = (awayMs: number): NodeJS.ProcessEnv => ({
  ...deskEnv,
  HANDOFF_UPDATE_ENDPOINT: endpoint,
  HANDOFF_UPDATE_PUBKEY: pubkey,
  HANDOFF_UPDATE_AWAY_MS: String(awayMs),
  // Straight to the main window: the onboarding is not what's tested.
  HANDOFF_ONBOARDING: "never",
});

let launches = 0;
const launch = (awayMs: number) => {
  // (A second launch while one runs only hands over to the running one.)
  launches += 1;
  background(installed, [], appEnv(awayMs), join(OUT, `app-${launches}.log`));
};

/** Pids of this run's Handoff shell (its HOME is the test's). */
const appPids = (): number[] =>
  readdirSync("/proc")
    .filter((name) => PID_NAME.test(name))
    .map(Number)
    .filter((pid) => {
      try {
        const comm = readFileSync(`/proc/${pid}/comm`, "utf8").trim();
        const environ = readFileSync(`/proc/${pid}/environ`, "utf8");
        return comm === "handoff-desktop" && environ.includes(`HOME=${home}\0`);
      } catch {
        return false;
      }
    });

/** The version the running shell says it is (its updater log line). */
const runningVersionLine = (version: string) =>
  readLog().includes(`checked: ${version} is the latest version`);

const waitForMain = async (visible: boolean) =>
  await waitFor(
    `Handoff's main window ${visible ? "on screen" : "(hidden)"}`,
    START_TIMEOUT_MS,
    () => {
      const id = mainWindow();
      return id !== undefined && isViewable(id) === visible ? id : undefined;
    }
  );

const stopApp = async () => {
  for (const pid of appPids()) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // gone already
    }
  }
  await waitFor("the app to stop", 30_000, () =>
    appPids().length === 0 ? true : undefined
  );
  // The host and the Convex backend go with it (stdin closed).
  await waitFor("the host's ports to be free", 60_000, async () =>
    (await portFree(14_000)) && (await portFree(13_210)) ? true : undefined
  );
};

/**
 * Puts X back the way an installer would: a new file renamed over the old
 * one. Copying onto it fails (ETXTBSY) while the last run's AppImage
 * runtime, which outlives the app's own process by a moment, still runs it.
 */
const resetToX = () => {
  const next = `${installed}.next`;
  copyFileSync(appImageX, next);
  chmodSync(next, 0o755);
  renameSync(next, installed);
  rmSync(updaterLog, { force: true });
};

/** The web app's localStorage in the shell's webview (WebKit's SQLite). */
const webStorage = (): Map<string, string> => {
  const found = new Map<string, string>();
  const stack = [join(home, ".local", "share")];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(path);
      } else if (
        entry.name.endsWith(".localstorage") &&
        entry.name.includes("127.0.0.1_14000")
      ) {
        const db = new Database(path, { readonly: true });
        for (const row of db
          .query("SELECT key, value FROM ItemTable")
          .all() as { key: string; value: Uint8Array }[]) {
          found.set(row.key, Buffer.from(row.value).toString("utf16le"));
        }
        db.close();
      }
    }
  }
  return found;
};

/** The download thread: its nice value and I/O class while it runs. */
const sampleDownloadThread = (): string | undefined => {
  for (const pid of appPids()) {
    for (const tid of readdirSync(`/proc/${pid}/task`)) {
      let comm = "";
      let stat = "";
      try {
        comm = readFileSync(`/proc/${pid}/task/${tid}/comm`, "utf8").trim();
        stat = readFileSync(`/proc/${pid}/task/${tid}/stat`, "utf8");
      } catch {
        continue;
      }
      if (!comm.startsWith("handoff-update")) {
        continue;
      }
      // Fields after "(comm) ": state is field 3, nice field 19.
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const nice = Number(fields[19 - 3]);
      const io = x11("ionice", ["-p", tid]);
      return `${comm} tid ${tid}: nice ${nice}, I/O ${io}`;
    }
  }
  return undefined;
};

const keepTouching = (until: number) => {
  let x = 400;
  const timer = setInterval(() => {
    x = x === 400 ? 420 : 400;
    x11("xdotool", ["mousemove", String(x), "300"]);
    if (Date.now() > until) {
      clearInterval(timer);
    }
  }, INPUT_EVERY_MS);
  return timer;
};

const cleanup = () => {
  server.close();
  for (const pid of appPids()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone
    }
  }
  for (const child of children) {
    try {
      if (child.pid) {
        process.kill(-child.pid, "SIGKILL");
      }
    } catch {
      // gone
    }
  }
  try {
    process.kill(busPid, "SIGTERM");
  } catch {
    // gone
  }
};

// ---- the person: onboarding done, the update card, the tray menu -----------

const CONVEX_URL = "http://127.0.0.1:13210";
const CONVEX_SITE_URL = "http://127.0.0.1:13211";
const WEB_URL = "http://127.0.0.1:14000";
const LOCAL_ACCOUNT_EMAIL = "you@handoff.local";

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

/**
 * Where "Restart to update" is on the sidebar's update card, in the main
 * window: the card sits at the bottom of the 276px sidebar (at the app's
 * zoom), above the user row.
 */
const restartButton = (id: number) => {
  const match = HEIGHT_LINE.exec(x11("xwininfo", ["-id", String(id)]));
  const height = Number(match?.groups?.height ?? 0);
  return { x: RESTART_BUTTON.x, y: height - RESTART_BUTTON.fromBottom };
};

const POINTER_WINDOW_LINE = /WINDOW=(?<id>\d+)/u;

/** A window's name, pid and geometry, for the log. */
const describeWindow = (id: number) => {
  const info = x11("xwininfo", ["-id", String(id)]);
  const left = LEFT_LINE.exec(info)?.groups?.x ?? "?";
  const top = TOP_LINE.exec(info)?.groups?.y ?? "?";
  const width = WIDTH_LINE.exec(info)?.groups?.width ?? "?";
  const height = HEIGHT_LINE.exec(info)?.groups?.height ?? "?";
  const name = x11("xdotool", ["getwindowname", String(id)]);
  return `${id} "${name}" pid ${windowPid(id)} ${width}x${height}+${left}+${top}${isViewable(id) ? "" : " (not viewable)"}`;
};

/**
 * What X says when a click wasn't taken: the window under the pointer, the
 * focus, Handoff's windows on screen, and how busy the machine is.
 */
const missedClickFacts = (main: number) => {
  const pointer = x11("xdotool", ["getmouselocation", "--shell"]);
  const under = Number(POINTER_WINDOW_LINE.exec(pointer)?.groups?.id ?? 0);
  const focus = Number(x11("xdotool", ["getwindowfocus"])) || 0;
  const windows = x11("xdotool", ["search", "--onlyvisible", "--class", "."])
    .split("\n")
    .filter(Boolean)
    .map(Number)
    .filter((id) => appPids().includes(windowPid(id)))
    .map(describeWindow);
  const busiest = execFileSync("ps", ["-eo", "pcpu,rss,comm", "--sort=-pcpu"], {
    encoding: "utf8",
  })
    .split("\n")
    .slice(1, 7)
    .map((line) => line.trim())
    .join("; ");
  return [
    `pointer: ${pointer.replaceAll("\n", " ")}; under it: ${describeWindow(under)}`,
    `main: ${describeWindow(main)}; focus: ${describeWindow(focus)}; active: ${activeWindow()}`,
    `Handoff's windows on screen: ${windows.join(" | ") || "none"}`,
    `load ${readFileSync("/proc/loadavg", "utf8").trim()}; busiest: ${busiest}`,
  ].join("\n  ");
};

/**
 * Clicks "Restart to update" until the app starts installing: the
 * pointer goes there first and rests, then a real press and release.
 * Returns how many clicks it took. A click the page never got (on a
 * loaded runner the button showed its hover, the composer kept the focus
 * and nothing was logged) is tried again; one it got shows "Restarting…"
 * and ignores the next.
 */
const clickRestartToUpdate = async (id: number, tries = 1): Promise<number> => {
  const button = restartButton(id);
  x11("xdotool", [
    "mousemove",
    "--window",
    String(id),
    String(button.x),
    String(button.y),
  ]);
  await sleep(HOVER_MS);
  x11("xdotool", ["click", "1"]);
  const started = await waitFor(
    "the install to start",
    RESTART_STARTS_MS,
    () => (readLog().includes(`installing ${VERSION_Y}`) ? true : undefined)
  ).catch(() => false);
  if (started) {
    return tries;
  }
  shot(`d-click-${tries}-not-taken`);
  note(missedClickFacts(id));
  if (tries >= RESTART_CLICKS) {
    return fail(
      `Restart to update: ${tries} clicks, and the install never started`
    );
  }
  note(`click ${tries} on Restart to update not taken: clicking again`);
  return await clickRestartToUpdate(id, tries + 1);
};

/** The tray icon (stalonetray, top right): right click, then Quit Handoff. */
const quitFromTray = async () => {
  const tray = Number(
    x11("xdotool", ["search", "--class", "stalonetray"]).split("\n")[0]
  );
  const geometry = x11("xdotool", ["getwindowgeometry", String(tray)]);
  const match = POSITION_LINE.exec(geometry);
  const x = Number(match?.groups?.x ?? 0) + TRAY_ICON_CENTER;
  const y = Number(match?.groups?.y ?? 0) + TRAY_ICON_CENTER;
  x11("xdotool", ["mousemove", String(x), String(y), "click", "3"]);
  await sleep(1500);
  shot("e-tray-menu");
  // The last item is Quit Handoff.
  x11("xdotool", ["key", "Up", "Return"]);
};

const summary: string[] = [];
const passed = (text: string) => {
  summary.push(`✓ ${text}`);
  note(`✓ ${text}`);
};

try {
  // ---- a. found and downloaded in the background, at low priority ---------
  step(`first run of ${VERSION_X} (the real AppImage) on ${DISPLAY}`);
  // The app's ports are fixed: another Handoff on this machine must be gone.
  await waitFor("ports 14000 and 13210 to be free", 600_000, async () =>
    (await portFree(14_000)) && (await portFree(13_210)) ? true : undefined
  );
  resetToX();
  launch(AWAY_MS);
  await waitForMain(true);
  await completeOnboarding();
  shot("x-first-run");
  await stopApp();

  step(`${VERSION_Y} is released; launching ${VERSION_X} again`);
  released = true;
  rmSync(updaterLog, { force: true });
  launch(AWAY_MS);
  const main = await waitForMain(true);
  passed(`${VERSION_X} started: main window 0x${main.toString(16)}`);
  await sleep(3000);
  // The screen to come back to after the update: Team (a real click on
  // the sidebar).
  x11("xdotool", ["windowactivate", "--sync", String(main)]);
  x11("xdotool", [
    "mousemove",
    "--window",
    String(main),
    String(TEAM_ITEM.x),
    String(TEAM_ITEM.y),
    "click",
    "1",
  ]);
  await sleep(2000);
  shot("x-running-on-team");

  step(
    "a. the background check finds and downloads the update, at low priority"
  );
  const priority = await waitFor(
    "the download thread",
    60_000,
    sampleDownloadThread
  );
  note(priority);
  if (!(priority.includes("nice 19") && priority.includes("idle"))) {
    fail(`the download doesn't run at the lowest priority: ${priority}`);
  }
  shot("x-downloading");
  await waitFor("the download to finish", UPDATE_TIMEOUT_MS, () =>
    readLog().includes(`downloaded ${VERSION_Y}, ready to install`)
      ? true
      : undefined
  );
  if (!existsSync(join(dataDir, "updates", "pending.bin"))) {
    fail("the downloaded update was not kept on disk");
  }
  if (sha256(installed) !== hashX) {
    fail("the AppImage changed before anything allowed an install");
  }
  passed(
    `a. found ${VERSION_Y} on its own and downloaded it (${priority}); kept on disk, nothing installed`
  );
  await sleep(1500);
  shot("x-update-ready");

  // ---- b. never over a fullscreen window, never while someone types --------
  step("b1. a fullscreen window in front, nobody touching the computer");
  const [pidBefore] = appPids();
  background(
    "xterm",
    ["-fullscreen", "-title", "Fullscreen video", "-e", "sleep 600"],
    deskEnv
  );
  const fullscreen = await waitFor("the fullscreen window", 10_000, () => {
    const state = x11("xprop", [
      "-id",
      String(activeWindow()),
      "_NET_WM_STATE",
    ]);
    return state.includes("_NET_WM_STATE_FULLSCREEN")
      ? activeWindow()
      : undefined;
  });
  await sleep(HOLD_MS);
  note(`idle ${idleMs()} ms (time away ${AWAY_MS} ms), fullscreen in front`);
  if (idleMs() < AWAY_MS) {
    fail(
      "the computer was not idle long enough for the check to mean anything"
    );
  }
  if (sha256(installed) !== hashX || appPids()[0] !== pidBefore) {
    fail("it installed over a fullscreen window");
  }
  shot("b-fullscreen-not-installed");
  passed(
    `b. fullscreen in front, idle ${Math.round(idleMs() / 1000)} s: not installed`
  );
  x11("xdotool", ["windowkill", String(fullscreen)]);

  step("b2. a normal window in front, someone moving the mouse");
  background(
    "xterm",
    ["-geometry", "100x30+200+200", "-title", "Working", "-e", "sleep 900"],
    deskEnv
  );
  const working = await waitFor("the working window", 10_000, () => {
    const id = activeWindow();
    return x11("xdotool", ["getwindowname", String(id)]) === "Working"
      ? id
      : undefined;
  });
  const touching = keepTouching(Date.now() + HOLD_MS);
  await sleep(HOLD_MS);
  clearInterval(touching);
  if (sha256(installed) !== hashX || appPids()[0] !== pidBefore) {
    fail("it installed while someone used the computer");
  }
  shot("b-in-use-not-installed");
  passed(
    `b. input every ${INPUT_EVERY_MS / 1000} s for ${HOLD_MS / 1000} s: not installed`
  );

  // ---- c. away, nothing fullscreen: installs quietly, back in the tray ----
  step("c. nobody touches the computer, nothing fullscreen: it installs");
  const resume = await waitFor(
    "the install",
    AWAY_MS + 2 * AWAY_POLL_MS + UPDATE_TIMEOUT_MS,
    () => (sha256(installed) === hashY ? true : undefined)
  );
  note(`AppImage replaced with ${VERSION_Y} (${resume})`);
  await waitFor(`${VERSION_Y} running`, START_TIMEOUT_MS, () =>
    appPids().length > 0 &&
    appPids()[0] !== pidBefore &&
    runningVersionLine(VERSION_Y)
      ? true
      : undefined
  );
  // The host is up again (the web app answers) before looking at windows.
  await waitFor("the relaunched host", START_TIMEOUT_MS, async () =>
    (await webAnswers()) ? true : undefined
  );
  await sleep(10_000);
  if (visibleHandoff().length > 0) {
    fail("the relaunched app showed a window: it should start in the tray");
  }
  if (activeWindow() !== working) {
    fail(
      `the relaunch took the focus (active 0x${activeWindow().toString(16)})`
    );
  }
  shot("c-relaunched-in-tray");
  passed(
    `c. installed while away: ${VERSION_Y} relaunched in the tray (no window shown), the focus stayed on "Working"`
  );

  step("c. opening Handoff shows the screen it was on");
  // A second launch focuses the running app (like the tray icon).
  launch(AWAY_MS);
  const reopened = await waitForMain(true);
  const storage = await waitFor(
    `the ${VERSION_Y} web app (its localStorage)`,
    START_TIMEOUT_MS,
    () => {
      const items = webStorage();
      return items.get("handoff:last-version") === VERSION_Y
        ? items
        : undefined;
    }
  );
  await sleep(3000);
  shot("c-opened-same-screen");
  if (storage.has("handoff:update-resume")) {
    fail("the new version left the screen to come back to unused");
  }
  if (!onTeam(reopened)) {
    fail("the reopened window is not on Team, the screen it was on");
  }
  passed(
    `c. opened: the web app is ${VERSION_Y} and back on Team, the screen it was on`
  );
  await stopApp();

  // ---- d. Restart to update ----------------------------------------------
  step(`d. Restart to update: back to ${VERSION_X}, wait for the update`);
  resetToX();
  rmSync(join(dataDir, "updates"), { recursive: true, force: true });
  launch(60 * 60_000);
  const mainD = await waitForMain(true);
  await waitFor("the update to be ready", UPDATE_TIMEOUT_MS, () =>
    readLog().includes(`downloaded ${VERSION_Y}, ready to install`)
      ? true
      : undefined
  );
  x11("xdotool", ["windowactivate", "--sync", String(mainD)]);
  await sleep(12_000);
  shot("d-update-card");
  const [pidD] = appPids();
  const clicks = await clickRestartToUpdate(mainD);
  await waitFor("the install", UPDATE_TIMEOUT_MS, () =>
    sha256(installed) === hashY ? true : undefined
  );
  // The relaunched process, not a window id: X hands a new client the
  // slot (so the id range) the old process had, and the same startup can
  // give the new main window the old one's id.
  const mainY = await waitFor(`${VERSION_Y} in front`, START_TIMEOUT_MS, () => {
    const pids = appPids();
    if (pids.includes(pidD) || !runningVersionLine(VERSION_Y)) {
      return;
    }
    const id = mainWindow();
    return id !== undefined && isViewable(id) && pids.includes(windowPid(id))
      ? id
      : undefined;
  });
  // Long enough for the page to draw.
  await sleep(10_000);
  shot("d-restarted-as-new-version");
  if (activeWindow() !== mainY) {
    fail("after Restart to update, the new version's window isn't in front");
  }
  passed(
    `d. Restart to update installed ${VERSION_Y} and relaunched it in front (clicks: ${clicks})`
  );
  await stopApp();

  // ---- e. quitting installs it ------------------------------------------
  step("e. quitting installs the downloaded update");
  resetToX();
  rmSync(join(dataDir, "updates"), { recursive: true, force: true });
  launch(60 * 60_000);
  await waitForMain(true);
  await waitFor("the update to be ready", UPDATE_TIMEOUT_MS, () =>
    readLog().includes(`downloaded ${VERSION_Y}, ready to install`)
      ? true
      : undefined
  );
  await quitFromTray();
  await waitFor("the app to quit", 60_000, () =>
    appPids().length === 0 ? true : undefined
  );
  if (sha256(installed) !== hashY) {
    fail("quitting didn't install the update");
  }
  await sleep(5000);
  if (appPids().length > 0) {
    fail("quitting relaunched the app");
  }
  shot("e-quit-installed");
  rmSync(updaterLog, { force: true });
  launch(60 * 60_000);
  await waitFor(`${VERSION_Y} on the next launch`, START_TIMEOUT_MS, () =>
    runningVersionLine(VERSION_Y) ? true : undefined
  );
  await waitForMain(true);
  shot("e-next-launch-new-version");
  passed(
    `e. Quit Handoff installed ${VERSION_Y} (no relaunch); the next launch runs it`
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
  throw error;
} finally {
  cleanup();
}
