import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { NOTE_TEXT_MAX } from "@handoff/backend/convex/threadModel";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import type { OrchestratorView } from "#/lib/team-types.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

type TeamNote = FunctionReturnType<typeof api.orchestratorMemory.list>[number];

const NoteRow = ({
  isLead,
  note,
  onRemove,
}: {
  isLead: boolean;
  note: TeamNote;
  onRemove: (note: TeamNote) => void;
}) => {
  const remove = useCallback(() => onRemove(note), [note, onRemove]);
  const scope = [
    isLead || note.orchestratorId ? undefined : "Every orchestrator",
    "repoFullName" in note ? `Only ${note.repoFullName}` : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
  return (
    <li className="flex items-start gap-2 py-2 pr-2 pl-3.5">
      <span className="min-w-0 flex-1 py-0.5">
        <span className="block text-base [overflow-wrap:anywhere]">
          {note.text}
        </span>
        {scope ? <span className="text-fg-3 text-xs">{scope}</span> : null}
      </span>
      <Button
        aria-label={`Remove note: ${note.text}`}
        onClick={remove}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={Cancel01Icon} />
      </Button>
    </li>
  );
};

interface TeamNotesProps {
  orchestrator: Pick<OrchestratorView, "_id" | "isLead" | "name">;
}

/**
 * What an orchestrator remembers between threads (`agent:manage` only). Notes
 * added on the lead's page apply to every orchestrator.
 */
export const TeamNotes = ({ orchestrator }: TeamNotesProps) => {
  const { _id: orchestratorId, isLead, name } = orchestrator;
  const { data: notes } = useQuery(
    convexQuery(api.orchestratorMemory.list, { orchestratorId })
  );
  const add = useMutation(api.orchestratorMemory.add);
  const archive = useMutation(api.orchestratorMemory.archive);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setText(event.target.value),
    []
  );
  const save = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setSaving(true);
      try {
        await add({
          text: text.trim(),
          ...(isLead ? {} : { orchestratorId }),
        });
        setText("");
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't save the note. Try again.")
        );
      } finally {
        setSaving(false);
      }
    },
    [add, isLead, orchestratorId, text]
  );
  const onRemove = useCallback(
    (note: TeamNote) => {
      const undo = () => {
        add({
          text: note.text,
          orchestratorId: note.orchestratorId as
            | Id<"orchestrators">
            | undefined,
          repositoryId: note.repositoryId,
        }).catch((error: unknown) => {
          toast.error(threadErrorMessage(error, "Couldn't restore the note."));
        });
      };
      archive({ noteId: note._id })
        .then(() =>
          toast("Note removed", { action: { label: "Undo", onClick: undo } })
        )
        .catch((error: unknown) => {
          toast.error(
            threadErrorMessage(error, "Couldn't remove the note. Try again.")
          );
        });
    },
    [add, archive]
  );

  return (
    <section aria-labelledby="team-notes" className="mt-8">
      <h2 className="text-md font-semibold" id="team-notes">
        Team notes
      </h2>
      <p className="text-fg-2 mb-3 text-sm">
        {isLead
          ? "Every orchestrator reads these before it starts on a thread."
          : `${name} reads these before it starts on a thread.`}
      </p>
      <div className="bg-card overflow-hidden rounded-xl border">
        {notes && notes.length > 0 ? (
          <ul className="divide-divider border-divider divide-y border-b">
            {notes.map((note) => (
              <NoteRow
                isLead={isLead}
                key={note._id}
                note={note}
                onRemove={onRemove}
              />
            ))}
          </ul>
        ) : null}
        <form className="flex items-center gap-2 p-2" onSubmit={save}>
          <Input
            aria-label="New team note"
            maxLength={NOTE_TEXT_MAX}
            onChange={onChange}
            placeholder="We use bun, never npm"
            value={text}
          />
          <Button
            disabled={saving || text.trim().length === 0}
            type="submit"
            variant="secondary"
          >
            Add note
          </Button>
        </form>
      </div>
    </section>
  );
};
