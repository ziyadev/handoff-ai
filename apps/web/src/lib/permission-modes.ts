import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { PERMISSION_MODE_INFO } from "@handoff/backend/convex/threadPermissions";
import { IS_DESKTOP } from "#/lib/desktop.ts";

/**
 * `PERMISSION_MODE_INFO` in this build's words: the desktop app works on
 * local folders, so there are no pull requests or CI checks to mention.
 */
export const permissionModeInfo: Record<
  PermissionMode,
  { description: string; label: string }
> = IS_DESKTOP
  ? {
      ...PERMISSION_MODE_INFO,
      acceptEdits: {
        label: PERMISSION_MODE_INFO.acceptEdits.label,
        description:
          "Edits code on its own. Asks before merging into your folder and other tools.",
      },
      bypassPermissions: {
        label: PERMISSION_MODE_INFO.bypassPermissions.label,
        description:
          "Does everything on its own, including merging into your folder.",
      },
    }
  : PERMISSION_MODE_INFO;
