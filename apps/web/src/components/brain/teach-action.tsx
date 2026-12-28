import { api } from "@handoff/backend/convex/_generated/api";
import { BrainIcon } from "@hugeicons/core-free-icons";
import { useMutation } from "convex/react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { SkillOwner } from "#/lib/skills.ts";
import { ownerTarget, skillErrorMessage, skillForParam } from "#/lib/skills.ts";
import { useCanManageTeam } from "#/lib/team.ts";

// "Do it like this from now on" on an agent's result (or on your own
// feedback): one line, prefilled from the message, saved into the agent's
// MEMORY.md (or its lead's, for the whole team). It shows in the agent's
// What changed with Undo. Mount it next to a result; it hides itself for
// people who can't change agents.

export type TeachTarget = SkillOwner & { name: string };

const NOTE_MAX = 500;
const PREFILL_MAX = 280;
const WHITESPACE = /\s+/gu;

const prefill = (text: string | undefined): string => {
  const line = (text ?? "").replace(WHITESPACE, " ").trim();
  return line.length > PREFILL_MAX
    ? `${line.slice(0, PREFILL_MAX - 1)}…`
    : line;
};

const TeachForm = ({
  agent,
  from,
  lead,
  onDone,
  text,
}: TeachActionProps & { onDone: () => void }) => {
  const ids = { note: useId(), who: useId() };
  const teach = useMutation(api.agentFiles.teach);
  const [note, setNote] = useState(() => prefill(text));
  const [who, setWho] = useState(skillForParam(agent));
  const [pending, setPending] = useState(false);
  const targets = lead ? [agent, lead] : [agent];
  const chosen = targets.find((item) => skillForParam(item) === who) ?? agent;
  const onNote = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setNote(event.target.value),
    []
  );
  const onWho = useCallback((value: string) => {
    if (value) {
      setWho(value);
    }
  }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!note.trim() || pending) {
      return;
    }
    setPending(true);
    try {
      await teach({
        ...ownerTarget(chosen),
        note,
        ...(from ? { from } : {}),
      });
      toast.success(`${chosen.name} will remember that`, {
        description: "Saved to its MEMORY.md. Undo it from What changed.",
      });
      onDone();
    } catch (error) {
      toast.error(skillErrorMessage(error, "Couldn't save that."));
    } finally {
      setPending(false);
    }
  };
  return (
    <form className="flex flex-col gap-2.5 p-2" onSubmit={submit}>
      <label className="text-sm font-medium" htmlFor={ids.note}>
        Remember for next time
      </label>
      <Textarea
        autoFocus
        className="min-h-[88px] text-sm"
        id={ids.note}
        maxLength={NOTE_MAX}
        onChange={onNote}
        placeholder="Open with the product on screen, no logo sting."
        value={note}
      />
      {lead ? (
        <div className="flex flex-col gap-1">
          <span className="text-fg-2 text-xs" id={ids.who}>
            Who should remember it
          </span>
          <ToggleGroup
            aria-labelledby={ids.who}
            onValueChange={onWho}
            type="single"
            value={who}
          >
            <ToggleGroupItem value={skillForParam(agent)}>
              {agent.name}
            </ToggleGroupItem>
            <ToggleGroupItem value={skillForParam(lead)}>
              {lead.name}'s team
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <Button onClick={onDone} size="sm" type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={!note.trim() || pending} size="sm" type="submit">
          {pending ? "Saving…" : "Remember"}
        </Button>
      </div>
    </form>
  );
};

export interface TeachActionProps {
  /** The agent that did the work. */
  agent: TeachTarget;
  /** Where it came from, for its history ("HND-12 Pro plan video"). */
  from?: string;
  /** Its lead: offers "<lead>'s team" (the lead's MEMORY.md) too. */
  lead?: TeachTarget;
  /** Prefills the line (the result's or your feedback's text). */
  text?: string;
}

/** The "Do it like this from now on" button and its one-line form. */
export const TeachAction = (props: TeachActionProps) => {
  const canManage = useCanManageTeam();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (!canManage) {
    return null;
  }
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <Button size="sm" type="button" variant="ghost">
          <Icon icon={BrainIcon} />
          Do it like this from now on
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[340px]">
        {open ? <TeachForm {...props} onDone={close} /> : null}
      </PopoverContent>
    </Popover>
  );
};
