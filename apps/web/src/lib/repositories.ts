import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { formatDateValue } from "#/lib/format-date.ts";
import { repoLabelWith } from "#/lib/repo-label.ts";

// Repositories: GitHub repos (via the Handoff GitHub App) that agents may
// check out in their sandboxes. Everything lives in Convex
// (api.repositories.*, api.githubApp.*): the overview is a reactive query,
// connecting GitHub is a full-page redirect to GitHub's install screen, and
// the rest are mutations / actions.

/** Installations, saved repositories and the viewer's permissions. */
export const repositoriesOverviewQuery = convexQuery(
  api.repositories.overview,
  {}
);

export type RepositoriesOverview = NonNullable<
  FunctionReturnType<typeof api.repositories.overview>
>;
export type Repository = RepositoriesOverview["repositories"][number];

const NO_REPOSITORIES: readonly Repository[] = [];

/**
 * `repoLabel` for a thread's `repoFullName`, showing a local folder by its
 * real name ("Mon Projet ü 文件", not its "Mon-Projet" identifier).
 */
export const useRepoLabel = (): ((fullName: string) => string) => {
  const { data } = useQuery(repositoriesOverviewQuery);
  const repos = data?.repositories ?? NO_REPOSITORIES;
  return useCallback((fullName) => repoLabelWith(fullName, repos), [repos]);
};
export type GithubInstallation = RepositoriesOverview["installations"][number];
export type AvailableAccount = FunctionReturnType<
  typeof api.githubApp.listAvailable
>["accounts"][number];
export type AvailableRepo = AvailableAccount["repos"][number];
export type SandboxSize = Repository["sandboxSize"];
export type RepositorySecret = Repository["secrets"][number];
export type RepoSetup = Repository["setup"];
export type SetupState = RepoSetup["state"];
export type PrepStep = NonNullable<RepoSetup["step"]>;
export type PrepRun = FunctionReturnType<typeof api.repoPrep.history>[number];

/** The last 10 sandbox preparations of a repository, newest first. */
export const prepHistoryQuery = (repositoryId: Repository["_id"]) =>
  convexQuery(api.repoPrep.history, { repositoryId });

export const setupStateInfo: Record<
  SetupState,
  { label: string; variant: "default" | "green" | "amber" | "red" }
> = {
  ready: { label: "Sandbox ready", variant: "green" },
  building: { label: "Building", variant: "amber" },
  outdated: { label: "Out of date", variant: "amber" },
  failed: { label: "Build failed", variant: "red" },
  "needs-setup": { label: "Not prepared", variant: "default" },
};

export const prepSteps: readonly PrepStep[] = [
  "starting",
  "cloning",
  "installing",
  "snapshotting",
];

export const prepStepLabel: Record<PrepStep, string> = {
  starting: "Starting",
  cloning: "Cloning",
  installing: "Installing",
  snapshotting: "Snapshotting",
};

const KB = 1024;
const MB = KB * KB;
const GB = MB * KB;

/** 512 KB, 84.2 MB, 1.3 GB. */
export const formatBytes = (bytes: number) => {
  if (bytes >= GB) {
    return `${(bytes / GB).toFixed(1)} GB`;
  }
  if (bytes >= MB) {
    return `${(bytes / MB).toFixed(1)} MB`;
  }
  return `${Math.max(Math.round(bytes / KB), 1)} KB`;
};

const SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

/** 45s, 3m 12s. */
export const formatDuration = (ms: number) => {
  const seconds = Math.round(ms / SECOND);
  if (seconds < SECONDS_PER_MINUTE) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  return `${minutes}m ${seconds % SECONDS_PER_MINUTE}s`;
};

const SHORT_SHA = 7;
export const shortSha = (sha: string) => sha.slice(0, SHORT_SHA);

/** Most repositories one `addRepositories` call accepts. */
export const MAX_REPOS_PER_ADD = 50;

/** Secret limits, mirrored from the backend (it re-checks and has the final say). */
export const MAX_SECRET_VALUE_LENGTH = 16_384;
const MAX_SECRET_NAME_LENGTH = 64;
const SECRET_NAME = /^[A-Z_][A-Z0-9_]*$/u;

/** Why a secret name is invalid, or null. Reserved names are left to the server. */
export const secretNameProblem = (name: string): string | null => {
  if (!name) {
    return "Enter a name.";
  }
  if (name.length > MAX_SECRET_NAME_LENGTH) {
    return `Names can be at most ${MAX_SECRET_NAME_LENGTH} characters.`;
  }
  if (!SECRET_NAME.test(name)) {
    return "Use UPPER_SNAKE_CASE: letters, digits and underscores, not starting with a digit.";
  }
  return null;
};

export const sandboxSizeInfo: Record<
  SandboxSize,
  { description: string; label: string }
> = {
  small: { label: "Small", description: "Docs, scripts and small services." },
  medium: { label: "Medium", description: "Most web apps and APIs." },
  large: {
    label: "Large",
    description: "Monorepos, native builds and heavy test suites.",
  },
};

export const sandboxSizes: readonly SandboxSize[] = [
  "small",
  "medium",
  "large",
];

/** The backend's `ConvexError` message, or `fallback` for anything else. */
export const errorMessage = (error: unknown, fallback: string): string => {
  if (!(error instanceof ConvexError)) {
    return fallback;
  }
  if (typeof error.data === "string") {
    return error.data;
  }
  const message = (error.data as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : fallback;
};

/**
 * Starts the GitHub App install: asks the backend for the install URL, then
 * leaves the app for GitHub. GitHub sends the user back to
 * `/settings/connections?github=…`. `pending` stays true while the page unloads.
 */
export const useStartGithubInstall = () => {
  const startInstall = useAction(api.githubApp.startInstall);
  const [pending, setPending] = useState(false);
  const start = useCallback(async () => {
    setPending(true);
    try {
      const { external, url } = await startInstall({});
      if (external) {
        // The desktop shell hands new windows to the system browser.
        window.open(url, "_blank", "noopener,noreferrer");
        setPending(false);
        return;
      }
      window.location.assign(url);
    } catch (error) {
      setPending(false);
      toast.error(
        errorMessage(error, "Couldn't start connecting GitHub. Try again.")
      );
    }
  }, [startInstall]);
  return { start, pending };
};

/**
 * Re-reads the saved repositories' GitHub metadata (last push, default
 * branch, ...) when the page opens and whenever `repoId` (the open sheet)
 * changes. Throttled server-side; the overview query updates reactively.
 */
export const useRefreshRepositories = (repoId: string | undefined) => {
  const refresh = useAction(api.githubApp.refreshRepositories);
  useEffect(() => {
    // `repoId` is the trigger: opening a repository re-checks GitHub.
    if (repoId === "") {
      return;
    }
    refresh({}).catch(() => {
      // Best-effort: the page keeps showing the last known metadata.
    });
  }, [refresh, repoId]);
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;

export const formatDate = (epoch: number) =>
  formatDateValue(epoch, { withYear: true });

/** "just now", "5m ago", "3h ago", "12d ago", then a date. */
export const formatAgo = (epoch: number, now = Date.now()) => {
  const delta = Math.max(now - epoch, 0);
  if (delta < MINUTE) {
    return "just now";
  }
  if (delta < HOUR) {
    return `${Math.floor(delta / MINUTE)}m ago`;
  }
  if (delta < DAY) {
    return `${Math.floor(delta / HOUR)}h ago`;
  }
  if (delta < MONTH) {
    return `${Math.floor(delta / DAY)}d ago`;
  }
  return `on ${formatDate(epoch)}`;
};
