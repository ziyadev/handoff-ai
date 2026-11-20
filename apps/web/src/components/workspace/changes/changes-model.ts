import type {
  ChangedFile,
  ChangeStatus,
  DiffSide,
  ReviewComment,
  ReviewCommentState,
} from "#/lib/mock-workspace.ts";

// Pure helpers for the Changes tab: labels, path parts and how review
// comments group into per-line threads (the diff's annotations).

export type DiffStyle = "split" | "unified";

export const statusLetter: Record<ChangeStatus, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
};

export const statusLabel: Record<ChangeStatus, string> = {
  added: "Added",
  modified: "Modified",
  deleted: "Deleted",
};

export const statusTone: Record<ChangeStatus, string> = {
  added: "text-green",
  modified: "text-amber",
  deleted: "text-red",
};

export const commentStateLabel: Record<ReviewCommentState, string> = {
  draft: "Pending",
  sent: "Sent",
  addressed: "Addressed",
  outdated: "Outdated",
};

/** `src/payments/format.ts` → `{ dir: "src/payments/", name: "format.ts" }`. */
export const splitPath = (path: string) => {
  const slash = path.lastIndexOf("/");
  return slash === -1
    ? { dir: "", name: path }
    : { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
};

/** A point in the diff a comment (or the cursor) is anchored to. */
export interface LineAnchor {
  line: number;
  path: string;
  side: DiffSide;
}

/** The comment box being written: a new thread, a reply or an edit. */
export interface ComposerTarget extends LineAnchor {
  /** Set when editing an existing draft. */
  commentId?: string;
  /** Prefilled body (edits). */
  initial?: string;
}

export const anchorKey = ({ side, line }: { line: number; side: DiffSide }) =>
  `${side}:${line}`;

export const sameAnchor = (
  a: LineAnchor | null | undefined,
  b: LineAnchor | null | undefined
) =>
  Boolean(
    a && b && a.path === b.path && a.side === b.side && a.line === b.line
  );

/** One annotation row in a file's diff: the comments on a line (+ an open box). */
export interface ThreadAnnotation {
  comments: ReviewComment[];
  composing: boolean;
  key: string;
}

/** Comments (and an open comment box) of one file, grouped by line and side. */
export const threadsForFile = (
  path: string,
  comments: readonly ReviewComment[],
  composer: ComposerTarget | null
) => {
  const byKey = new Map<
    string,
    { line: number; side: DiffSide; thread: ThreadAnnotation }
  >();
  const ensure = (side: DiffSide, line: number) => {
    const key = anchorKey({ side, line });
    let entry = byKey.get(key);
    if (!entry) {
      entry = { line, side, thread: { key, comments: [], composing: false } };
      byKey.set(key, entry);
    }
    return entry;
  };
  for (const comment of comments) {
    if (comment.path === path) {
      ensure(comment.side, comment.line).thread.comments.push(comment);
    }
  }
  if (composer?.path === path && !composer.commentId) {
    ensure(composer.side, composer.line).thread.composing = true;
  }
  return [...byKey.values()].map(({ line, side, thread }) => ({
    lineNumber: line,
    side,
    metadata: thread,
  }));
};

/** Comments per changed file (every state), for the file list. */
export const commentCounts = (comments: readonly ReviewComment[]) => {
  const counts = new Map<string, number>();
  for (const comment of comments) {
    counts.set(comment.path, (counts.get(comment.path) ?? 0) + 1);
  }
  return counts;
};

/** Default side for a file: deleted files only have the old side. */
export const defaultSide = (file: ChangedFile): DiffSide =>
  file.status === "deleted" ? "deletions" : "additions";

export const plural = (count: number, word: string) =>
  `${count} ${count === 1 ? word : `${word}s`}`;
