import { IS_DESKTOP } from "#/lib/desktop.ts";

const LOCAL_PREFIX = "local/";

/**
 * How a thread's repository reads on screen: in the desktop app a local
 * folder is just its name (`local/my-app` → `my-app`); on the web the full
 * `owner/name`.
 */
export const repoLabel = (fullName: string): string =>
  IS_DESKTOP && fullName.startsWith(LOCAL_PREFIX)
    ? fullName.slice(LOCAL_PREFIX.length)
    : fullName;

/** "Folder" in the desktop app (local folders), else "Repo". */
export const REPO_NOUN = IS_DESKTOP ? "Folder" : "Repo";
