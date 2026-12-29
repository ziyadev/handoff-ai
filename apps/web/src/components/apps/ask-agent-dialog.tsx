import { api } from "@handoff/backend/convex/_generated/api";
import { SparklesIcon } from "@hugeicons/core-free-icons";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useEffect, useId, useState } from "react";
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
import { Icon } from "#/components/ui/icon.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { threadErrorMessage } from "#/lib/threads.ts";

// "Ask an agent to adapt it" / "to fill it": a prefilled message people can
// edit, then send. Sending starts a chat with Handoff about the app (the
// message names it and its id) and opens it; nothing is sent until then.

export interface AskAgentDialogProps {
  description: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  prompt: string;
  title: string;
}

export const AskAgentDialog = ({
  description,
  onOpenChange,
  open,
  prompt,
  title,
}: AskAgentDialogProps) => {
  const id = useId();
  const [text, setText] = useState(prompt);
  const [busy, setBusy] = useState(false);
  const create = useMutation(api.chats.create);
  const navigate = useNavigate();
  useEffect(() => {
    if (open) {
      setText(prompt);
    }
  }, [open, prompt]);
  const change = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setText(event.target.value),
    []
  );
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!text.trim() || busy) {
        return;
      }
      setBusy(true);
      try {
        const { chatId } = await create({ text: text.trim() });
        onOpenChange(false);
        await navigate({ to: "/chat/$chatId", params: { chatId } });
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't send it. Try again."));
      } finally {
        setBusy(false);
      }
    },
    [busy, create, navigate, onOpenChange, text]
  );
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[min(560px,calc(100%-2rem))] gap-0 p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92vh] max-sm:max-w-full max-sm:rounded-t-[14px] max-sm:rounded-b-none">
        <form className="flex min-h-0 flex-col" onSubmit={submit}>
          <DialogHeader className="px-4 pt-3.5 text-left">
            <DialogTitle className="flex items-center gap-2">
              <Icon className="size-4" icon={SparklesIcon} />
              {title}
            </DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2 px-4 py-3.5">
            <label className="text-sm font-medium" htmlFor={id}>
              Message to the agent
            </label>
            <Textarea
              className="min-h-28"
              disabled={busy}
              id={id}
              onChange={change}
              value={text}
            />
            <span className="text-fg-3 text-xs">
              Change it as you like. The agent may ask you a few questions.
            </span>
          </div>
          <DialogFooter className="border-t px-4 py-3 sm:items-center">
            <Button onClick={close} type="button" variant="ghost">
              Not now
            </Button>
            <Button disabled={busy || !text.trim()} type="submit">
              Send to an agent
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
