import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { AskForm } from "#/components/ask/ask-form.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Dialog, DialogContent, DialogTitle } from "#/components/ui/dialog.tsx";
import type { FormAnswer, FormQuestion } from "#/lib/ask-form.ts";
import { questionCount } from "#/lib/ask-form.ts";
import type {
  Activity,
  MessageActivity,
  Participant,
} from "#/lib/thread-types.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// Where an agent's form is answered: docked above the composer of the task
// or Home chat it was asked in (the newest open form), or from an Inbox /
// Home "Needs you" row in a small dialog. Answers go to askForms.answerAsk.

/** Sends a form's answers; false (with a toast) when it failed. */
export const useAnswerForm = (
  threadId: Id<"threads"> | undefined,
  activityId: string | undefined
) => {
  const answer = useMutation(api.askForms.answerAsk);
  return useCallback(
    async (answers: FormAnswer[]): Promise<boolean> => {
      if (!(threadId && activityId)) {
        return false;
      }
      try {
        await answer({
          threadId,
          activityId: activityId as Id<"threadActivities">,
          answers,
        });
        return true;
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't send your answers."));
        return false;
      }
    },
    [activityId, answer, threadId]
  );
};

type FormMessage = MessageActivity & {
  ask: NonNullable<MessageActivity["ask"]> & { questions: FormQuestion[] };
};

const isOpenForm = (item: Activity): item is FormMessage =>
  item.type === "message" &&
  item.ask?.state === "open" &&
  (item.ask.questions?.length ?? 0) > 0;

/** The newest form in the timeline still waiting for answers. */
export const openFormOf = (
  activities: readonly Activity[]
): FormMessage | undefined => {
  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const item = activities[index];
    if (item && isOpenForm(item)) {
      return item;
    }
  }
};

/**
 * The newest open form of this task or chat, docked above its composer.
 * Keyed by the ask, so a new form starts fresh.
 */
export const AskFormDock = ({
  activities,
  byId,
  threadId,
}: {
  activities: readonly Activity[];
  byId: ReadonlyMap<string, Participant>;
  threadId: Id<"threads"> | undefined;
}) => {
  const form = useMemo(() => openFormOf(activities), [activities]);
  if (!form) {
    return null;
  }
  return (
    <DockedForm
      authorName={byId.get(form.authorId)?.name ?? "An agent"}
      form={form}
      key={form.id}
      threadId={threadId}
    />
  );
};

const DockedForm = ({
  authorName,
  form,
  threadId,
}: {
  authorName: string;
  form: FormMessage;
  threadId: Id<"threads"> | undefined;
}) => {
  const submit = useAnswerForm(threadId, form.id);
  return (
    <AskForm
      authorName={authorName}
      intro={form.body}
      onSubmit={submit}
      questions={form.ask.questions}
      variant="dock"
    />
  );
};

/**
 * "Answer 4 questions": opens the form in a small dialog (Inbox rows,
 * Home's "Needs you"). Closes once the answers went through.
 */
export const AskFormDialogButton = ({
  activityId,
  authorName,
  intro,
  questions,
  threadId,
}: {
  activityId: string | undefined;
  authorName: string;
  intro?: string;
  questions: readonly FormQuestion[];
  threadId: Id<"threads">;
}) => {
  const [open, setOpen] = useState(false);
  const send = useAnswerForm(threadId, activityId);
  const submit = useCallback(
    async (answers: FormAnswer[]) => {
      const sent = await send(answers);
      if (sent) {
        setOpen(false);
        toast.success(`Sent your answers to ${authorName}.`);
      }
      return sent;
    },
    [authorName, send]
  );
  const show = useCallback(() => setOpen(true), []);
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button disabled={!activityId} onClick={show} size="sm">
          Answer {questionCount(questions.length)}
        </Button>
        <span className="text-fg-3 text-xs">
          {questions.map((question) => question.header).join(" · ")}
        </span>
      </div>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="max-w-[min(560px,calc(100%-2rem))] gap-0 px-4 pt-3.5 pb-3.5 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92vh] max-sm:max-w-full max-sm:rounded-t-[14px] max-sm:rounded-b-none">
          <DialogTitle className="sr-only">
            {authorName} asks {questionCount(questions.length)}
          </DialogTitle>
          {open ? (
            <AskForm
              authorName={authorName}
              intro={intro}
              onSubmit={submit}
              questions={questions}
              variant="plain"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
};
