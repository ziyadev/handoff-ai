import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  DRAFT_INSTRUCTIONS_MAX,
  DRAFT_NAME_MAX,
} from "@handoff/backend/convex/teamDraftModel";
import { SparklesIcon, UserAdd01Icon } from "@hugeicons/core-free-icons";
import { useNavigate } from "@tanstack/react-router";
import { useAction, useMutation } from "convex/react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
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
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { withPeek } from "#/lib/peek.ts";
import { messageOf, useOrchestrators } from "#/lib/team.ts";

// "New agent" (P0-4): three fields, not a sheet. Its team (preselected from
// where it was opened), a name, and what it should do; "Write it for me"
// turns one sentence into full instructions. The avatar comes from the name
// and the AI app, model and access from the workspace: all editable later.

/** A sentence is enough for "Write it for me". */
const SENTENCE_MIN = 3;

const NewAgentForm = ({
  onClose,
  teamSlug,
}: {
  onClose: () => void;
  teamSlug?: string;
}) => {
  const id = useId();
  const navigate = useNavigate();
  const { orchestrators } = useOrchestrators();
  const preselected =
    orchestrators.find((team) => team.slug === teamSlug) ??
    orchestrators.find((team) => team.isLead) ??
    orchestrators[0];
  const [teamId, setTeamId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [writing, setWriting] = useState(false);
  const [creating, setCreating] = useState(false);
  const write = useAction(api.teamDraft.writeInstructions);
  const addAgent = useMutation(api.teamDraft.addAgent);
  const chosenTeam = teamId ?? preselected?._id ?? "";

  const changeName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
    []
  );
  const changeInstructions = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      setInstructions(event.target.value),
    []
  );
  const writeForMe = useCallback(async () => {
    const sentence = instructions.trim();
    if (sentence.length < SENTENCE_MIN) {
      toast.error("Write a sentence about what it should do first.");
      return;
    }
    setWriting(true);
    try {
      const written = await write({ name: name.trim(), sentence });
      setInstructions(written.instructions);
    } catch (error) {
      toast.error(messageOf(error, "Couldn't write it. Try again."));
    } finally {
      setWriting(false);
    }
  }, [instructions, name, write]);
  const onWrite = useCallback(() => {
    writeForMe().catch(() => undefined);
  }, [writeForMe]);

  const create = useCallback(async () => {
    if (!(chosenTeam && name.trim() && instructions.trim())) {
      toast.error("Pick a team, a name and what it should do.");
      return;
    }
    setCreating(true);
    try {
      const made = await addAgent({
        orchestratorId: chosenTeam as Id<"orchestrators">,
        name: name.trim(),
        instructions: instructions.trim(),
      });
      toast.success(`${name.trim()} joined the team`);
      onClose();
      // Its peek opens in place: avatar, AI app and tools change right there.
      await navigate({
        to: ".",
        search: withPeek({ kind: "role", slug: made.slug }) as never,
        resetScroll: false,
      });
    } catch (error) {
      toast.error(messageOf(error, "Couldn't add the agent."));
    } finally {
      setCreating(false);
    }
  }, [addAgent, chosenTeam, instructions, name, navigate, onClose]);
  const submit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      create().catch(() => undefined);
    },
    [create]
  );

  const busy = writing || creating;
  const canWrite = instructions.trim().length >= SENTENCE_MIN;
  return (
    <form className="flex min-h-0 flex-col" onSubmit={submit}>
      <DialogHeader className="px-4 pt-3.5 text-left">
        <DialogTitle className="flex items-center gap-2">
          <Icon className="size-4" icon={UserAdd01Icon} />
          New agent
        </DialogTitle>
        <DialogDescription>
          Its AI, tools and avatar start from your team's defaults. Change any
          of it later on the agent's page.
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-team`}>
            Team
          </label>
          <Select onValueChange={setTeamId} value={chosenTeam}>
            <SelectTrigger className="w-full" id={`${id}-team`}>
              <SelectValue placeholder="Pick a team" />
            </SelectTrigger>
            <SelectContent position="popper">
              {orchestrators.map((team) => (
                <SelectItem key={team._id} value={team._id}>
                  {team.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={`${id}-name`}>
            Name
          </label>
          <div className="flex items-center gap-2">
            <RoleAvatar role={{ name: name.trim() || "Agent" }} size="md" />
            <Input
              autoComplete="off"
              autoFocus
              className="min-w-0 flex-1"
              id={`${id}-name`}
              maxLength={DRAFT_NAME_MAX}
              onChange={changeName}
              placeholder="e.g. Newsletter writer"
              value={name}
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              className="text-sm font-medium"
              htmlFor={`${id}-instructions`}
            >
              What should it do?
            </label>
            <Button
              disabled={busy || !canWrite}
              onClick={onWrite}
              size="sm"
              type="button"
              variant="ghost"
            >
              {writing ? <Spinner /> : <Icon icon={SparklesIcon} />}
              {writing ? "Writing…" : "Write it for me"}
            </Button>
          </div>
          <Textarea
            className="min-h-28"
            disabled={writing}
            id={`${id}-instructions`}
            maxLength={DRAFT_INSTRUCTIONS_MAX}
            onChange={changeInstructions}
            placeholder="One sentence is enough, e.g. Writes our weekly newsletter from the week's news. Then press Write it for me."
            value={instructions}
          />
        </div>
      </div>
      <DialogFooter className="border-t px-4 py-3 sm:items-center">
        <Button onClick={onClose} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={busy} type="submit">
          {creating ? <Spinner /> : null}
          Create agent
        </Button>
      </DialogFooter>
    </form>
  );
};

/** "New agent" (open it with `openNewAgent()` from lib/team-create.ts). */
export const NewAgentDialog = ({
  onOpenChange,
  open,
  teamSlug,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  teamSlug?: string;
}) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="gap-0 p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92vh] max-sm:max-w-full max-sm:rounded-t-[14px] max-sm:rounded-b-none">
        {open ? (
          <NewAgentForm onClose={close} {...(teamSlug ? { teamSlug } : {})} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
