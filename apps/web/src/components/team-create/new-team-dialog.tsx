import { api } from "@handoff/backend/convex/_generated/api";
import type { TeamDraft } from "@handoff/backend/convex/teamDraftModel";
import { DRAFT_DESCRIPTION_MAX } from "@handoff/backend/convex/teamDraftModel";
import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";
import { TEAM_TEMPLATES } from "@handoff/backend/convex/teamTemplateModel";
import { SparklesIcon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { useNavigate } from "@tanstack/react-router";
import { useAction, useMutation } from "convex/react";
import type { ChangeEvent, FormEvent, KeyboardEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { BusinessManagerOffer } from "#/components/chat/business-manager-offer.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import type { EditableDraft } from "#/components/team-create/team-draft-preview.tsx";
import {
  draftProblem,
  TeamDraftPreview,
  toEditable,
} from "#/components/team-create/team-draft-preview.tsx";
import { TeamGallery } from "#/components/team-create/team-gallery.tsx";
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
import { Tabs, TabsList, TabsTrigger } from "#/components/ui/tabs.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { messageOf } from "#/lib/team.ts";
import type { NewTeamTab } from "#/lib/team-create.ts";

// "New team" (P0-4): two ways in, one result. "Describe it" turns a
// sentence into a draft team; "Start from a team" opens a starter team.
// Both land on the same editable preview with one "Create team" button.

const EXAMPLES = [
  "Answer customer emails about orders and refunds",
  "Write and schedule our weekly newsletter and social posts",
  "Turn our recorded interviews into short videos",
];

/** A starter team as an editable draft (software keeps its own seed). */
const starterDraft = (id: TeamTemplateId): TeamDraft => {
  const template = TEAM_TEMPLATES[id];
  return {
    name: template.label,
    charter: template.lead.charter,
    agents: template.roles.map((role) => ({
      name: role.name,
      purpose: role.purpose,
      instructions: role.instructions,
      makesFiles: role.permission !== "read-only",
    })),
    template: id,
  };
};

const ExampleButton = ({
  onPick,
  text,
}: {
  onPick: (text: string) => void;
  text: string;
}) => {
  const pick = useCallback(() => onPick(text), [onPick, text]);
  return (
    <li>
      <button
        className="text-fg-2 hover:text-foreground hover:bg-surface-2 rounded-md px-2 py-1 text-left text-xs transition-colors"
        onClick={pick}
        type="button"
      >
        “{text}”
      </button>
    </li>
  );
};

const DescribeStep = ({
  description,
  drafting,
  onDescription,
  onDraft,
  onManagerCreated,
}: {
  description: string;
  drafting: boolean;
  onDescription: (value: string) => void;
  onDraft: () => void;
  onManagerCreated: () => void;
}) => {
  const id = useId();
  const change = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      onDescription(event.target.value),
    [onDescription]
  );
  // Enter drafts; Shift+Enter is a new line.
  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        onDraft();
      }
    },
    [onDraft]
  );
  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium" htmlFor={id}>
        What should this team take care of?
      </label>
      <Textarea
        autoFocus
        className="min-h-24"
        disabled={drafting}
        id={id}
        maxLength={DRAFT_DESCRIPTION_MAX}
        onChange={change}
        onKeyDown={keyDown}
        placeholder="One or two sentences about the job, in your own words"
        value={description}
      />
      <BusinessManagerOffer onCreated={onManagerCreated} text={description} />
      <span className="text-fg-3 text-xs">For example:</span>
      <ul className="-mx-2 flex flex-col">
        {EXAMPLES.map((text) => (
          <ExampleButton key={text} onPick={onDescription} text={text} />
        ))}
      </ul>
    </div>
  );
};

interface Flow {
  description: string;
  draft: EditableDraft | null;
  /** How the draft was made (a note over the preview). */
  from: "model" | "starter" | "template" | null;
  tab: NewTeamTab;
}

const useNewTeam = (initial: { description: string; tab: NewTeamTab }) => {
  const [flow, setFlow] = useState<Flow>({
    description: initial.description,
    draft: null,
    from: null,
    tab: initial.tab,
  });
  const [drafting, setDrafting] = useState(false);
  const [creating, setCreating] = useState<TeamTemplateId | "draft" | null>(
    null
  );
  const draftTeam = useAction(api.teamDraft.draft);
  const createDraft = useMutation(api.teamDraft.create);
  const createFromTemplate = useMutation(api.teamTemplates.createFromTemplate);
  return {
    flow,
    setFlow,
    drafting,
    setDrafting,
    creating,
    setCreating,
    draftTeam,
    createDraft,
    createFromTemplate,
  };
};

const NewTeamForm = ({
  initial,
  onClose,
}: {
  initial: { description: string; tab: NewTeamTab };
  onClose: () => void;
}) => {
  const navigate = useNavigate();
  const team = useNewTeam(initial);
  const { flow, setFlow } = team;

  const opened = useCallback(
    async (made: { slug: string }, name: string) => {
      toast.success(`${name} is ready`, {
        description: "Hand it work from Home, or add agents anytime.",
      });
      onClose();
      await navigate({
        to: "/orchestrators/$orchestratorId",
        params: { orchestratorId: made.slug },
      });
    },
    [navigate, onClose]
  );
  // The manager's own toast says it's ready; Home then talks to it.
  const managerCreated = useCallback(() => {
    onClose();
    navigate({ to: "/dashboard" }).catch(() => undefined);
  }, [navigate, onClose]);

  const runDraft = useCallback(async () => {
    const description = flow.description.trim();
    if (description.length < 3) {
      toast.error("Say in a sentence what the team should do.");
      return;
    }
    team.setDrafting(true);
    try {
      const result = await team.draftTeam({ description });
      setFlow((current) => ({
        ...current,
        draft: toEditable(result.draft),
        from: result.from,
      }));
    } catch (error) {
      toast.error(messageOf(error, "Couldn't draft the team. Try again."));
    } finally {
      team.setDrafting(false);
    }
  }, [flow.description, setFlow, team]);

  const pickTemplate = useCallback(
    async (id: TeamTemplateId) => {
      if (id !== "software") {
        setFlow((current) => ({
          ...current,
          draft: toEditable(starterDraft(id)),
          from: "template",
        }));
        return;
      }
      // The software team is the default coding agents: made as they are.
      team.setCreating(id);
      try {
        const made = await team.createFromTemplate({ template: id });
        await opened(made, TEAM_TEMPLATES[id].label);
      } catch (error) {
        toast.error(messageOf(error, "Couldn't create the team."));
      } finally {
        team.setCreating(null);
      }
    },
    [opened, setFlow, team]
  );

  const create = useCallback(async () => {
    const { draft } = flow;
    if (!draft) {
      return;
    }
    const problem = draftProblem(draft);
    if (problem) {
      toast.error(problem);
      return;
    }
    team.setCreating("draft");
    try {
      const made = await team.createDraft({
        name: draft.name.trim(),
        charter: draft.charter.trim() || draft.name.trim(),
        agents: draft.agents.map(({ key: _key, ...agent }) => ({
          ...agent,
          name: agent.name.trim(),
          purpose: agent.purpose.trim(),
          instructions: agent.instructions.trim(),
        })),
      });
      await opened(made, draft.name.trim());
    } catch (error) {
      toast.error(messageOf(error, "Couldn't create the team."));
    } finally {
      team.setCreating(null);
    }
  }, [flow, opened, team]);

  const submit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      if (flow.draft) {
        create().catch(() => undefined);
        return;
      }
      if (flow.tab === "describe") {
        runDraft().catch(() => undefined);
      }
    },
    [create, flow.draft, flow.tab, runDraft]
  );
  const onTab = useCallback(
    (value: string) =>
      setFlow((current) => ({
        ...current,
        tab: value === "describe" ? "describe" : "gallery",
      })),
    [setFlow]
  );
  const describe = useCallback(
    () => setFlow((current) => ({ ...current, tab: "describe" })),
    [setFlow]
  );
  const onDescription = useCallback(
    (description: string) =>
      setFlow((current) => ({ ...current, description })),
    [setFlow]
  );
  const onDraftChange = useCallback(
    (draft: EditableDraft) => setFlow((current) => ({ ...current, draft })),
    [setFlow]
  );
  const back = useCallback(
    () => setFlow((current) => ({ ...current, draft: null, from: null })),
    [setFlow]
  );
  const pick = useCallback(
    (id: TeamTemplateId) => {
      pickTemplate(id).catch(() => undefined);
    },
    [pickTemplate]
  );
  const draftNow = useCallback(() => {
    runDraft().catch(() => undefined);
  }, [runDraft]);

  const busy = team.drafting || team.creating !== null;
  let body: ReactNode;
  let footer: ReactNode;
  if (flow.draft) {
    body = (
      <>
        {flow.from === "starter" ? (
          <p className="text-fg-2 bg-surface-2 rounded-lg px-3 py-2 text-xs">
            No AI was free to draft it, so this is the closest starter team.
            Edit it to fit.
          </p>
        ) : null}
        <TeamDraftPreview draft={flow.draft} onChange={onDraftChange} />
      </>
    );
    footer = (
      <>
        <Button disabled={busy} onClick={back} type="button" variant="ghost">
          Back
        </Button>
        <Button disabled={busy} type="submit">
          {team.creating === "draft" ? <Spinner /> : null}
          Create team
        </Button>
      </>
    );
  } else if (flow.tab === "describe") {
    body = (
      <DescribeStep
        description={flow.description}
        drafting={team.drafting}
        onDescription={onDescription}
        onDraft={draftNow}
        onManagerCreated={managerCreated}
      />
    );
    footer = (
      <>
        <Button onClick={onClose} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={busy || !flow.description.trim()} type="submit">
          {team.drafting ? <Spinner /> : <Icon icon={SparklesIcon} />}
          {team.drafting ? "Drafting…" : "Draft my team"}
        </Button>
      </>
    );
  } else {
    body = (
      <TeamGallery
        creating={
          team.creating === "draft" || team.creating === null
            ? null
            : team.creating
        }
        onDescribe={describe}
        onPick={pick}
      />
    );
    footer = (
      <Button onClick={onClose} type="button" variant="ghost">
        Cancel
      </Button>
    );
  }

  return (
    <form className="flex min-h-0 flex-col" onSubmit={submit}>
      <DialogHeader className="px-4 pt-3.5 text-left">
        <DialogTitle className="flex items-center gap-2">
          <Icon className="size-4" icon={UserGroupIcon} />
          New team
        </DialogTitle>
        <DialogDescription>
          A team is a lead and a few agents that take care of one kind of work.
          Handoff hands them that work.
        </DialogDescription>
        {flow.draft ? null : (
          <Tabs className="pt-2" onValueChange={onTab} value={flow.tab}>
            <TabsList>
              <TabsTrigger value="gallery">Start from a team</TabsTrigger>
              <TabsTrigger value="describe">Describe it</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 py-3.5">
        {body}
      </div>
      <DialogFooter className="border-t px-4 py-3 sm:items-center">
        {footer}
      </DialogFooter>
    </form>
  );
};

/** "New team" (open it with `openNewTeam()` from lib/team-create.ts). */
export const NewTeamDialog = ({
  description,
  onOpenChange,
  open,
  tab,
}: {
  description: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  tab: NewTeamTab;
}) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[min(680px,calc(100%-2rem))] gap-0 p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92vh] max-sm:max-w-full max-sm:rounded-t-[14px] max-sm:rounded-b-none">
        {open ? (
          <NewTeamForm initial={{ description, tab }} onClose={close} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
