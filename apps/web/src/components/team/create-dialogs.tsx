import { useNavigate } from "@tanstack/react-router";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { TeamAvatar } from "#/components/agent-roles/role-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { resolveMark } from "#/lib/agent-marks.ts";
import { withPeek } from "#/lib/peek.ts";
import {
  toastTeamError,
  useCreateAgentRole,
  useCreateOrchestrator,
  useOrchestrators,
} from "#/lib/team.ts";
import type { OrchestratorId } from "#/lib/team-types.ts";
import { emptyRoleInput } from "#/lib/team-types.ts";

// "New agent" and "New team": a few fields in a dialog, never the long
// sheets. Everything else (avatar, AI app, model, tools) starts from
// sensible defaults and is changed in place on the new agent's peek, which
// opens as soon as it exists. The describe-it / gallery flows (team
// templates) replace these dialogs' bodies; the buttons that open them stay.

const FIELD = "flex flex-col gap-1.5";
const LABEL = "text-sm font-medium";

/** The first sentence of the instructions, as the one-line "what it does". */
const NEWLINE = /\n/u;
const FIRST_SENTENCE = /^.*?[.!?](?:\s|$)/u;

const purposeFrom = (instructions: string): string => {
  const line = instructions.trim().split(NEWLINE)[0] ?? "";
  const sentence = FIRST_SENTENCE.exec(line)?.[0] ?? line;
  return sentence.trim().slice(0, 200);
};

const MAX_INSTRUCTIONS = 8000;

export const NewAgentDialog = ({
  defaultTeamId,
  onOpenChange,
  open,
}: {
  defaultTeamId: OrchestratorId | undefined;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const id = useId();
  const navigate = useNavigate();
  const { orchestrators } = useOrchestrators();
  const create = useCreateAgentRole();
  const [teamId, setTeamId] = useState<string | undefined>(defaultTeamId);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const team =
    orchestrators.find((item) => item._id === teamId) ?? orchestrators[0];

  const typeName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
    []
  );
  const typeInstructions = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      setInstructions(event.target.value),
    []
  );

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmed = name.trim();
      if (!(trimmed && team) || busy) {
        return;
      }
      setBusy(true);
      try {
        const base = emptyRoleInput(team._id);
        const { slug } = await create({
          ...base,
          name: trimmed,
          instructions: instructions.trim(),
          purpose: purposeFrom(instructions),
          mark: resolveMark({ name: trimmed }),
        });
        toast.success(`${trimmed} joined ${team.name}`);
        onOpenChange(false);
        setName("");
        setInstructions("");
        await navigate({
          to: ".",
          search: withPeek({ kind: "role", slug }) as never,
          resetScroll: false,
        });
      } catch (error) {
        toastTeamError(error, "Couldn't add the agent. Try again.");
      } finally {
        setBusy(false);
      }
    },
    [busy, create, instructions, name, navigate, onOpenChange, team]
  );

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>
            Name it and say what it should do. You can change everything later
            on its profile.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-3.5" onSubmit={submit}>
          <div className={FIELD}>
            <label className={LABEL} htmlFor={`${id}-team`}>
              Team
            </label>
            <Select onValueChange={setTeamId} value={team?._id}>
              <SelectTrigger className="w-full" id={`${id}-team`}>
                <SelectValue placeholder="Choose a team" />
              </SelectTrigger>
              <SelectContent position="popper">
                {orchestrators.map((item) => (
                  <SelectItem key={item._id} value={item._id}>
                    <TeamAvatar orchestrator={item} size={16} />
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className={FIELD}>
            <label className={LABEL} htmlFor={`${id}-name`}>
              Name
            </label>
            <Input
              autoFocus
              id={`${id}-name`}
              maxLength={64}
              onChange={typeName}
              placeholder="e.g. Reply Writer"
              value={name}
            />
          </div>
          <div className={FIELD}>
            <label className={LABEL} htmlFor={`${id}-instructions`}>
              What should it do?
            </label>
            <Textarea
              className="min-h-[120px] text-base leading-[1.55]"
              id={`${id}-instructions`}
              maxLength={MAX_INSTRUCTIONS}
              onChange={typeInstructions}
              placeholder="Drafts replies to customer emails in our friendly tone. Checks the order before promising a refund."
              value={instructions}
            />
            <p className="text-fg-3 text-xs">
              Its first sentence becomes the one-line summary on its card.
            </p>
          </div>
          <DialogFooter className="-mx-4 -mb-4 px-4 pb-3">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button disabled={!(name.trim() && team) || busy} type="submit">
              Add agent
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export const NewTeamDialog = ({
  onOpenChange,
  open,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const id = useId();
  const navigate = useNavigate();
  const create = useCreateOrchestrator();
  const [name, setName] = useState("");
  const [charter, setCharter] = useState("");
  const [busy, setBusy] = useState(false);

  const typeName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
    []
  );
  const typeCharter = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setCharter(event.target.value),
    []
  );

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmed = name.trim();
      if (!trimmed || busy) {
        return;
      }
      setBusy(true);
      try {
        const { slug } = await create({
          name: trimmed,
          icon: "radar",
          mark: resolveMark({ name: trimmed }),
          charter: charter.trim(),
          scope: [],
          copyRoleIds: [],
        });
        toast.success(`${trimmed} is ready`, {
          description: "Add its first agent from its page.",
        });
        onOpenChange(false);
        setName("");
        setCharter("");
        await navigate({
          to: "/orchestrators/$orchestratorId",
          params: { orchestratorId: slug },
        });
      } catch (error) {
        toastTeamError(error, "Couldn't create the team. Try again.");
      } finally {
        setBusy(false);
      }
    },
    [busy, charter, create, name, navigate, onOpenChange]
  );

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New team</DialogTitle>
          <DialogDescription>
            A team has a lead that takes work from Handoff and hands it to its
            agents.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-3.5" onSubmit={submit}>
          <div className={FIELD}>
            <label className={LABEL} htmlFor={`${id}-name`}>
              Team name
            </label>
            <Input
              autoFocus
              id={`${id}-name`}
              maxLength={64}
              onChange={typeName}
              placeholder="e.g. Customer Support"
              value={name}
            />
          </div>
          <div className={FIELD}>
            <label className={LABEL} htmlFor={`${id}-charter`}>
              What does this team take care of?
            </label>
            <Textarea
              className="min-h-[96px] text-base leading-[1.55]"
              id={`${id}-charter`}
              onChange={typeCharter}
              placeholder="Answers customer emails within a day, sorts the support inbox and flags refunds over $100 for a person."
              value={charter}
            />
          </div>
          <DialogFooter className="-mx-4 -mb-4 px-4 pb-3">
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button disabled={!name.trim() || busy} type="submit">
              Create team
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

/** A button that opens "New agent" for one team (or the user's pick). */
export const NewAgentButton = ({
  children,
  teamId,
  ...button
}: {
  children: ReactNode;
  className?: string;
  size?: "default" | "sm";
  teamId?: OrchestratorId;
  variant?: "default" | "ghost" | "secondary";
}) => {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  return (
    <>
      <Button onClick={show} type="button" {...button}>
        {children}
      </Button>
      {open ? (
        <NewAgentDialog
          defaultTeamId={teamId}
          onOpenChange={setOpen}
          open={open}
        />
      ) : null}
    </>
  );
};
