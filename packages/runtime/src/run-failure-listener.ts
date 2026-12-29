/**
 * Who hears about failed agent runs on this computer: the desktop host's
 * opt-in crash reports (apps/desktop/host/src/crash-reports.ts). Only the
 * failure's class and the harness are passed on, never its message, the
 * prompt or anything the agent wrote. The Cloudflare Worker never sets a
 * listener, so nothing happens there.
 */
import type { RunErrorCode } from "./run-failure.ts";
import type { RunHarnessId } from "./types.ts";

/** A failed run's class: the run-failure code, or `uncoded` for the rest. */
export type RunFailureClass = RunErrorCode | "uncoded";

export interface RunFailureNote {
  errorClass: RunFailureClass;
  harness: RunHarnessId;
}

type RunFailureListener = (note: RunFailureNote) => void;

let listener: RunFailureListener | undefined;

/** Sets (or, with undefined, clears) the one listener. */
export const onRunFailure = (next: RunFailureListener | undefined): void => {
  listener = next;
};

/** Tells the listener a run failed; never throws into the run. */
export const noteRunFailure = (
  harness: RunHarnessId,
  errorCode: RunErrorCode | undefined
): void => {
  try {
    listener?.({ errorClass: errorCode ?? "uncoded", harness });
  } catch {
    // A report is never worth a failed callback.
  }
};
