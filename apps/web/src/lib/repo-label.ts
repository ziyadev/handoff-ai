import { IS_DESKTOP } from "#/lib/desktop.ts";
import { NO_REPO } from "#/lib/thread-kind.ts";

const LOCAL_PREFIX = "local/";

/**
 * How a thread's repository reads on screen: in the desktop app a local
 * folder is just its name (`local/my-app` → `my-app`); on the web the full
 * `owner/name`.
 */
export const repoLabel = (fullName: string): string => {
  if (fullName === NO_REPO) {
    return "Research (no folder)";
  }
  return IS_DESKTOP && fullName.startsWith(LOCAL_PREFIX)
    ? fullName.slice(LOCAL_PREFIX.length)
    : fullName;
};

/** "Folder" in the desktop app (local folders), else "Repo". */
export const REPO_NOUN = IS_DESKTOP ? "Folder" : "Repo";
