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
import { Field, FieldLabel } from "#/components/ui/field.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { REPOS } from "#/lib/mock-threads.ts";

const TEXTAREA_CLASS =
  "border-input bg-background placeholder:text-fg-3 focus-visible:border-ring min-h-[88px] w-full resize-y rounded-md border px-2.5 py-2 text-base leading-normal outline-none transition-[border-color,box-shadow] focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]";

// MOCK: nothing is created; the form only shows the shape of a hand-off.
const NewThreadForm = ({ onDone }: { onDone: () => void }) => {
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [repo, setRepo] = useState<string>(REPOS[0]);

  const changeTitle = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
    []
  );
  const changeBrief = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setBrief(event.target.value),
    []
  );

  const canSubmit = title.trim().length > 0;
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!canSubmit) {
        return;
      }
      toast.success(`Opened "${title.trim()}"`, {
        description: `Handoff is planning the work in ${repo}. (Mock)`,
      });
      onDone();
    },
    [canSubmit, title, repo, onDone]
  );

  return (
    <form className="flex flex-col gap-3.5" onSubmit={submit}>
      <Field>
        <FieldLabel htmlFor="new-thread-title">Problem</FieldLabel>
        <Input
          autoFocus
          id="new-thread-title"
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
          onChange={changeBrief}
          placeholder="What you know so far, links, and what done looks like."
          value={brief}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="new-thread-repo">Repository</FieldLabel>
        <Select onValueChange={setRepo} value={repo}>
          <SelectTrigger className="w-full" id="new-thread-repo">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {REPOS.map((item) => (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <DialogFooter className="-mx-4 -mb-4 border-t px-4 py-3">
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!canSubmit} type="submit">
          Open thread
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
