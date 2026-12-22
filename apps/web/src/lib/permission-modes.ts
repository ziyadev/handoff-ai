import type { PermissionMode } from "@handoff/backend/convex/threadModel";

// Plain words for the permission modes, as the composers show them: a short
// name and one line on what it means for the person asking.
export const MODE_COPY: Record<
  PermissionMode,
  { description: string; label: string }
> = {
  plan: {
    label: "Plan only",
    description: "Looks around and writes a plan. Changes nothing.",
  },
  default: {
    label: "Ask first",
    description: "Checks with you before every step that changes something.",
  },
  acceptEdits: {
    label: "Edit freely",
    description:
      "Edits code on its own. Asks before pull requests, merges and other tools.",
  },
  bypassPermissions: {
    label: "Never ask",
    description: "Does everything on its own. Merges too, once checks pass.",
  },
};
