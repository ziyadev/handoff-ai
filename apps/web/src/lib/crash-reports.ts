/**
 * Opt-in crash reports in the desktop app (apps/desktop/host/src/crash-reports.ts,
 * reached through routes/api/desktop/crash-reports.ts): the setting for
 * Settings > About & updates, and this window's UI errors.
 *
 * A UI error is posted only while reports are on, as its type and stack;
 * never its message. The host then keeps only what its allowlist allows
 * (frames in the app's own files) before anything leaves the computer.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IS_DESKTOP } from "#/lib/desktop.ts";

const ENDPOINT = "/api/desktop/crash-reports";
const SETTINGS_KEY = ["desktop", "crash-reports"] as const;
/** A page that keeps failing posts this many reports at most. */
const MAX_REPORTS_PER_PAGE = 10;
/** A stack longer than this is cut (the host reads only the frames). */
const MAX_STACK_CHARS = 16_000;

export interface CrashFrame {
  column?: number;
  file: string;
  function?: string;
  line: number;
}

/** What one report holds (crash-scrub.ts `CrashReport`). */
export interface CrashReport {
  appVersion: string;
  arch: string;
  errorClass?: string;
  errorType: string;
  frames: CrashFrame[];
  harness?: string;
  installId: string;
  kind: string;
  os: string;
  source: string;
}

export interface CrashSettings {
  /** This build has somewhere to send reports. */
  configured: boolean;
  decided: boolean;
  enabled: boolean;
  example: CrashReport;
}

/** Whether this window posts its errors: follows the setting. */
let reporting = false;
let reportsThisPage = 0;

const fetchSettings = async (): Promise<CrashSettings> => {
  const response = await fetch(ENDPOINT, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(
      `Couldn't read the crash report setting (${response.status}).`
    );
  }
  const settings = (await response.json()) as CrashSettings;
  reporting = settings.enabled;
  return settings;
};

const putEnabled = async (enabled: boolean): Promise<CrashSettings> => {
  const response = await fetch(ENDPOINT, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  if (!response.ok) {
    throw new Error(
      `Couldn't save the crash report setting (${response.status}).`
    );
  }
  const settings = (await response.json()) as CrashSettings;
  reporting = settings.enabled;
  return settings;
};

/** The setting, on the desktop app only. */
export const useCrashReportSettings = () =>
  useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: fetchSettings,
    enabled: IS_DESKTOP,
    staleTime: Number.POSITIVE_INFINITY,
  });

export const useSetCrashReports = () => {
  const client = useQueryClient();
  return useMutation({
    mutationFn: putEnabled,
    onSuccess: (settings) => {
      client.setQueryData(SETTINGS_KEY, settings);
    },
  });
};

type UiErrorKind = "error" | "unhandled-rejection";

/** Posts one UI error while reports are on; never throws. */
export const reportUiError = (
  error: unknown,
  kind: UiErrorKind = "error"
): void => {
  if (!(IS_DESKTOP && reporting) || reportsThisPage >= MAX_REPORTS_PER_PAGE) {
    return;
  }
  if (!(error instanceof Error)) {
    return;
  }
  reportsThisPage += 1;
  fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // Type and stack only. The stack's first line repeats the message;
    // the host reads frames, never that line.
    body: JSON.stringify({
      kind,
      errorType: error.name,
      stack: error.stack?.slice(0, MAX_STACK_CHARS),
    }),
    keepalive: true,
  }).catch(() => undefined);
};

/**
 * Listens for this window's uncaught errors and rejections (desktop only),
 * after reading whether reports are on. Returns the cleanup.
 */
export const installCrashReporting = (): (() => void) => {
  if (!IS_DESKTOP) {
    return () => undefined;
  }
  fetchSettings().catch(() => undefined);
  const onError = (event: ErrorEvent) => reportUiError(event.error);
  const onRejection = (event: PromiseRejectionEvent) =>
    reportUiError(event.reason, "unhandled-rejection");
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
};
