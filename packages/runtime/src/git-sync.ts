/**
 * Git around a worker's turns, run by the runtime with the git token (never
 * by the agent): `syncCommand` fetches the base branch, the work branch and
 * any extra refs before a turn; `reconcileCommand` brings the local work
 * branch together with the remote one without ever dropping local commits;
 * `pushWithRecovery` pushes at the end of a turn and, when the push is
 * rejected, merges the remote branch in and pushes once more. Never a force
 * push: histories are reunited by merge. Pure command builders and parsers
 * plus one orchestration helper over an injected `run`, so tests can script
 * it. The scripts take refs as positional args, never in the script text.
 */

import { AGENT_HOME, gitAuthEnv, WORKDIR } from "./repo-prep-spec.ts";
import type { RunRepo } from "./run-spec.ts";
import {
  LAST_PUSHED_REF_PREFIX,
  pushCommand,
  trackingRefspec,
} from "./run-spec.ts";

/** Whole sync (fetches, deepen, unshallow). */
export const SYNC_TIMEOUT_MS = 4 * 60 * 1000;
export const RECONCILE_TIMEOUT_MS = 60 * 1000;
export const PUSH_TIMEOUT_MS = 3 * 60 * 1000;

/** History fetched per ref; deepened once by `DEEPEN` when too short. */
const FETCH_DEPTH = 200;
const DEEPEN = 500;
const MAX_CONFLICTS = 10;
const MAX_LISTED_REFS = 10;

export interface GitRunResult {
  exitCode: number;
  stderr: string;
  stdout: string;
  timedOut: boolean;
}

/** Runs one command in the sandbox (`runWithTimeout` in production). */
export type GitRun = (
  cmd: string[],
  options: { env: Record<string, string>; timeoutMs: number }
) => Promise<GitRunResult>;

// --- Sync --------------------------------------------------------------------

/**
 * Fetches before a turn (needs `gitAuthEnv`). `$1` = base branch, `$2` =
 * work branch, then a source ref and its tracking ref per extra ref. Prints `base=ok|
 * failed`, `work=failed` (only when the fetch failed for another reason
 * than a missing branch), `remote=<sha>|none`, `miss=<ref>` per extra ref
 * that could not be fetched, `mergebase=ok|missing` (deepened, then
 * unshallowed, when missing), `behind=<n>`, `basehead=<sha>` and
 * `fetched=<short names>`. Exits 0 unless the work tree is missing.
 */
export const syncCommand = (
  repo: RunRepo,
  fetchRefs: readonly string[] = repo.fetchRefs ?? []
): string[] => {
  const extra = fetchRefs.flatMap((ref) => {
    const spec = trackingRefspec(ref);
    // Pairs of args: source ref, tracking ref ("" = unsupported: a miss).
    return spec ? [spec.src, spec.dst] : [ref, ""];
  });
  return [
    "sh",
    "-c",
    [
      `cd ${WORKDIR} || exit 90`,
      'base="$1"; work="$2"; shift 2',
      `fetch() { git fetch -q --no-tags --depth=${FETCH_DEPTH} origin "$@"; }`,
      'if fetch "+refs/heads/$base:refs/remotes/origin/$base" 2>/dev/null; then echo "base=ok"; else echo "base=failed"; fi',
      'if ! err=$(fetch "+refs/heads/$work:refs/remotes/origin/$work" 2>&1); then',
      '  case "$err" in',
      '    *"couldn\'t find remote ref"*) git update-ref -d "refs/remotes/origin/$work" 2>/dev/null ;;',
      '    *) echo "work=failed" ;;',
      "  esac",
      "fi",
      'if remote=$(git rev-parse -q --verify "refs/remotes/origin/$work^{commit}"); then echo "remote=$remote"; else remote=""; echo "remote=none"; fi',
      'fetched=""',
      'while [ "$#" -ge 2 ]; do',
      '  src="$1"; dst="$2"; shift 2',
      '  if [ -n "$dst" ] && fetch "+$src:$dst" 2>/dev/null; then',
      `    for ref in $(git for-each-ref --format='%(refname:short)' "$dst"); do`,
      '      if [ "$ref" != "origin/$work" ]; then fetched="$fetched,$ref"; fi',
      "    done",
      '  else echo "miss=$src"; fi',
      "done",
      'mb() { git merge-base HEAD "refs/remotes/origin/$base" >/dev/null 2>&1; }',
      'if git rev-parse -q --verify "refs/remotes/origin/$base" >/dev/null && ! mb; then',
      `  git fetch -q --no-tags --deepen=${DEEPEN} origin "+refs/heads/$base:refs/remotes/origin/$base" 2>/dev/null`,
      `  if [ -n "$remote" ]; then git fetch -q --no-tags --deepen=${DEEPEN} origin "+refs/heads/$work:refs/remotes/origin/$work" 2>/dev/null; fi`,
      '  if ! mb && [ "$(git rev-parse --is-shallow-repository)" = true ]; then git fetch -q --no-tags --unshallow origin "+refs/heads/$base:refs/remotes/origin/$base" 2>/dev/null; fi',
      "fi",
      'if mb; then echo "mergebase=ok"; echo "behind=$(git rev-list --count "HEAD..refs/remotes/origin/$base")"; else echo "mergebase=missing"; fi',
      'if b=$(git rev-parse -q --verify "refs/remotes/origin/$base^{commit}"); then echo "basehead=$b"; fi',
      'echo "fetched=$fetched"',
      "exit 0",
    ].join("\n"),
    "sync",
    repo.branch,
    repo.workBranch,
    ...extra,
  ];
};

export interface SyncState {
  /** The base branch fetch worked. */
  baseFetched: boolean;
  /** Head of `origin/<base>` after the fetch. */
  baseHead?: string;
  /** Commits on `origin/<base>` that HEAD lacks (when the merge base is known). */
  behind?: number;
  /** Short names of the extra refs now present (`origin/pr/84`, ...). */
  fetched: string[];
  mergeBase: "ok" | "missing";
  /** Extra refs that could not be fetched. */
  missing: string[];
  /** Head of `origin/<work>`; absent = no remote work branch. */
  remoteHead?: string;
  /** The work branch fetch failed (network, auth), not just missing. */
  workFetchFailed: boolean;
}

const SHA = /^[0-9a-f]{40,64}$/u;

const outputFields = (
  stdout: string
): { fields: Map<string, string>; lists: Map<string, string[]> } => {
  const fields = new Map<string, string>();
  const lists = new Map<string, string[]>();
  for (const line of stdout.split("\n")) {
    const at = line.indexOf("=");
    if (at <= 0) {
      continue;
    }
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    fields.set(key, value);
    lists.set(key, [...(lists.get(key) ?? []), value]);
  }
  return { fields, lists };
};

/** Parses `syncCommand` output. */
export const parseSyncOutput = (stdout: string): SyncState => {
  const { fields, lists } = outputFields(stdout);
  const remote = fields.get("remote") ?? "";
  const baseHead = fields.get("basehead") ?? "";
  const behind = Number.parseInt(fields.get("behind") ?? "", 10);
  const fetched = (fields.get("fetched") ?? "")
    .split(",")
    .map((ref) => ref.trim())
    .filter((ref) => ref.length > 0);
  return {
    baseFetched: fields.get("base") === "ok",
    workFetchFailed: fields.get("work") === "failed",
    ...(SHA.test(remote) ? { remoteHead: remote } : {}),
    ...(SHA.test(baseHead) ? { baseHead } : {}),
    mergeBase: fields.get("mergebase") === "ok" ? "ok" : "missing",
    ...(Number.isFinite(behind) && behind >= 0 ? { behind } : {}),
    fetched,
    missing: (lists.get("miss") ?? []).filter((ref) => ref.length > 0),
  };
};

// --- Reconcile ---------------------------------------------------------------

export type ReconcileStateName =
  /** HEAD already contains `origin/<work>`. */
  | "ahead"
  | "equal"
  /** No remote work branch. */
  | "new"
  | "fast-forwarded"
  | "merged"
  /** Merging conflicted: aborted, local commits untouched. */
  | "diverged"
  /** A merge or rebase is in progress: left alone. */
  | "busy"
  | "unknown";

export interface ReconcileState {
  /** `diverged` only: the conflicting paths (<= 10). */
  conflicts: string[];
  head?: string;
  /**
   * `merged` only: the remote head is what this sandbox last pushed (or an
   * ancestor of it) and the sandbox rewrote it (rebase, amend); the merge
   * kept the local tree.
   */
  rewritten: boolean;
  state: ReconcileStateName;
}

/**
 * Brings the local work branch together with `origin/<work>` (no network;
 * run after a fetch). `$1` = work branch, `$2` = commit message for
 * uncommitted tracked changes. Remote absent, equal or behind HEAD:
 * nothing. HEAD behind: fast-forward. Diverged: commit a dirty tree, then
 * merge. When the remote head is the commit this sandbox last pushed
 * (`LAST_PUSHED_REF_PREFIX`, set only by a successful push) or an ancestor
 * of it, every remote commit came through this sandbox and was since
 * rewritten (rebase, amend): `merge -s ours` records them as merged and
 * keeps the local tree, which is what a force push would publish, without
 * losing history. Anything else (a person's or another worker's commit on
 * top, even one the sandbox fetched or checked out before) gets a normal
 * merge; a conflict is aborted (`state=diverged` plus `conflict=<path>`
 * lines).
 * Local commits stay in every case. Prints `state=`, `rewritten=`, `head=`.
 */
export const reconcileCommand = (repo: RunRepo, message: string): string[] => [
  "sh",
  "-c",
  [
    `cd ${WORKDIR} || exit 90`,
    'remote="refs/remotes/origin/$1"',
    "git_dir=$(git rev-parse --git-dir) || exit 93",
    'if [ -d "$git_dir/rebase-merge" ] || [ -d "$git_dir/rebase-apply" ] || [ -f "$git_dir/MERGE_HEAD" ]; then echo "state=busy"; exit 0; fi',
    'done_with() { echo "state=$1"; echo "rewritten=$2"; echo "head=$(git rev-parse HEAD)"; exit 0; }',
    'r=$(git rev-parse -q --verify "$remote^{commit}") || done_with new no',
    "h=$(git rev-parse HEAD) || exit 93",
    'if [ "$r" = "$h" ]; then done_with equal no; fi',
    'if git merge-base --is-ancestor "$r" HEAD; then done_with ahead no; fi',
    'if git merge-base --is-ancestor HEAD "$r" && git merge -q --ff-only "$r" >/dev/null 2>&1; then done_with fast-forwarded no; fi',
    'if ! git diff --quiet HEAD -- 2>/dev/null; then git add -u && git -c core.hooksPath=/dev/null commit -q --no-verify -m "$2" || exit 92; fi',
    'if git merge-base --is-ancestor HEAD "$r" && git merge -q --ff-only "$r" >/dev/null 2>&1; then done_with fast-forwarded no; fi',
    `if p=$(git rev-parse -q --verify "${LAST_PUSHED_REF_PREFIX}$1^{commit}") && git merge-base --is-ancestor "$r" "$p" 2>/dev/null; then`,
    '  git -c core.hooksPath=/dev/null merge -q --no-verify -s ours -m "Merge origin/$1, keeping the rewritten history of this branch" "$r" >/dev/null || exit 94',
    "  done_with merged yes",
    "fi",
    'if git -c core.hooksPath=/dev/null merge -q --no-verify --no-edit "$r" >/dev/null 2>&1; then done_with merged no; fi',
    `git -c core.quotePath=false diff --name-only --diff-filter=U | head -n ${MAX_CONFLICTS} | sed 's/^/conflict=/'`,
    "git merge --abort >/dev/null 2>&1",
    "done_with diverged no",
  ].join("\n"),
  "reconcile",
  repo.workBranch,
  message,
];

const RECONCILE_STATES: readonly ReconcileStateName[] = [
  "ahead",
  "equal",
  "new",
  "fast-forwarded",
  "merged",
  "diverged",
  "busy",
];

const isReconcileState = (value: string): value is ReconcileStateName =>
  (RECONCILE_STATES as readonly string[]).includes(value);

/** Parses `reconcileCommand` output. */
export const parseReconcileOutput = (stdout: string): ReconcileState => {
  const { fields, lists } = outputFields(stdout);
  const state = fields.get("state") ?? "";
  const head = fields.get("head") ?? "";
  return {
    state: isReconcileState(state) ? state : "unknown",
    rewritten: fields.get("rewritten") === "yes",
    conflicts: (lists.get("conflict") ?? []).slice(0, MAX_CONFLICTS),
    ...(SHA.test(head) ? { head } : {}),
  };
};

// --- Push --------------------------------------------------------------------

export type PushErrorCode =
  | "rejected"
  | "diverged"
  | "protected"
  | "auth"
  | "timeout"
  | "no_token"
  | "unknown";

const PROTECTED =
  /GH006|GH013|protected branch|pre-receive hook declined|repository rule violations/iu;
const AUTH =
  /\b40[13]\b|authentication failed|permission denied|permission to \S+ denied|could not read username|invalid username or password|bad credentials/iu;
const TIMEOUT = /timed out|timeout|operation too slow/iu;
const REJECTED =
  /non-fast-forward|fetch first|\[rejected\]|updates were rejected|stale info/iu;

/** Why `git push` failed, from its stderr. */
export const classifyPushError = (
  stderr: string
): "rejected" | "protected" | "auth" | "timeout" | "unknown" => {
  if (PROTECTED.test(stderr)) {
    return "protected";
  }
  if (AUTH.test(stderr)) {
    return "auth";
  }
  if (TIMEOUT.test(stderr)) {
    return "timeout";
  }
  if (REJECTED.test(stderr)) {
    return "rejected";
  }
  return "unknown";
};

export interface PushOutcome {
  /** `failed` only. */
  code?: PushErrorCode;
  /** HEAD after a recovery merge (the commit that was pushed). */
  head?: string;
  /** The sandbox rewrote pushed commits; a merge made them pushable. */
  historyRewritten: boolean;
  /** `failed` only: written for the orchestrator (scrub before sending). */
  message?: string;
  pushState: "pushed" | "failed";
  /** The recovery merged or fast-forwarded commits from the remote. */
  tookRemote?: boolean;
}

const KEPT = "Nothing was pushed; the commits are still in the sandbox.";

const lastLine = (stderr: string): string =>
  stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .at(-1) ?? "";

const gitSaid = (stderr: string): string => {
  const line = lastLine(stderr);
  return line ? ` Git said: ${line}` : "";
};

/** The `failed` message for a push error code. */
export const pushFailureMessage = (
  code: PushErrorCode,
  repo: RunRepo,
  detail: { conflicts?: readonly string[]; exitCode?: number; stderr?: string }
): string => {
  const stderr = detail.stderr ?? "";
  switch (code) {
    case "diverged": {
      const files =
        detail.conflicts && detail.conflicts.length > 0
          ? ` (${detail.conflicts.join(", ")})`
          : "";
      return `git push was rejected: the remote branch ${repo.workBranch} has commits this sandbox did not have, and merging them conflicted${files}. ${KEPT}`;
    }
    case "rejected":
      return `git push was rejected: ${repo.workBranch} moved on the remote and the runtime could not bring the sandbox up to date with it. ${KEPT}${gitSaid(stderr)}`;
    case "protected":
      return `git push was refused: ${repo.workBranch} is protected on GitHub (or a server hook declined it). ${KEPT}${gitSaid(stderr)}`;
    case "auth":
      return `git push was refused: the GitHub token was rejected or has no write access to ${repo.fullName}. ${KEPT}${gitSaid(stderr)}`;
    case "timeout":
      return `git push timed out. ${KEPT}`;
    case "no_token":
      return "Changes were committed in the sandbox but not pushed (no git token).";
    default:
      return `git push failed (exit ${detail.exitCode ?? "?"}). ${KEPT}${gitSaid(stderr)}`;
  }
};

const pushFailed = (
  code: PushErrorCode,
  repo: RunRepo,
  detail: { conflicts?: readonly string[]; exitCode?: number; stderr?: string }
): PushOutcome => ({
  pushState: "failed",
  code,
  message: pushFailureMessage(code, repo, detail),
  historyRewritten: false,
});

const attemptPush = async (
  run: GitRun,
  repo: RunRepo,
  env: Record<string, string>
): Promise<
  | { ok: true }
  | { ok: false; code: PushErrorCode; exitCode: number; stderr: string }
> => {
  const push = await run(pushCommand(repo), {
    env,
    timeoutMs: PUSH_TIMEOUT_MS,
  });
  if (push.timedOut) {
    return { ok: false, code: "timeout", exitCode: -1, stderr: "" };
  }
  if (push.exitCode === 0) {
    return { ok: true };
  }
  return {
    ok: false,
    code: classifyPushError(push.stderr),
    exitCode: push.exitCode,
    stderr: push.stderr,
  };
};

/**
 * Pushes HEAD to the work branch (never forced). Rejected as
 * non-fast-forward: fetch, reconcile (merge the remote in, see
 * `reconcileCommand`) and push once more; a conflicting merge stops with
 * `diverged`. At most two push attempts. Never throws for a git failure.
 */
export const pushWithRecovery = async (
  run: GitRun,
  repo: RunRepo,
  token: string,
  options: { fallbackMessage?: string } = {}
): Promise<PushOutcome> => {
  const env = gitAuthEnv(token);
  const first = await attemptPush(run, repo, env);
  if (first.ok) {
    return { pushState: "pushed", historyRewritten: false };
  }
  if (first.code !== "rejected") {
    return pushFailed(first.code, repo, first);
  }
  const sync = await run(syncCommand(repo, []), {
    env,
    timeoutMs: SYNC_TIMEOUT_MS,
  });
  if (sync.timedOut || sync.exitCode !== 0) {
    return pushFailed("rejected", repo, first);
  }
  const reconcile = await run(
    reconcileCommand(repo, options.fallbackMessage ?? "Uncommitted changes"),
    { env: { HOME: AGENT_HOME }, timeoutMs: RECONCILE_TIMEOUT_MS }
  );
  const reconciled = parseReconcileOutput(reconcile.stdout);
  if (reconciled.state === "diverged") {
    return pushFailed("diverged", repo, { conflicts: reconciled.conflicts });
  }
  if (
    reconcile.timedOut ||
    reconcile.exitCode !== 0 ||
    reconciled.state === "unknown" ||
    reconciled.state === "busy"
  ) {
    return pushFailed("rejected", repo, first);
  }
  const second = await attemptPush(run, repo, env);
  if (!second.ok) {
    return pushFailed(second.code, repo, second);
  }
  const tookRemote =
    reconciled.state === "merged" || reconciled.state === "fast-forwarded";
  return {
    pushState: "pushed",
    historyRewritten: reconciled.state === "merged" && reconciled.rewritten,
    ...(tookRemote ? { tookRemote } : {}),
    ...(reconciled.head ? { head: reconciled.head } : {}),
  };
};

// --- Prompt line ---------------------------------------------------------------

/** What the previous push left for the next turn's prompt. */
export interface GitNotice {
  /** The last push failed with this code. */
  pushFailed?: PushErrorCode;
  /** The last push converted a rebase (or amend) into a merge. */
  rewritten?: boolean;
}

/** The notice a push outcome leaves for the next turn; undefined = none. */
export const noticeAfterPush = (
  outcome: Pick<PushOutcome, "code" | "historyRewritten" | "pushState">
): GitNotice | undefined => {
  if (outcome.pushState === "failed") {
    return { pushFailed: outcome.code ?? "unknown" };
  }
  return outcome.historyRewritten ? { rewritten: true } : undefined;
};

const PUSH_REASONS: Record<PushErrorCode, string> = {
  rejected: "the remote branch moved and could not be merged in",
  diverged:
    "the remote branch has commits that conflict with yours; run `git merge origin/<work>`, resolve the conflicts and commit (never rebase)",
  protected: "the branch is protected on GitHub",
  auth: "the GitHub token was refused",
  timeout: "the push timed out",
  no_token: "there is no git token for this repository",
  unknown: "git push failed",
};

const REWRITTEN_NOTE =
  "Your rebase was converted to a merge so it could be pushed. Never rebase, amend or force-push here.";

const listRefs = (refs: readonly string[]): string => {
  const shown = refs.slice(0, MAX_LISTED_REFS).map((ref) => `\`${ref}\``);
  const more = refs.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
};

export interface SyncLineInput {
  /** Say how far behind the base is (its head moved since last told). */
  announceBehind: boolean;
  previous?: GitNotice;
  reconcile?: ReconcileState;
  repo: Pick<RunRepo, "branch" | "workBranch">;
  sync?: SyncState;
}

const syncParts = (
  sync: SyncState,
  repo: SyncLineInput["repo"],
  announceBehind: boolean
): string[] => {
  const parts: string[] = [];
  const behind = sync.behind ?? 0;
  if (announceBehind && behind > 0) {
    const commits = behind === 1 ? "1 new commit" : `${behind} new commits`;
    parts.push(
      `\`origin/${repo.branch}\` has ${commits} since your branch's merge base.`
    );
  }
  if (!sync.baseFetched) {
    parts.push(`Could not fetch \`origin/${repo.branch}\`; it may be stale.`);
  }
  if (sync.fetched.length > 0) {
    parts.push(`Available: ${listRefs(sync.fetched)}.`);
  }
  if (sync.missing.length > 0) {
    parts.push(`Could not fetch: ${listRefs(sync.missing)}.`);
  }
  if (announceBehind && behind > 0) {
    parts.push(
      `To take in ${repo.branch}, run \`git merge origin/${repo.branch}\` (never rebase).`
    );
  }
  return parts;
};

const reconcileParts = (
  reconcile: ReconcileState,
  repo: SyncLineInput["repo"]
): string[] => {
  if (reconcile.state === "merged" && reconcile.rewritten) {
    return [REWRITTEN_NOTE];
  }
  if (reconcile.state === "merged" || reconcile.state === "fast-forwarded") {
    return ["Your branch now includes commits pushed to it from outside."];
  }
  if (reconcile.state === "diverged") {
    const files =
      reconcile.conflicts.length > 0
        ? ` (${reconcile.conflicts.join(", ")})`
        : "";
    return [
      `\`origin/${repo.workBranch}\` has commits that conflict with yours${files}; run \`git merge origin/${repo.workBranch}\`, resolve the conflicts and commit (never rebase).`,
    ];
  }
  return [];
};

const previousParts = (
  previous: GitNotice,
  reconcile: ReconcileState | undefined,
  repo: SyncLineInput["repo"]
): string[] => {
  const parts: string[] = [];
  const divergedNow = reconcile?.state === "diverged";
  if (
    previous.pushFailed &&
    !(divergedNow && previous.pushFailed === "diverged")
  ) {
    const reason = PUSH_REASONS[previous.pushFailed].replace(
      "<work>",
      repo.workBranch
    );
    parts.push(`Your last turn's commits were not pushed: ${reason}.`);
  }
  const rewrittenNow = reconcile?.state === "merged" && reconcile.rewritten;
  if (previous.rewritten && !rewrittenNow) {
    parts.push(REWRITTEN_NOTE);
  }
  return parts;
};

/**
 * One line for the front of the turn's prompt about what the pre-turn sync
 * did; "" when nothing happened and nothing extra was fetched.
 */
export const syncPromptLine = (input: SyncLineInput): string => {
  const { repo, sync, reconcile, previous } = input;
  const parts = [
    ...(sync ? syncParts(sync, repo, input.announceBehind) : []),
    ...(reconcile ? reconcileParts(reconcile, repo) : []),
    ...(previous ? previousParts(previous, reconcile, repo) : []),
  ];
  return parts.length > 0 ? `Git sync: ${parts.join(" ")}` : "";
};
