import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  Add01Icon,
  Delete02Icon,
  PencilEdit02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import type { ChangeEvent, FormEvent, KeyboardEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { ProfileSection } from "#/components/team/profile/profile-section.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { MemoryEntry, MemoryOwnerArgs } from "#/lib/agent-memory.ts";
import { MEMORY_TEXT_MAX, memoryListQuery } from "#/lib/agent-memory.ts";
import { skillErrorMessage } from "#/lib/skills.ts";
import { useCanManageTeam } from "#/lib/team.ts";

// "Memory" on an agent's page and its team's page: the short facts and
// preferences it keeps with its remember tool (agentMemories.ts), its own
// and then its team's shared ones. People add, edit and delete them; a
// delete's toast has Undo, and every change is in "What changed".

const useUndoChange = () => {
  const undo = useMutation(api.agentFiles.undo);
  return useCallback(
    async (id: Id<"agentFileChanges">) => {
      try {
        await undo({ id });
      } catch (error) {
        toast.error(skillErrorMessage(error, "Couldn't undo that."));
      }
    },
    [undo]
  );
};

const MemoryRow = ({
  canManage,
  entry,
  team,
}: {
  canManage: boolean;
  entry: MemoryEntry;
  team: boolean;
}) => {
  const edit = useMutation(api.agentMemories.edit);
  const forget = useMutation(api.agentMemories.forget);
  const undo = useUndoChange();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputId = useId();

  const startEdit = useCallback(() => setDraft(entry.text), [entry.text]);
  const onDraftChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
    []
  );
  const cancel = useCallback(() => setDraft(null), []);

  const save = useCallback(async () => {
    if (draft === null) {
      return;
    }
    const text = draft.trim();
    if (text === entry.text || text.length === 0) {
      setDraft(null);
      return;
    }
    setBusy(true);
    try {
      await edit({
        id: entry._id,
        text,
        expectedRevision: entry.revision,
      });
      setDraft(null);
    } catch (error) {
      toast.error(skillErrorMessage(error, "Couldn't save that."));
    } finally {
      setBusy(false);
    }
  }, [draft, edit, entry._id, entry.revision, entry.text]);

  const remove = useCallback(async () => {
    setBusy(true);
    try {
      const changeId = await forget({ id: entry._id });
      toast.success(`Forgot “${entry.text}”`, {
        action: { label: "Undo", onClick: () => undo(changeId) },
      });
    } catch (error) {
      toast.error(skillErrorMessage(error, "Couldn't delete that."));
      setBusy(false);
    }
  }, [entry._id, entry.text, forget, undo]);

  const onSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      save();
    },
    [save]
  );
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    },
    [cancel]
  );

  if (draft !== null) {
    return (
      <li className="border-divider border-t px-3.5 py-2 first:border-t-0">
        <form className="flex items-center gap-2" onSubmit={onSubmit}>
          <label className="sr-only" htmlFor={inputId}>
            Edit memory
          </label>
          <Input
            autoFocus
            disabled={busy}
            id={inputId}
            maxLength={MEMORY_TEXT_MAX}
            onChange={onDraftChange}
            onKeyDown={onKeyDown}
            value={draft}
          />
          <Button disabled={busy} size="sm" type="submit">
            Save
          </Button>
          <Button onClick={cancel} size="sm" type="button" variant="ghost">
            Cancel
          </Button>
        </form>
      </li>
    );
  }

  const learnedIn = entry.sourceThreadKey
    ? `Learned in ${entry.sourceThreadKey}`
    : "Learned in a chat";
  const source = entry.addedBy === "agent" ? learnedIn : "Added on this page";
  return (
    <li
      className="group border-divider flex items-center gap-2 border-t px-3.5 py-2 first:border-t-0"
      data-memory-scope={team ? "team" : "agent"}
      data-slot="memory-entry"
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm [overflow-wrap:anywhere]">{entry.text}</p>
        <p className="text-fg-3 text-xs">{source}</p>
      </div>
      {canManage ? (
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <Button
            aria-label={`Edit “${entry.text}”`}
            disabled={busy}
            onClick={startEdit}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <Icon icon={PencilEdit02Icon} />
          </Button>
          <Button
            aria-label={`Delete “${entry.text}”`}
            disabled={busy}
            onClick={remove}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <Icon icon={Delete02Icon} />
          </Button>
        </div>
      ) : null}
    </li>
  );
};

const MemoryList = ({
  canManage,
  empty,
  entries,
  team,
}: {
  canManage: boolean;
  empty: string;
  entries: readonly MemoryEntry[];
  team: boolean;
}) => {
  if (entries.length === 0) {
    return <p className="text-fg-3 px-0.5 text-sm">{empty}</p>;
  }
  return (
    <ul className="bg-background overflow-hidden rounded-xl border">
      {entries.map((entry) => (
        <MemoryRow
          canManage={canManage}
          entry={entry}
          key={entry._id}
          team={team}
        />
      ))}
    </ul>
  );
};

const AddMemory = ({
  isRole,
  owner,
}: {
  isRole: boolean;
  owner: MemoryOwnerArgs;
}) => {
  const add = useMutation(api.agentMemories.add);
  const [text, setText] = useState("");
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const sharedId = useId();
  const onTextChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setText(event.target.value),
    []
  );
  const onSharedChange = useCallback(
    (next: boolean | "indeterminate") => setShared(next === true),
    []
  );
  const onSubmit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      const value = text.trim();
      if (!value) {
        return;
      }
      setBusy(true);
      try {
        await add({
          ...owner,
          text: value,
          scope: isRole && !shared ? "agent" : "team",
        });
        setText("");
      } catch (error) {
        toast.error(skillErrorMessage(error, "Couldn't add that."));
      } finally {
        setBusy(false);
      }
    },
    [add, isRole, owner, shared, text]
  );
  return (
    <form className="mt-2 flex flex-col gap-2" onSubmit={onSubmit}>
      <div className="flex items-center gap-2">
        <label className="sr-only" htmlFor={inputId}>
          Something to remember
        </label>
        <Input
          disabled={busy}
          id={inputId}
          maxLength={MEMORY_TEXT_MAX}
          onChange={onTextChange}
          placeholder="e.g. Invoices go in /Accounting"
          value={text}
        />
        <Button
          disabled={busy || text.trim().length === 0}
          type="submit"
          variant="outline"
        >
          <Icon icon={Add01Icon} />
          Add
        </Button>
      </div>
      {isRole ? (
        <div className="flex items-center gap-2">
          <Checkbox
            checked={shared}
            id={sharedId}
            onCheckedChange={onSharedChange}
          />
          <Label className="text-fg-2 text-sm font-normal" htmlFor={sharedId}>
            Share with the whole team
          </Label>
        </div>
      ) : null}
    </form>
  );
};

/** The Memory section: own entries, the team's, and an Add field. */
export const MemorySection = ({ owner }: { owner: MemoryOwnerArgs }) => {
  const canManage = useCanManageTeam();
  const { data } = useQuery(memoryListQuery(owner));
  const isRole = owner.kind === "role";
  if (data === undefined) {
    return (
      <ProfileSection title="Memory">
        <Skeleton className="h-14 rounded-xl" />
      </ProfileSection>
    );
  }
  const teamLabel = data.teamName ? `Shared with ${data.teamName}` : "Shared";
  return (
    <ProfileSection
      count={data.own.length + data.team.length}
      hint="What it remembers between runs. It saves facts as you tell them; you can change them here."
      title="Memory"
    >
      <div className="flex flex-col gap-3" data-slot="memory">
        {isRole ? (
          <MemoryList
            canManage={canManage}
            empty="Nothing yet. Tell it a fact or preference and it will remember."
            entries={data.own}
            team={false}
          />
        ) : null}
        <div className="flex flex-col gap-1.5">
          {isRole ? (
            <p className="text-fg-3 text-xs font-medium">{teamLabel}</p>
          ) : null}
          <MemoryList
            canManage={canManage}
            empty={
              isRole
                ? "Nothing shared yet."
                : "Nothing yet. Facts saved here reach every agent on the team."
            }
            entries={data.team}
            team
          />
        </div>
        {canManage ? <AddMemory isRole={isRole} owner={owner} /> : null}
      </div>
    </ProfileSection>
  );
};
