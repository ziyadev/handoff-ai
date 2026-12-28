import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { AssigneeSelect } from "#/components/thread/assignee-picker.tsx";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import {
  PRIORITIES,
  PriorityIcon,
  priorityLabel,
} from "#/components/threads/priority.tsx";
import {
  formatScheduledStart,
  ScheduleStartPicker,
} from "#/components/threads/schedule-start.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Field, FieldDescription, FieldLabel } from "#/components/ui/field.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { useCreateThread } from "#/lib/create-thread.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { NO_FOLDER_LABEL } from "#/lib/thread-kind.ts";
import { threadErrorMessage, threadParam } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

const TEXTAREA_CLASS =
  "border-input bg-background placeholder:text-fg-3 focus-visible:border-ring min-h-[88px] w-full resize-y rounded-md border px-2.5 py-2 text-base leading-normal outline-none transition-[border-color,box-shadow] focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]";

/** Select value for "let Handoff pick" (the backend picks a prepared repo). */
const AUTO_REPO = "auto";
/** Select value for "No folder": research or discussion, nothing to ship. */
const NO_FOLDER = "none";

/** `api.threads.create`'s `repositoryId` for the select's value. */
const repositoryArg = (repo: string): Id<"repositories"> | null | undefined => {
  if (repo === NO_FOLDER) {
    return null;
  }
  return repo === AUTO_REPO ? undefined : (repo as Id<"repositories">);
};

/** Where a new thread starts: `todo` wakes the lead, `backlog` parks it. */
export type NewThreadStatus = "backlog" | "todo";

const NO_FOLDER_CHOICE = `${NO_FOLDER_LABEL} (research / discussion)`;

const isPriority = (value: string): value is ThreadPriority =>
  PRIORITIES.some((item) => item === value);

// api.threads.create: the brief becomes the first message and the lead
// orchestrator wakes to plan the work, then we open the new thread. "Save to
// backlog" parks it instead: nobody is woken until it moves out of Backlog.
const NewThreadForm = ({
  initialStatus,
  onDone,
}: {
  initialStatus: NewThreadStatus;
  onDone: () => void;
}) => {
  const navigate = useNavigate();
  const create = useCreateThread();
  const assign = useMutation(api.threadAssign.assign);
  const canCreate = useCan("thread:create");
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const reposPending = overview === undefined;
  const repositories = overview?.repositories ?? [];
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [repo, setRepo] = useState<string>(NO_FOLDER);
  const [priority, setPriority] = useState<ThreadPriority>("none");
  const [assignee, setAssignee] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const changePriority = useCallback((value: string) => {
    if (isPriority(value)) {
      setPriority(value);
    }
  }, []);

  const changeTitle = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
    []
  );
  const changeBrief = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setBrief(event.target.value),
    []
  );

  const canSubmit = canCreate && title.trim().length > 0 && !saving;
  const open = useCallback(
    async (status: NewThreadStatus, startAt?: number): Promise<boolean> => {
      if (!canSubmit) {
        return false;
      }
      setSaving(true);
      try {
        const { key, threadId } = await create({
          title: title.trim(),
          brief: brief.trim(),
          repositoryId: repositoryArg(repo),
          status,
          priority,
          startAt,
        });
        if (assignee) {
          // threads.create takes no assignee: assign right after it opens.
          try {
            await assign({ threadId, userId: assignee });
          } catch (error) {
            toast.error(
              threadErrorMessage(
                error,
                "Opened the task, but couldn't assign it."
              )
            );
          }
        }
        onDone();
        const target = {
          to: "/threads/$threadId",
          params: { threadId: threadParam(key) },
        } as const;
        if (startAt !== undefined) {
          toast.success(`Scheduled to start ${formatScheduledStart(startAt)}`, {
            description: `${key} waits in Backlog until then.`,
            action: { label: "Open", onClick: () => navigate(target) },
          });
          return true;
        }
        if (status === "backlog") {
          toast.success(`Saved ${key} to Backlog`, {
            description: "Nobody starts on it until it moves out of Backlog.",
            action: { label: "Open", onClick: () => navigate(target) },
          });
          return true;
        }
        toast.success(`Opened ${key}`, {
          description: "Handoff is planning the work.",
        });
        await navigate(target);
        return true;
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't open the task. Try again.")
        );
        setSaving(false);
        return false;
      }
    },
    [
      assign,
      assignee,
      brief,
      canSubmit,
      create,
      navigate,
      onDone,
      priority,
      repo,
      title,
    ]
  );
  // Enter submits the form with the primary choice.
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      open(initialStatus).catch(() => undefined);
    },
    [initialStatus, open]
  );
  const schedule = useCallback(
    (startAt: number) => open("backlog", startAt),
    [open]
  );
  const other: NewThreadStatus =
    initialStatus === "backlog" ? "todo" : "backlog";
  const openOther = useCallback(() => {
    open(other).catch(() => undefined);
  }, [open, other]);
  const primaryIdle =
    initialStatus === "backlog" ? "Save to backlog" : "Open task";
  const primaryLabel = saving ? "Saving…" : primaryIdle;
  const otherLabel = other === "backlog" ? "Save to backlog" : "Open now";

  const repoLabel =
    repositories.find((item) => item._id === repo)?.fullName ??
    (repo === AUTO_REPO ? "Let Handoff pick" : NO_FOLDER_CHOICE);

  return (
    <form className="flex flex-col gap-3.5" onSubmit={submit}>
      <Field>
        <FieldLabel htmlFor="new-thread-title">Problem</FieldLabel>
        <Input
          autoFocus
          id="new-thread-title"
          maxLength={200}
          onChange={changeTitle}
          placeholder="Checkout returns 500 after deploy"
          value={title}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="new-thread-brief">Context</FieldLabel>
        <textarea
          className={TEXTAREA_CLASS}
          id="new-thread-brief"
          maxLength={8000}
          onChange={changeBrief}
          placeholder="What you know so far, links, and what done looks like."
          value={brief}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="new-thread-repo">
          {IS_DESKTOP ? "Folder" : "Repository"}
        </FieldLabel>
        <Select disabled={reposPending} onValueChange={setRepo} value={repo}>
          <SelectTrigger className="w-full" id="new-thread-repo">
            <SelectValue>{repoLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_FOLDER}>{NO_FOLDER_CHOICE}</SelectItem>
            {repositories.map((item) => (
              <SelectItem key={item._id} value={item._id}>
                {item.fullName}
              </SelectItem>
            ))}
            {repositories.length > 0 ? (
              <SelectItem value={AUTO_REPO}>Let Handoff pick</SelectItem>
            ) : null}
          </SelectContent>
        </Select>
        {overview && repositories.length === 0 ? (
          <FieldDescription>
            {IS_DESKTOP ? "No folders yet." : "No repositories yet."}{" "}
            <Link
              className="text-brand hover:underline"
              hash="github"
              to="/settings/connections"
            >
              {IS_DESKTOP ? "Add one" : "Connect one"}
            </Link>{" "}
            when agents should work on code. Research and discussion need none.
          </FieldDescription>
        ) : null}
      </Field>
      <Field>
        <FieldLabel htmlFor="new-thread-priority">Priority</FieldLabel>
        <Select onValueChange={changePriority} value={priority}>
          <SelectTrigger className="w-full" id="new-thread-priority">
            <SelectValue>
              <PriorityIcon decorative priority={priority} />
              {priorityLabel[priority]}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PRIORITIES.map((item) => (
              <SelectItem key={item} value={item}>
                <PriorityIcon decorative priority={item} />
                {priorityLabel[item]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor="new-thread-assignee">Assignee</FieldLabel>
        <AssigneeSelect
          id="new-thread-assignee"
          onChange={setAssignee}
          value={assignee}
        />
        <FieldDescription>
          Optional. They are told when the task opens.
        </FieldDescription>
      </Field>
      {canCreate ? null : (
        <p className="text-fg-3 text-sm">
          Your role can't open tasks in this workspace.
        </p>
      )}
      <DialogFooter className="-mx-4 -mb-4 border-t px-4 py-3">
        <div className="flex flex-wrap gap-2 sm:mr-auto">
          <Button
            disabled={!canSubmit}
            onClick={openOther}
            type="button"
            variant="secondary"
          >
            {otherLabel}
          </Button>
          <ScheduleStartPicker
            confirmLabel="Schedule"
            disabled={!canSubmit}
            onConfirm={schedule}
          >
            <Button disabled={!canSubmit} type="button" variant="secondary">
              Schedule…
            </Button>
          </ScheduleStartPicker>
        </div>
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!canSubmit} type="submit">
          {primaryLabel}
        </Button>
      </DialogFooter>
    </form>
  );
};

interface NewThreadDialogProps {
  /** `backlog` makes "Save to backlog" the primary action. Default `todo`. */
  initialStatus?: NewThreadStatus;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

export const NewThreadDialog = ({
  initialStatus = "todo",
  open,
  onOpenChange,
}: NewThreadDialogProps) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader className="text-left">
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>
            Describe the problem. The orchestrator plans it and hands pieces to
            worker agents; you get pulled in for approvals and reviews.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <NewThreadForm initialStatus={initialStatus} onDone={close} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
