import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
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
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { threadErrorMessage, threadParam } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

const TEXTAREA_CLASS =
  "border-input bg-background placeholder:text-fg-3 focus-visible:border-ring min-h-[88px] w-full resize-y rounded-md border px-2.5 py-2 text-base leading-normal outline-none transition-[border-color,box-shadow] focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]";

/** Select value for "let Handoff pick" (the backend picks a prepared repo). */
const AUTO_REPO = "auto";

// api.threads.create: the brief becomes the first message and the lead
// orchestrator wakes to plan the work. Then we open the new thread.
const NewThreadForm = ({ onDone }: { onDone: () => void }) => {
  const navigate = useNavigate();
  const create = useMutation(api.threads.create);
  const canCreate = useCan("thread:create");
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const reposPending = overview === undefined;
  const repositories = overview?.repositories ?? [];
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [repo, setRepo] = useState<string>(AUTO_REPO);
  const [saving, setSaving] = useState(false);

  const changeTitle = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
    []
  );
  const changeBrief = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setBrief(event.target.value),
    []
  );

  const canSubmit = canCreate && title.trim().length > 0 && !saving;
  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!canSubmit) {
        return;
      }
      setSaving(true);
      try {
        const { key } = await create({
          title: title.trim(),
          brief: brief.trim(),
          repositoryId:
            repo === AUTO_REPO ? undefined : (repo as Id<"repositories">),
        });
        toast.success(`Opened ${key}`, {
          description: "Handoff is planning the work.",
        });
        onDone();
        await navigate({
          to: "/threads/$threadId",
          params: { threadId: threadParam(key) },
        });
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't open the thread. Try again.")
        );
        setSaving(false);
      }
    },
    [brief, canSubmit, create, navigate, onDone, repo, title]
  );

  const repoLabel =
    repositories.find((item) => item._id === repo)?.fullName ??
    "Let Handoff pick";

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
        <FieldLabel htmlFor="new-thread-repo">Repository</FieldLabel>
        <Select disabled={reposPending} onValueChange={setRepo} value={repo}>
          <SelectTrigger className="w-full" id="new-thread-repo">
            <SelectValue>{repoLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTO_REPO}>Let Handoff pick</SelectItem>
            {repositories.map((item) => (
              <SelectItem key={item._id} value={item._id}>
                {item.fullName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {overview && repositories.length === 0 ? (
          <FieldDescription>
            No repositories yet.{" "}
            <Link className="text-brand hover:underline" to="/repositories">
              Connect one
            </Link>{" "}
            so agents can work on code.
          </FieldDescription>
        ) : null}
      </Field>
      {canCreate ? null : (
        <p className="text-fg-3 text-sm">
          Your role can't open threads in this workspace.
        </p>
      )}
      <DialogFooter className="-mx-4 -mb-4 border-t px-4 py-3">
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!canSubmit} type="submit">
          {saving ? "Opening…" : "Open thread"}
        </Button>
      </DialogFooter>
    </form>
  );
};

interface NewThreadDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

export const NewThreadDialog = ({
  open,
  onOpenChange,
}: NewThreadDialogProps) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader className="text-left">
          <DialogTitle>New thread</DialogTitle>
          <DialogDescription>
            Describe the problem. The orchestrator plans it and hands pieces to
            worker agents; you get pulled in for approvals and reviews.
          </DialogDescription>
        </DialogHeader>
        {open ? <NewThreadForm onDone={close} /> : null}
      </DialogContent>
    </Dialog>
  );
};
