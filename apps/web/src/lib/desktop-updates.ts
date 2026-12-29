/**
 * App updates in the desktop app, driven by the Tauri commands in
 * apps/desktop/src-tauri/src/updater.rs. The app checks on its own (a few
 * seconds after launch, every 10 minutes, and when the window comes back
 * after a while) and downloads a newer version in the background; this
 * module polls `update_status` for the sidebar (version, "Update ready"
 * card) and Settings > About & updates, and holds the pure rules they use:
 * what to show, when a restart is safe, and when an update may install on
 * its own (only while the person is away from the computer, never during a
 * game, a video or a presentation).
 */
import { useSyncExternalStore } from "react";

/** The app's update state (`Status` in updater.rs). */
export type UpdateStatus =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "upToDate" }
  | {
      downloaded: number;
      state: "downloading";
      total: number | null;
      version: string;
    }
  | {
      /**
       * Installing asks for an administrator's permission (an all-users
       * install): never on its own, only on Restart to update or at the
       * next launch.
       */
      needsPermission?: boolean;
      notes: string | null;
      state: "ready";
      version: string;
    }
  | { message: string; state: "error" }
  /** Installed from a Linux package: new versions come from the website. */
  | { state: "unsupported" };

/** The newest release the server announced (its notes are "What's new"). */
export interface Release {
  notes: string | null;
  version: string;
}

export interface UpdateReply {
  /** Last check that reached the server (unix ms). */
  checkedAt?: number | null;
  currentVersion: string;
  latest?: Release | null;
  /** After failed checks: when the next one runs (unix ms). */
  retryAt?: number | null;
  status: UpdateStatus;
}

// ---- versions and release notes -------------------------------------------

const VERSION_PARTS =
  /^v?(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)(?:-(?<pre>[\w.]+))?/u;

const parseVersion = (version: string) => {
  const match = VERSION_PARTS.exec(version.trim());
  if (!match) {
    return null;
  }
  const { major, minor, patch, pre } = match.groups ?? {};
  return {
    numbers: [Number(major), Number(minor), Number(patch)],
    pre: pre ?? null,
  };
};

/**
 * Compares two versions as numbers ("0.1.100" is after "0.1.99"): negative
 * when `a` is older, positive when newer, 0 when equal or unreadable. A
 * prerelease comes before its release.
 */
export const compareVersions = (a: string, b: string): number => {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!(left && right)) {
    return 0;
  }
  for (const [index, part] of left.numbers.entries()) {
    const other = right.numbers[index] ?? 0;
    if (part !== other) {
      return part - other;
    }
  }
  if (left.pre === right.pre) {
    return 0;
  }
  if (left.pre === null) {
    return 1;
  }
  if (right.pre === null) {
    return -1;
  }
  return left.pre < right.pre ? -1 : 1;
};

/** Notes that say nothing (older releases' placeholder). */
const EMPTY_NOTES = /^see the release on github\.?$/iu;
const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/u;
const MAX_BULLETS = 3;

/**
 * Up to 3 plain lines from a release's notes ("- Faster chat" lines, or
 * plain lines), for the card and "What's new".
 */
export const releaseBullets = (
  notes: string | null | undefined,
  max = MAX_BULLETS
): string[] => {
  const text = notes?.trim() ?? "";
  if (text === "" || EMPTY_NOTES.test(text)) {
    return [];
  }
  return text
    .split("\n")
    .map((line) => line.replace(BULLET, "").trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .slice(0, max);
};

// ---- what the sidebar and the page show -----------------------------------

const PERCENT = 100;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const downloadPercent = (downloaded: number, total: number | null) => {
  if (!total || total <= 0) {
    return null;
  }
  return Math.min(PERCENT, Math.floor((downloaded / total) * PERCENT));
};

/** "just now", "2 min ago", "3 h ago". */
export const agoLabel = (at: number, now: number): string => {
  const delta = Math.max(0, now - at);
  if (delta < MINUTE_MS) {
    return "just now";
  }
  if (delta < HOUR_MS) {
    return `${Math.floor(delta / MINUTE_MS)} min ago`;
  }
  return `${Math.floor(delta / HOUR_MS)} h ago`;
};

/** "in 4 min", "in a moment". */
const inLabel = (at: number, now: number): string => {
  const minutes = Math.ceil((at - now) / MINUTE_MS);
  return minutes <= 0 ? "in a moment" : `in ${minutes} min`;
};

/** What the sidebar shows above the user row. */
export type SidebarUpdate =
  | { kind: "none" }
  | { kind: "downloading"; percent: number | null; version: string }
  | {
      kind: "ready";
      needsPermission: boolean;
      note: string | null;
      notes: string[];
      version: string;
    };

export const sidebarUpdate = (reply: UpdateReply | null): SidebarUpdate => {
  const status = reply?.status;
  if (status?.state === "downloading") {
    return {
      kind: "downloading",
      percent: downloadPercent(status.downloaded, status.total),
      version: status.version,
    };
  }
  if (status?.state === "ready") {
    const notes = releaseBullets(status.notes);
    return {
      kind: "ready",
      needsPermission: status.needsPermission === true,
      note: notes[0] ?? null,
      notes,
      version: status.version,
    };
  }
  return { kind: "none" };
};

export type UpdateTone = "neutral" | "success" | "attention" | "error";

/** The one status line under the version ("Up to date · checked 2 min ago"). */
export const statusLine = (
  reply: UpdateReply,
  now: number
): { text: string; tone: UpdateTone } => {
  const { status } = reply;
  switch (status.state) {
    case "checking":
      return { text: "Checking for updates…", tone: "neutral" };
    case "downloading": {
      const percent = downloadPercent(status.downloaded, status.total);
      return {
        text: `Downloading v${status.version}${percent === null ? "…" : ` · ${percent}%`}`,
        tone: "attention",
      };
    }
    case "ready":
      return {
        text: `Update ready · v${status.version}`,
        tone: "attention",
      };
    case "error":
      return {
        text: reply.retryAt
          ? `Couldn't check · trying again ${inLabel(reply.retryAt, now)}`
          : "Couldn't check for updates",
        tone: "error",
      };
    case "unsupported":
      return {
        text: "Installed from a Linux package: get new versions from the download page",
        tone: "neutral",
      };
    case "upToDate":
      return {
        text: reply.checkedAt
          ? `Up to date · checked ${agoLabel(reply.checkedAt, now)}`
          : "Up to date",
        tone: "success",
      };
    default:
      return { text: "Checks for updates on its own", tone: "neutral" };
  }
};

/** "What's new": the notes of the version you'd be on after updating. */
export const whatsNew = (
  reply: UpdateReply
): { bullets: string[]; version: string } => {
  if (reply.status.state === "ready") {
    return {
      version: reply.status.version,
      bullets: releaseBullets(reply.status.notes),
    };
  }
  const { latest } = reply;
  if (latest && compareVersions(latest.version, reply.currentVersion) === 0) {
    return { version: latest.version, bullets: releaseBullets(latest.notes) };
  }
  return { version: reply.currentVersion, bullets: [] };
};

// ---- safe restarts --------------------------------------------------------

/**
 * Away from the computer this long (no key press, click or mouse move in
 * any app, `presence.rs`) before an update installs on its own.
 */
export const AUTO_INSTALL_AWAY_MS = 10 * MINUTE_MS;

/** The person at the computer (`update_presence`, presence.rs). */
export interface Presence {
  /**
   * How long away counts as away (`away_ms` in presence.rs): 10 minutes,
   * shorter only in the shell's test builds. Older shells don't send it.
   */
  awayMs?: number;
  /** A game, video, presentation or fullscreen app is in front; `null`: unknown. */
  fullscreen: boolean | null;
  /** Since the last input anywhere on the computer; `null`: unknown. */
  userIdleMs: number | null;
}

export interface AutoInstallInput {
  /** "Install updates automatically while you're away" (on by default). */
  enabled: boolean;
  /** Installing would ask for an administrator's permission. */
  needsPermission: boolean;
  /** Messages or changes not confirmed by the backend yet. */
  pendingSends: number;
  /** The computer's answer; `null` before the first one. */
  presence: Presence | null;
  ready: boolean;
  /** Agents working right now; `undefined` while not known yet. */
  workingAgents: number | undefined;
}

/**
 * A downloaded update installs without anyone asking only when ALL hold:
 * the setting is on, the person has been away from the computer for 10
 * minutes (the system's own idle time: a game or another app in use counts
 * as present, and an unknown idle time never installs), no game, video,
 * presentation or fullscreen app is in front, no agent is working (and
 * that is known), nothing typed is still on its way, and no permission
 * prompt would pop up. Otherwise it waits for quit or the next launch.
 */
export const shouldAutoInstall = (input: AutoInstallInput): boolean => {
  const { presence } = input;
  const away =
    presence !== null &&
    presence.userIdleMs !== null &&
    presence.userIdleMs >= (presence.awayMs ?? AUTO_INSTALL_AWAY_MS);
  return (
    input.enabled &&
    input.ready &&
    !input.needsPermission &&
    away &&
    presence?.fullscreen !== true &&
    input.workingAgents === 0 &&
    input.pendingSends === 0
  );
};

/**
 * "Update when they finish" goes ahead once nobody has touched the computer
 * for this long (`QUIET_MS` in presence.rs).
 */
export const WAITING_QUIET_MS = 2 * MINUTE_MS;

export interface WaitingInstallInput {
  needsPermission: boolean;
  /** The computer's answer; `null` when it couldn't say. */
  presence: Presence | null;
  ready: boolean;
  /** "Update when they finish" was chosen. */
  waiting: boolean;
  workingAgents: number | undefined;
}

/**
 * "Update when they finish": the person asked for it, but it still never
 * restarts on top of what they are doing. Only once the agents are done,
 * no game, video or fullscreen app is in front, nobody has used the
 * computer for 2 minutes, and no permission prompt would pop up. Until
 * then it keeps waiting quietly (or installs on quit). An unknown idle
 * time doesn't hold it: they asked.
 */
export const shouldFinishWaitingUpdate = (
  input: WaitingInstallInput
): boolean => {
  const { presence } = input;
  const inUse =
    presence?.userIdleMs !== null &&
    presence?.userIdleMs !== undefined &&
    presence.userIdleMs < WAITING_QUIET_MS;
  return (
    input.ready &&
    input.waiting &&
    input.workingAgents === 0 &&
    !input.needsPermission &&
    presence?.fullscreen !== true &&
    !inUse
  );
};

/**
 * "Restart to update": at once when no agent is working, otherwise ask
 * (update when they finish, or restart anyway). While the count is still
 * loading it waits: an unknown count is never taken as "nobody working".
 */
export const restartPlan = (
  workingAgents: number | undefined
): "now" | "ask" | "wait" => {
  if (workingAgents === undefined) {
    return "wait";
  }
  return workingAgents > 0 ? "ask" : "now";
};

/**
 * What the update card says while Restart to update waits, or once it
 * couldn't go ahead: a press is never ignored without a word.
 */
export const restartNotice = (
  reason:
    | { kind: "checking" }
    | { kind: "sending"; count: number }
    | { kind: "kept"; count: number }
    | { kind: "refused"; message: string }
): string => {
  switch (reason.kind) {
    case "checking":
      return "Checking whether an agent is working…";
    case "sending":
      return reason.count === 1
        ? "Sending your last change to Handoff first…"
        : `Sending your last ${reason.count} changes to Handoff first…`;
    case "kept":
      return reason.count === 1
        ? "Not restarted: a change you made hasn't reached Handoff yet."
        : `Not restarted: ${reason.count} changes you made haven't reached Handoff yet.`;
    default:
      return `Couldn't restart: ${reason.message}`;
  }
};

/** "2 agents are working" / "1 agent is working". */
export const workingLabel = (count: number): string =>
  count === 1 ? "1 agent is working" : `${count} agents are working`;

// ---- the setting and the screen to come back to ---------------------------

const AUTO_INSTALL_KEY = "handoff:auto-update-when-idle";
const RESUME_KEY = "handoff:update-resume";
const LAST_VERSION_KEY = "handoff:last-version";
/** A saved screen older than this is not reopened (a later, unrelated launch). */
const RESUME_MAX_AGE_MS = 15 * MINUTE_MS;

const storage = (): Storage | undefined =>
  typeof window === "undefined" ? undefined : window.localStorage;

const settingListeners = new Set<() => void>();

/**
 * On unless turned off: safe by default now that it waits for the person
 * to be away from the computer (presence.rs), never for Handoff alone to
 * sit idle.
 */
export const readAutoInstall = (): boolean =>
  storage()?.getItem(AUTO_INSTALL_KEY) !== "off";

export const setAutoInstall = (on: boolean) => {
  storage()?.setItem(AUTO_INSTALL_KEY, on ? "on" : "off");
  for (const listener of settingListeners) {
    listener();
  }
};

const subscribeSetting = (listener: () => void) => {
  settingListeners.add(listener);
  return () => {
    settingListeners.delete(listener);
  };
};

/** "Install updates automatically while you're away" on this computer. */
export const useAutoInstall = (): boolean =>
  useSyncExternalStore(subscribeSetting, readAutoInstall, () => true);

/** Before restarting into an update: the screen to reopen after it. */
export const saveResumePoint = (path: string, now = Date.now()) => {
  storage()?.setItem(RESUME_KEY, JSON.stringify({ path, at: now }));
};

/** The screen saved before an update restart (once; null when stale). */
export const takeResumePoint = (now = Date.now()): string | null => {
  const store = storage();
  const raw = store?.getItem(RESUME_KEY);
  if (!raw) {
    return null;
  }
  store?.removeItem(RESUME_KEY);
  try {
    const { path, at } = JSON.parse(raw) as { at: number; path: string };
    const fresh = now - at <= RESUME_MAX_AGE_MS;
    return fresh && typeof path === "string" && path.startsWith("/")
      ? path
      : null;
  } catch {
    return null;
  }
};

/**
 * The version this computer ran last time, replaced by `current`: tells
 * once that the app was updated. Null on a first run or the same version.
 */
export const noteVersionSeen = (installed: string): string | null => {
  const store = storage();
  const previous = store?.getItem(LAST_VERSION_KEY) ?? null;
  store?.setItem(LAST_VERSION_KEY, installed);
  return previous && compareVersions(installed, previous) > 0 ? previous : null;
};

// ---- the Tauri commands ---------------------------------------------------

/** The page's view of an update state (Settings > About & updates). */
export interface UpdateView {
  busy: boolean;
  canCheck: boolean;
  canRestart: boolean;
  /** The new version's release notes, when one is found. */
  notes: string[];
  /** 0 to 100 while downloading or ready; `null` otherwise. */
  percent: number | null;
  summary: string;
  tone: UpdateTone;
}

export const describeUpdate = (reply: UpdateReply, now: number): UpdateView => {
  const { status } = reply;
  const line = statusLine(reply, now);
  const base: UpdateView = {
    busy: false,
    canCheck: true,
    canRestart: false,
    notes: [],
    percent: null,
    summary: line.text,
    tone: line.tone,
  };
  switch (status.state) {
    case "checking":
      return { ...base, busy: true, canCheck: false };
    case "unsupported":
      return { ...base, canCheck: false };
    case "downloading":
      return {
        ...base,
        busy: true,
        canCheck: false,
        percent: downloadPercent(status.downloaded, status.total) ?? 0,
      };
    case "ready":
      return {
        ...base,
        canRestart: true,
        notes: releaseBullets(status.notes),
        percent: PERCENT,
        summary: status.needsPermission
          ? `Version ${status.version} is ready. Handoff is installed for everyone on this computer, so installing asks for permission: it never installs on its own. Restart to update, or it installs the next time you open Handoff.`
          : `Version ${status.version} is ready. Restart to update, or it installs while you're away from the computer, or when Handoff quits.`,
      };
    case "error":
      return {
        ...base,
        summary: `${status.message}${reply.retryAt ? ` Trying again ${inLabel(reply.retryAt, now)}.` : ""}`,
      };
    default:
      return base;
  }
};

interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const tauri = (): TauriInternals | undefined =>
  typeof window === "undefined"
    ? undefined
    : (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
        .__TAURI_INTERNALS__;

/** True inside the desktop app's window (not the same build in a browser). */
export const canUpdateApp = (): boolean => tauri() !== undefined;

const errorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : "Something went wrong.";
};

const call = async (command: string): Promise<UpdateReply> => {
  const app = tauri();
  if (!app) {
    throw new Error("Updates are only available in the Handoff desktop app.");
  }
  return (await app.invoke(command)) as UpdateReply;
};

/** Poll fast while something moves; otherwise often enough for the card. */
const FAST_POLL_MS = 500;
const SLOW_POLL_MS = 10_000;

let current: UpdateReply | null = null;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

const publish = (reply: UpdateReply) => {
  current = reply;
  for (const listener of listeners) {
    listener();
  }
};

const publishError = (error: unknown) =>
  publish({
    ...current,
    currentVersion: current?.currentVersion ?? "",
    status: { state: "error", message: errorMessage(error) },
  });

const isMoving = (status: UpdateStatus) =>
  status.state === "checking" || status.state === "downloading";

/** Runs `command`; a failed call shows as an error, never silently. */
const run = async (command: string) => {
  try {
    publish(await call(command));
  } catch (error) {
    publishError(error);
  }
};

const schedule = () => {
  clearTimeout(timer);
  if (listeners.size === 0) {
    return;
  }
  const moving = current !== null && isMoving(current.status);
  timer = setTimeout(refresh, moving ? FAST_POLL_MS : SLOW_POLL_MS);
};

async function refresh() {
  await run("update_status");
  schedule();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (listeners.size === 1 && canUpdateApp()) {
    refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearTimeout(timer);
    }
  };
};

const snapshot = () => current;
const serverSnapshot = () => null;

/** "Check now": polls the progress meanwhile (it returns once settled). */
export const checkForUpdates = async () => {
  const pending = run("check_for_updates");
  clearTimeout(timer);
  timer = setTimeout(refresh, FAST_POLL_MS);
  await pending;
  schedule();
};

/** The person at the computer now; `null` when the app can't say. */
export const readPresence = async (): Promise<Presence | null> => {
  const app = tauri();
  if (!app) {
    return null;
  }
  try {
    return (await app.invoke("update_presence")) as Presence;
  } catch {
    return null;
  }
};

/**
 * Installs while the person is away. The app checks again right before
 * installing and refuses ("Not now: …") if they came back or a game is in
 * front: that is not an error, so it shows nothing. True when the install
 * went ahead (the app restarts into the new version).
 */
export const installWhileAway = async (): Promise<boolean> => {
  try {
    await call("install_update_while_away");
    return true;
  } catch {
    return false;
  }
};

/**
 * "Update when they finish", agents done: the app checks again that the
 * person isn't using the computer and refuses ("Not now: …") otherwise,
 * which is not an error. True when the install went ahead.
 */
export const installWhenQuiet = async (): Promise<boolean> => {
  try {
    await call("install_update_when_quiet");
    return true;
  } catch {
    return false;
  }
};

/**
 * How long Restart to update gives the app to exit into the new version
 * (stopping the agents' host, replacing the app, relaunching) before the
 * card says it didn't.
 */
export const RESTART_EXIT_MS = 30_000;

/** Restart to update: the app neither refused nor exited in time. */
export const RESTART_NO_EXIT =
  "Handoff didn't close to install it. Try again, or quit Handoff to install it.";

/**
 * Installs the downloaded update and relaunches: the app exits, so this
 * normally never returns. Otherwise it returns what the card says: the
 * app's reason when it refuses, or RESTART_NO_EXIT once `exitMs` passed
 * without the app exiting (no answer, or an answer and still running). It
 * never waits for ever and never returns without a reason; the update stays
 * ready, so the card stays up with it.
 */
export const restartToUpdate = async (
  exitMs: number = RESTART_EXIT_MS,
  send: () => Promise<unknown> = () => call("restart_to_update")
): Promise<string> => {
  let exitTimer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<string>((resolve) => {
    exitTimer = setTimeout(() => resolve(RESTART_NO_EXIT), exitMs);
  });
  const answer = (async () => {
    try {
      await send();
      // Accepted: the app exits now. Still here at the deadline: it didn't.
      return await deadline;
    } catch (error) {
      return errorMessage(error);
    }
  })();
  try {
    return await Promise.race([answer, deadline]);
  } finally {
    clearTimeout(exitTimer);
  }
};

/**
 * The app's version and update state, kept fresh while mounted. `null` until
 * the first answer, and always in a browser (no Tauri API).
 */
export const useAppUpdate = (): UpdateReply | null =>
  useSyncExternalStore(subscribe, snapshot, serverSnapshot);
