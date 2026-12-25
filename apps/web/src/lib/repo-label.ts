import { IS_DESKTOP } from "#/lib/desktop.ts";
import { NO_REPO } from "#/lib/thread-kind.ts";

const LOCAL_PREFIX = "local/";
const PATH_SEPARATORS = /[\\/]+/u;

/** The last part of a folder path ("C:\\code\\app" -> "app"). */
export const folderTail = (path: string): string => {
  const parts = path.split(PATH_SEPARATORS).filter(Boolean);
  return parts.at(-1) ?? path;
};

interface RepoNames {
  fullName: string;
  kind?: string;
  localPath?: string | null;
  name: string;
}

/**
 * A repository's name on screen. A local folder shows its real name (its
 * path's last part, e.g. "Mon Projet ü 文件"): its `name` is an ASCII
 * identifier ("Mon-Projet") the runtime needs.
 */
export const repositoryLabel = (repo: RepoNames): string => {
  if (repo.kind !== "local") {
    return repo.fullName;
  }
  return repo.localPath ? folderTail(repo.localPath) : repo.name;
};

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

/**
 * `repoLabel`, with local folders shown by their real names when the
 * workspace's repositories are known (`repos`, from the overview).
 */
export const repoLabelWith = (
  fullName: string,
  repos: readonly RepoNames[] | undefined
): string => {
  const repo = repos?.find((row) => row.fullName === fullName);
  return repo?.kind === "local" ? repositoryLabel(repo) : repoLabel(fullName);
};
