import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { SkillOwner } from "#/lib/skills.ts";
import {
  draftSkillMessage,
  ownerTarget,
  parseSkillFor,
  skillErrorMessage,
  skillFile,
  skillForParam,
  skillSlug,
} from "#/lib/skills.ts";
import { agentRolesQuery, orchestratorsQuery } from "#/lib/team.ts";
import { threadParam } from "#/lib/threads.ts";

// "Write a skill": a skill is a procedure an agent follows when a task fits
// (skills/<name>/SKILL.md in its Brain). Write it yourself (name, when to
// use it, the steps), or have the agent that ran a finished task draft it
// from what worked there (the message goes to that task; its lead writes
// the skill with its file tools and says what it saved).

type Mode = "write" | "draft";

const DONE_TASKS = convexQuery(api.threads.list, { status: "done" });
const MAX_TASKS = 30;

const AgentSelect = ({
  id,
  onChange,
  value,
}: {
  id: string;
  onChange: (value: string) => void;
  value: string;
}) => {
  const { data: roles = [] } = useQuery(agentRolesQuery);
  const { data: orchestrators = [] } = useQuery(orchestratorsQuery);
  return (
    <Select onValueChange={onChange} value={value}>
      <SelectTrigger className="w-full" id={id}>
        <SelectValue placeholder="Choose an agent" />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectGroup>
          <SelectLabel>Agents</SelectLabel>
          {roles.map((role) => (
            <SelectItem
              key={role._id}
              value={skillForParam({ roleId: role._id })}
            >
              {role.name}
            </SelectItem>
          ))}
        </SelectGroup>
        <SelectGroup>
          <SelectLabel>Team leads</SelectLabel>
          {orchestrators.map((row) => (
            <SelectItem
              key={row._id}
              value={skillForParam({ orchestratorId: row._id })}
            >
              {row.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
};

const useAgentName = (owner: SkillOwner | null): string => {
  const { data: roles = [] } = useQuery(agentRolesQuery);
  const { data: orchestrators = [] } = useQuery(orchestratorsQuery);
  if (!owner) {
    return "";
  }
  const { kind, id } = ownerTarget(owner);
  const rows = kind === "role" ? roles : orchestrators;
  return rows.find((row) => row._id === id)?.name ?? "";
};

const SkillForm = ({
  onDone,
  owner,
}: {
  onDone: () => void;
  owner?: SkillOwner;
}) => {
  const ids = {
    mode: useId(),
    agent: useId(),
    name: useId(),
    when: useId(),
    steps: useId(),
    task: useId(),
  };
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("write");
  const [agent, setAgent] = useState(owner ? skillForParam(owner) : "");
  const [name, setName] = useState("");
  const [when, setWhen] = useState("");
  const [steps, setSteps] = useState("");
  const [taskId, setTaskId] = useState("");
  const [pending, setPending] = useState(false);
  const write = useMutation(api.agentFiles.write);
  const send = useMutation(api.threads.sendMessage);
  const { data: tasks = [] } = useQuery(DONE_TASKS);
  const target = parseSkillFor(agent);
  const agentName = useAgentName(target);
  const slug = skillSlug(name);
  const task = useMemo(
    () => tasks.find((row) => row._id === taskId),
    [taskId, tasks]
  );
  const invalid =
    target === null ||
    (mode === "write"
      ? !(slug && when.trim() && steps.trim())
      : task === undefined);

  const onMode = useCallback((value: string) => {
    if (value === "write" || value === "draft") {
      setMode(value);
    }
  }, []);
  const onText =
    (set: (value: string) => void) =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      set(event.target.value);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The dialog is portalled, but React still bubbles submit to a settings
    // form around the button that opened it.
    event.stopPropagation();
    if (invalid || pending || !target) {
      return;
    }
    setPending(true);
    try {
      if (mode === "write") {
        await write({
          ...ownerTarget(target),
          path: `skills/${slug}/SKILL.md`,
          content: skillFile(slug, when, steps),
        });
        toast.success(`Added skill ${slug} to ${agentName || "the agent"}`);
      } else if (task) {
        await send({
          threadId: task._id as Id<"threads">,
          body: draftSkillMessage(agentName || "this agent", name),
        });
        toast.success(`Asked for a draft on ${task.key}`, {
          action: {
            label: "Open",
            onClick: () =>
              navigate({
                to: "/threads/$threadId",
                params: { threadId: threadParam(task.key) },
              }),
          },
        });
      }
      onDone();
    } catch (error) {
      toast.error(skillErrorMessage(error, "Couldn't save the skill."));
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="flex min-h-0 flex-col" onSubmit={submit}>
      <div className="flex flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
        <ToggleGroup
          aria-label="How to make it"
          onValueChange={onMode}
          type="single"
          value={mode}
        >
          <ToggleGroupItem value="write">Write it</ToggleGroupItem>
          <ToggleGroupItem value="draft">
            Draft from a finished task
          </ToggleGroupItem>
        </ToggleGroup>
        {owner ? null : (
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor={ids.agent}>
              For
            </label>
            <AgentSelect id={ids.agent} onChange={setAgent} value={agent} />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium" htmlFor={ids.name}>
            Name
          </label>
          <Input
            autoFocus
            id={ids.name}
            onChange={onText(setName)}
            placeholder="Refund reply"
            value={name}
          />
          {slug ? (
            <p className="text-fg-3 font-mono text-xs">
              skills/{slug}/SKILL.md
            </p>
          ) : null}
        </div>
        {mode === "write" ? (
          <>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium" htmlFor={ids.when}>
                When should it use it?
              </label>
              <Input
                id={ids.when}
                onChange={onText(setWhen)}
                placeholder="A customer asks for a refund"
                value={when}
              />
              <p className="text-fg-3 text-xs">
                The agent sees the name and this line on every task, and reads
                the steps when a task fits.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium" htmlFor={ids.steps}>
                Steps
              </label>
              <Textarea
                className="min-h-[160px] font-mono text-sm"
                id={ids.steps}
                onChange={onText(setSteps)}
                placeholder={
                  "1. Check the order in the billing sheet.\n2. Under 30 days: approve and say so.\n3. Otherwise: offer store credit."
                }
                value={steps}
              />
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor={ids.task}>
              Finished task
            </label>
            <Select onValueChange={setTaskId} value={taskId}>
              <SelectTrigger className="w-full" id={ids.task}>
                <SelectValue placeholder="Choose a task that went well" />
              </SelectTrigger>
              <SelectContent position="popper">
                {tasks.slice(0, MAX_TASKS).map((row) => (
                  <SelectItem key={row._id} value={row._id}>
                    {row.key} · {row.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-fg-3 text-xs">
              {tasks.length === 0
                ? "No finished tasks yet."
                : "Its lead writes the skill from what worked there, then says what it saved. You can undo it from the agent's What changed."}
            </p>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 border-t px-4 py-3">
        <span className="flex-1" />
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={invalid || pending} type="submit">
          {mode === "write" ? "Add skill" : "Ask for a draft"}
        </Button>
      </div>
    </form>
  );
};

export const NewSkillDialog = ({
  onOpenChange,
  open,
  owner,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** Preselects the agent; without it the dialog asks which. */
  owner?: SkillOwner;
}) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[min(560px,calc(100%-2rem))] gap-0 p-0">
        <div className="flex flex-col gap-1 px-4 pt-3.5 pr-12">
          <DialogTitle>New skill</DialogTitle>
          <DialogDescription className="text-fg-2 text-sm">
            A procedure the agent follows when a task fits. It lives in its
            Brain, and you can change or undo it any time.
          </DialogDescription>
        </div>
        {open ? <SkillForm onDone={close} owner={owner} /> : null}
      </DialogContent>
    </Dialog>
  );
};
