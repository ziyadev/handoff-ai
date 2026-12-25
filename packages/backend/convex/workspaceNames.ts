// The name a personal workspace gets from its owner's name (auth.ts, on
// sign-up), and whether a workspace still has that automatic name, so
// onboarding can follow when the person says what to call them. Pure.

const PERSONAL_FALLBACK = "Personal workspace";

/** "Dana Lee" -> "Dana's workspace"; no name -> "Personal workspace". */
export const personalWorkspaceName = (ownerName: string): string => {
  const [firstName] = ownerName.trim().split(" ");
  return firstName ? `${firstName}'s workspace` : PERSONAL_FALLBACK;
};

/**
 * The workspace's new name once its owner is called `newName`, or null to
 * keep it: only a personal workspace that still has the name made from the
 * owner's previous name follows (one the person renamed stays theirs).
 */
export const followedWorkspaceName = (
  workspace: { name: string; personal: boolean },
  previousName: string,
  newName: string
): string | null => {
  if (!workspace.personal) {
    return null;
  }
  if (workspace.name !== personalWorkspaceName(previousName)) {
    return null;
  }
  const next = personalWorkspaceName(newName);
  return next === workspace.name ? null : next;
};
