/**
 * Settings > About & updates in the desktop app: the installed version and the
 * app update, driven by the Tauri commands in apps/desktop/src-tauri/src/
 * updater.rs. The background check (shortly after launch, then every few
 * hours), the tray menu and this page share one state in the app, so the page
 * polls `update_status` (a background download shows its progress here too).
 */
import { useSyncExternalStore } from "react";

/** The app's update state (`Status` in updater.rs). */
export type UpdateStatus =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "upToDate" }
  | {
      date: string | null;
      notes: string | null;
      state: "available";
      version: string;
    }
  | {
      downloaded: number;
      state: "downloading";
      total: number | null;
      version: string;
    }
  | { notes: string | null; state: "ready"; version: string }
  | { message: string; state: "error" };

export interface UpdateReply {
  currentVersion: string;
  status: UpdateStatus;
}

/** What the page shows: one line, the buttons it offers and the progress. */
export interface UpdateView {
  busy: boolean;
  canCheck: boolean;
  canDownload: boolean;
  canRestart: boolean;
  /** The new version's release notes, when one is found. */
  notes: string | null;
  /** 0 to 100 while downloading or ready; `null` otherwise. */
  percent: number | null;
  summary: string;
  tone: "neutral" | "success" | "attention" | "error";
}

const KIB = 1024;
const MIB = KIB * KIB;
const PERCENT = 100;

/** Bytes as "512 KB" / "12.3 MB". */
export const formatBytes = (bytes: number): string => {
  if (bytes >= MIB) {
    return `${(bytes / MIB).toFixed(1)} MB`;
  }
  return `${Math.max(0, Math.round(bytes / KIB))} KB`;
};

const downloadPercent = (downloaded: number, total: number | null) => {
  if (!total || total <= 0) {
    return null;
  }
  return Math.min(PERCENT, Math.floor((downloaded / total) * PERCENT));
};

const downloadSummary = (
  version: string,
  downloaded: number,
  total: number | null
) => {
  const percent = downloadPercent(downloaded, total);
  if (percent === null || total === null) {
    return `Downloading ${version}… ${formatBytes(downloaded)}`;
  }
  return `Downloading ${version}… ${percent}% (${formatBytes(downloaded)} of ${formatBytes(total)})`;
};

const IDLE: UpdateView = {
  busy: false,
  canCheck: true,
  canDownload: false,
  canRestart: false,
  notes: null,
  percent: null,
  summary: "Handoff checks for updates shortly after it starts.",
  tone: "neutral",
};

/** The page's view of an update state. */
export const describeUpdate = (status: UpdateStatus): UpdateView => {
  switch (status.state) {
    case "idle":
      return IDLE;
    case "checking":
      return {
        ...IDLE,
        busy: true,
        canCheck: false,
        summary: "Checking for updates…",
      };
    case "upToDate":
      return {
        ...IDLE,
        summary: "You're on the latest version.",
        tone: "success",
      };
    case "available":
      return {
        ...IDLE,
        canDownload: true,
        notes: status.notes,
        summary: `Version ${status.version} is available.`,
        tone: "attention",
      };
    case "downloading":
      return {
        ...IDLE,
        busy: true,
        canCheck: false,
        percent: downloadPercent(status.downloaded, status.total) ?? 0,
        summary: downloadSummary(
          status.version,
          status.downloaded,
          status.total
        ),
        tone: "attention",
      };
    case "ready":
      return {
        ...IDLE,
        canCheck: false,
        canRestart: true,
        notes: status.notes,
        percent: PERCENT,
        summary: `Version ${status.version} is ready. Restart to finish updating, or it installs when you quit Handoff.`,
        tone: "attention",
      };
    default:
      return { ...IDLE, summary: status.message, tone: "error" };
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

/** Poll fast while something moves, slowly otherwise (the background check). */
const FAST_POLL_MS = 500;
const SLOW_POLL_MS = 30_000;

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

/** Starts `command`; polls the progress meanwhile (it returns once settled). */
const start = async (command: string) => {
  const pending = run(command);
  clearTimeout(timer);
  timer = setTimeout(refresh, FAST_POLL_MS);
  await pending;
  schedule();
};

export const checkForUpdates = () => start("check_for_updates");
export const downloadUpdate = () => start("download_update");
export const restartToUpdate = async () => {
  try {
    await call("restart_to_update");
  } catch (error) {
    publishError(error);
  }
};

/**
 * The app's version and update state, kept fresh while mounted. `null` until
 * the first answer, and always in a browser (no Tauri API).
 */
export const useAppUpdate = (): UpdateReply | null =>
  useSyncExternalStore(subscribe, snapshot, serverSnapshot);
