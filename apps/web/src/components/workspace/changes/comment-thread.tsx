import { cn } from "cn";
import { CheckIcon, PencilIcon, Trash2Icon } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { ThreadAnnotation } from "#/components/workspace/changes/changes-model.ts";
import { commentStateLabel } from "#/components/workspace/changes/changes-model.ts";
import { CommentComposer } from "#/components/workspace/changes/comment-composer.tsx";
import type { ReviewComment } from "#/lib/mock-workspace.ts";
import { isViewerComment } from "#/lib/mock-workspace.ts";
import { useParticipant } from "#/lib/viewer.ts";

// One review thread under a diff line: comments from humans and agents in one
// place, the viewer's pending drafts (brand-line border, editable) and the
// reply/comment box. Rendered into the diff's light-DOM annotation slot, so
// it resets the code view's mono, `white-space: pre` typography.

export interface CommentThreadActions {
  onCancel: () => void;
  onDelete: (commentId: string) => void;
  onEdit: (comment: ReviewComment) => void;
  onReply: () => void;
  onSubmit: (body: string) => void;
}

const IconAction = ({
  children,
  label,
  onClick,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        className="text-fg-3 hover:text-foreground"
        onClick={onClick}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        {children}
      </Button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

const StateBadge = ({ comment }: { comment: ReviewComment }) => {
  const own = isViewerComment(comment);
  switch (comment.state) {
    case "draft":
      return <Badge variant="brand">{commentStateLabel.draft}</Badge>;
    case "addressed":
      return (
        <Badge variant="green">
          <CheckIcon strokeWidth={2.2} />
          {commentStateLabel.addressed}
        </Badge>
      );
    case "outdated":
      return <Badge>{commentStateLabel.outdated}</Badge>;
    default:
      return own ? <Badge>{commentStateLabel.sent}</Badge> : null;
  }
};

interface CommentItemProps {
  actions: CommentThreadActions;
  comment: ReviewComment;
  /** Interactive controls are hidden while a box is open elsewhere in the thread. */
  editable: boolean;
}

const CommentItem = ({ actions, comment, editable }: CommentItemProps) => {
  const author = useParticipant(comment.authorId);
  const isAgent = author?.kind !== undefined && author.kind !== "human";
  const draft = comment.state === "draft";
  const { onDelete: deleteComment, onEdit: editComment } = actions;
  const onEdit = useCallback(
    () => editComment(comment),
    [editComment, comment]
  );
  const onDelete = useCallback(
    () => deleteComment(comment.id),
    [deleteComment, comment.id]
  );
  return (
    <article
      aria-label={`Comment by ${author?.name ?? "Unknown"}`}
      className="group/comment flex gap-2.5 px-3 py-2.5"
    >
      <ParticipantAvatar className="mt-px" participant={author} size={20} />
      <div className="min-w-0 flex-1">
        <header className="flex min-h-5 flex-wrap items-center gap-x-1.5 gap-y-1">
          <span className="text-sm font-semibold">
            {author?.name ?? "Unknown"}
          </span>
          {isAgent ? <span className="text-fg-3 text-xs">agent</span> : null}
          <time className="text-fg-3 text-xs tabular-nums">
            {comment.createdAt}
          </time>
          <StateBadge comment={comment} />
          {draft && editable && isViewerComment(comment) ? (
            <span className="ml-auto flex items-center opacity-0 transition-opacity group-focus-within/comment:opacity-100 group-hover/comment:opacity-100 max-sm:opacity-100">
              <IconAction label="Edit comment" onClick={onEdit}>
                <PencilIcon strokeWidth={1.8} />
              </IconAction>
              <IconAction label="Delete comment" onClick={onDelete}>
                <Trash2Icon strokeWidth={1.8} />
              </IconAction>
            </span>
          ) : null}
        </header>
        <p
          className={cn(
            "mt-0.5 text-base leading-[1.55] [overflow-wrap:anywhere] whitespace-pre-wrap",
            comment.state === "outdated" && "text-fg-3"
          )}
        >
          {comment.body}
        </p>
      </div>
    </article>
  );
};

interface CommentThreadProps {
  actions: CommentThreadActions;
  /** Id of the draft being edited in place, if it's in this thread. */
  editingId?: string;
  /** Editing body to prefill. */
  editingInitial?: string;
  /** Render the comment box inline (desktop) instead of in a bottom sheet. */
  inlineComposer: boolean;
  thread: ThreadAnnotation;
}

export const CommentThread = ({
  actions,
  editingId,
  editingInitial,
  inlineComposer,
  thread,
}: CommentThreadProps) => {
  const hasDraft = thread.comments.some((comment) => comment.state === "draft");
  const busy = thread.composing || editingId !== undefined;
  const isNew = thread.comments.length === 0;
  const showComposer = thread.composing && inlineComposer;
  return (
    <div
      className="text-foreground px-3 py-2 font-sans text-base leading-normal font-normal whitespace-normal"
      data-comment-thread=""
    >
      <section
        aria-label="Review thread"
        className={cn(
          "bg-background max-w-[760px] overflow-hidden rounded-lg border",
          hasDraft && "border-brand-line",
          isNew && "border-0 bg-transparent"
        )}
      >
        {thread.comments.length > 0 ? (
          <div className="divide-divider divide-y">
            {thread.comments.map((comment) =>
              comment.id === editingId && inlineComposer ? (
                <div className="p-2" key={comment.id}>
                  <CommentComposer
                    initial={editingInitial}
                    onCancel={actions.onCancel}
                    onSubmit={actions.onSubmit}
                    submitLabel="Save"
                  />
                </div>
              ) : (
                <CommentItem
                  actions={actions}
                  comment={comment}
                  editable={!busy}
                  key={comment.id}
                />
              )
            )}
          </div>
        ) : null}
        {showComposer ? (
          <div className={cn(!isNew && "border-divider border-t p-2")}>
            <CommentComposer
              onCancel={actions.onCancel}
              onSubmit={actions.onSubmit}
              placeholder={isNew ? "Leave a comment" : "Reply"}
              submitLabel={isNew ? "Add comment" : "Reply"}
            />
          </div>
        ) : null}
        {busy || isNew ? null : (
          <div className="border-divider border-t px-3 py-2">
            <button
              className="text-fg-3 hover:border-border-strong hover:text-fg-2 flex h-7.5 w-full items-center rounded-md border px-2.5 text-left text-sm transition-colors"
              onClick={actions.onReply}
              type="button"
            >
              Reply…
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
