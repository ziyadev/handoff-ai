import type {
  DraftAgent,
  TeamDraft,
} from "@handoff/backend/convex/teamDraftModel";
import {
  DRAFT_AGENTS_MAX,
  DRAFT_AGENTS_MIN,
  DRAFT_CHARTER_MAX,
  DRAFT_INSTRUCTIONS_MAX,
  DRAFT_NAME_MAX,
  DRAFT_PURPOSE_MAX,
} from "@handoff/backend/convex/teamDraftModel";
import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import type { ChangeEvent } from "react";
import { useCallback, useId } from "react";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";

// The drafted team, editable before it's created (P0-4): the team's name and
// what it owns, then one card per agent (name, purpose, instructions, whether
// it makes files), each removable, and "Add agent".

export interface EditableAgent extends DraftAgent {
  /** Stable while the list changes (React key). */
  key: string;
}

export interface EditableDraft {
  agents: EditableAgent[];
  charter: string;
  name: string;
}

let nextKey = 0;
const newKey = () => {
  nextKey += 1;
  return `agent-${nextKey}`;
};

export const toEditable = (draft: TeamDraft): EditableDraft => ({
  name: draft.name,
  charter: draft.charter,
  agents: draft.agents.map((agent) => ({ ...agent, key: newKey() })),
});

export const blankAgent = (): EditableAgent => ({
  key: newKey(),
  name: "",
  purpose: "",
  instructions: "",
  makesFiles: true,
});

/** What still stops "Create team", in plain words (null: ready). */
export const draftProblem = (draft: EditableDraft): string | null => {
  if (!draft.name.trim()) {
    return "Give the team a name.";
  }
  if (draft.agents.length < DRAFT_AGENTS_MIN) {
    return "Add at least one agent.";
  }
  const unfinished = draft.agents.find(
    (agent) =>
      !(agent.name.trim() && agent.purpose.trim() && agent.instructions.trim())
  );
  return unfinished
    ? "Every agent needs a name, a purpose and instructions."
    : null;
};

const AgentCard = ({
  agent,
  canRemove,
  onChange,
  onRemove,
}: {
  agent: EditableAgent;
  canRemove: boolean;
  onChange: (key: string, patch: Partial<DraftAgent>) => void;
  onRemove: (key: string) => void;
}) => {
  const id = useId();
  const { key } = agent;
  const changeName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange(key, { name: event.target.value }),
    [key, onChange]
  );
  const changePurpose = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange(key, { purpose: event.target.value }),
    [key, onChange]
  );
  const changeInstructions = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      onChange(key, { instructions: event.target.value }),
    [key, onChange]
  );
  const changeFiles = useCallback(
    (checked: boolean) => onChange(key, { makesFiles: checked }),
    [key, onChange]
  );
  const remove = useCallback(() => onRemove(key), [key, onRemove]);
  const label = agent.name.trim() || "New agent";
  return (
    <li className="bg-card flex flex-col gap-2 rounded-xl border p-3">
      <div className="flex items-center gap-2">
        <RoleAvatar role={{ name: label }} size="md" />
        <Input
          aria-label={`${label}: name`}
          className="h-8 min-w-0 flex-1 font-medium"
          maxLength={DRAFT_NAME_MAX}
          onChange={changeName}
          placeholder="Name, e.g. Reply writer"
          value={agent.name}
        />
        {canRemove ? (
          <Button
            aria-label={`Remove ${label}`}
            onClick={remove}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <Icon icon={Cancel01Icon} />
          </Button>
        ) : null}
      </div>
      <Input
        aria-label={`${label}: what it does`}
        className="h-8"
        maxLength={DRAFT_PURPOSE_MAX}
        onChange={changePurpose}
        placeholder="What it does, in one sentence"
        value={agent.purpose}
      />
      <Textarea
        aria-label={`${label}: instructions`}
        className="min-h-20 text-sm"
        maxLength={DRAFT_INSTRUCTIONS_MAX}
        onChange={changeInstructions}
        placeholder="How it should do the work"
        value={agent.instructions}
      />
      <label
        className="text-fg-2 flex items-center gap-2 text-xs"
        htmlFor={`${id}-files`}
      >
        <Switch
          checked={agent.makesFiles}
          id={`${id}-files`}
          onCheckedChange={changeFiles}
        />
        {agent.makesFiles
          ? "Makes and changes files"
          : "Only reads and researches"}
      </label>
    </li>
  );
};

export const TeamDraftPreview = ({
  draft,
  onChange,
}: {
  draft: EditableDraft;
  onChange: (next: EditableDraft) => void;
}) => {
  const id = useId();
  const changeName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange({ ...draft, name: event.target.value }),
    [draft, onChange]
  );
  const changeCharter = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      onChange({ ...draft, charter: event.target.value }),
    [draft, onChange]
  );
  const changeAgent = useCallback(
    (key: string, patch: Partial<DraftAgent>) =>
      onChange({
        ...draft,
        agents: draft.agents.map((agent) =>
          agent.key === key ? { ...agent, ...patch } : agent
        ),
      }),
    [draft, onChange]
  );
  const removeAgent = useCallback(
    (key: string) =>
      onChange({
        ...draft,
        agents: draft.agents.filter((agent) => agent.key !== key),
      }),
    [draft, onChange]
  );
  const addAgent = useCallback(
    () => onChange({ ...draft, agents: [...draft.agents, blankAgent()] }),
    [draft, onChange]
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-medium" htmlFor={`${id}-name`}>
          Team name
        </label>
        <Input
          id={`${id}-name`}
          maxLength={DRAFT_NAME_MAX}
          onChange={changeName}
          value={draft.name}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-medium" htmlFor={`${id}-charter`}>
          What this team owns
        </label>
        <Textarea
          className="min-h-16 text-sm"
          id={`${id}-charter`}
          maxLength={DRAFT_CHARTER_MAX}
          onChange={changeCharter}
          value={draft.charter}
        />
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">
          Agents{" "}
          <span className="text-fg-3 font-normal">
            · Edit anything; you can change it all later too.
          </span>
        </span>
        <ul aria-label="Agents" className="flex flex-col gap-2">
          {draft.agents.map((agent) => (
            <AgentCard
              agent={agent}
              canRemove={draft.agents.length > DRAFT_AGENTS_MIN}
              key={agent.key}
              onChange={changeAgent}
              onRemove={removeAgent}
            />
          ))}
        </ul>
        {draft.agents.length < DRAFT_AGENTS_MAX ? (
          <Button
            className="self-start"
            onClick={addAgent}
            size="sm"
            type="button"
            variant="secondary"
          >
            <Icon icon={Add01Icon} />
            Add agent
          </Button>
        ) : null}
      </div>
    </div>
  );
};
