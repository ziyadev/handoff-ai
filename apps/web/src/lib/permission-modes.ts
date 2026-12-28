import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { PERMISSION_MODE_INFO } from "@handoff/backend/convex/threadPermissions";

/**
 * `PERMISSION_MODE_INFO` (the names and one-liners people see) plus the
 * short label a composer chip shows. Job-neutral wording, the same on the
 * desktop and the web.
 */
export const permissionModeInfo: Record<
  PermissionMode,
  { description: string; label: string; short: string }
> = {
  plan: { ...PERMISSION_MODE_INFO.plan, short: "Plan first" },
  default: { ...PERMISSION_MODE_INFO.default, short: "Ask every step" },
  acceptEdits: {
    ...PERMISSION_MODE_INFO.acceptEdits,
    short: "Ask before big steps",
  },
  bypassPermissions: {
    ...PERMISSION_MODE_INFO.bypassPermissions,
    short: "Don't ask",
  },
};

const DONT_ASK_CONFIRMED = "handoff:dont-ask-confirmed:";

/** Whether this workspace already confirmed "Don't ask" once on this computer. */
export const dontAskConfirmed = (workspaceId: string | undefined): boolean => {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return (
      window.localStorage.getItem(
        `${DONT_ASK_CONFIRMED}${workspaceId ?? ""}`
      ) === "1"
    );
  } catch {
    return false;
  }
};

/** Remembers the confirmation, so "Don't ask" is confirmed once per workspace. */
export const rememberDontAsk = (workspaceId: string | undefined): void => {
  try {
    window.localStorage.setItem(
      `${DONT_ASK_CONFIRMED}${workspaceId ?? ""}`,
      "1"
    );
  } catch {
    // Private mode or storage off: it asks again next time.
  }
};
