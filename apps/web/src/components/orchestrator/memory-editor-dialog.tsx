import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { MemoryEntry, MemoryKind } from "#/lib/orchestrator-memory.ts";
import {
  MEMORY_KIND_LABELS,
  MEMORY_LIMITS,
  useCreateMemory,
  useUpdateMemory,
} from "#/lib/orchestrator-memory.ts";
import { isConflict, toastTeamError } from "#/lib/team.ts";
import type { OrchestratorId } from "#/lib/team-types.ts";

// Add or edit one memory entry: a fact, a lesson, or a skill (name, when to
// use it, markdown steps). Edits send the revision they started from, so a
// concurrent change (a person or the orchestrator itself) is never lost.

const KINDS: MemoryKind[] = ["fact", "lesson", "skill"];

const BODY_LABEL: Record<MemoryKind, string> = {
  fact: "What to remember",
  lesson: "The lesson",
  skill: "Steps (markdown)",
};

const BODY_PLACEHOLDER: Record<MemoryKind, string> = {
  fact: "Dana reviews every billing change; ask her before merging.",
  lesson:
    "The e2e job flakes on its first run. Re-run once before calling CI red.",
  skill:
    "1. Read the stack trace.\n2. Delegate a read-only investigation.\n3. Fix with a regression test.",
};

interface MemoryEditorDialogProps {
  /** The entry to edit; absent to add a new one. */
  entry?: MemoryEntry;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  orchestratorId: OrchestratorId;
  orchestratorName: string;
}

interface DraftState {
  body: string;
  kind: MemoryKind;
  shared: boolean;
  title: string;
  whenToUse: string;
}

type TextField = "body" | "title" | "whenToUse";
type TextInput = HTMLInputElement | HTMLTextAreaElement;

const draftOf = (entry: MemoryEntry | undefined): DraftState => ({
  body: entry?.body ?? "",
  kind: entry?.kind ?? "fact",
  shared: entry ? entry.orchestratorId === undefined : false,
  title: entry?.title ?? "",
  whenToUse: entry?.whenToUse ?? "",
});

const bodyMaxOf = (kind: MemoryKind) =>
  kind === "skill" ? MEMORY_LIMITS.steps : MEMORY_LIMITS.note;

const CharCount = ({ max, value }: { max: number; value: string }) => (
  <span
    className={
      value.length > max
        ? "text-red text-xs tabular-nums"
        : "text-fg-3 text-xs tabular-nums"
    }
  >
    {value.length}/{max}
  </span>
);

const EditorForm = ({
  entry,
  onDone,
  orchestratorId,
  orchestratorName,
}: {
  entry?: MemoryEntry;
  onDone: () => void;
  orchestratorId: OrchestratorId;
  orchestratorName: string;
}) => {
  const ids = {
    body: useId(),
    kind: useId(),
    shared: useId(),
    title: useId(),
    when: useId(),
  };
  const [draft, setDraft] = useState(() => draftOf(entry));
  const [pending, setPending] = useState(false);
  const create = useCreateMemory();
  const update = useUpdateMemory();
  const isSkill = draft.kind === "skill";
  const bodyMax = bodyMaxOf(draft.kind);
  const invalid =
    draft.title.trim() === "" ||
    draft.body.trim() === "" ||
    draft.title.length > MEMORY_LIMITS.title ||
    draft.body.length > bodyMax ||
    (isSkill &&
      (draft.whenToUse.trim() === "" ||
        draft.whenToUse.length > MEMORY_LIMITS.whenToUse));

  const onShared = useCallback(
    (shared: boolean) => setDraft((current) => ({ ...current, shared })),
    []
  );
  const onText = useCallback((event: ChangeEvent<TextInput>) => {
    const key = event.target.name as TextField;
    const { value } = event.target;
    setDraft((current) => ({ ...current, [key]: value }));
  }, []);

  const onKind = useCallback((value: string) => {
    if (value) {
      setDraft((current) => ({ ...current, kind: value as MemoryKind }));
    }
  }, []);

  const save = async () => {
    const whenToUse = isSkill ? draft.whenToUse.trim() : undefined;
    if (entry) {
      await update({
        id: entry._id,
        expectedRevision: entry.revision,
        title: draft.title.trim(),
        body: draft.body.trim(),
        ...(whenToUse ? { whenToUse } : {}),
      });
      toast.success(`${MEMORY_KIND_LABELS[draft.kind]} saved`);
      return;
    }
    const result = await create({
      kind: draft.kind,
      title: draft.title.trim(),
      body: draft.body.trim(),
      ...(whenToUse ? { whenToUse } : {}),
      ...(draft.shared ? {} : { orchestratorId }),
    });
    const verb = result.created ? "added" : "updated (same name)";
    toast.success(`${MEMORY_KIND_LABELS[draft.kind]} ${verb}`);
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (invalid || pending) {
      return;
    }
    setPending(true);
    try {
      await save();
      onDone();
    } catch (error) {
      if (isConflict(error)) {
        toast.error(
          "Someone changed this entry while you were editing. Close and reopen it to see the latest."
        );
      } else {
        toastTeamError(error, "Couldn't save this entry.");
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="flex min-h-0 flex-col" onSubmit={onSubmit}>
      <div className="flex flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
        {entry ? null : (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium" id={ids.kind}>
              Kind
            </span>
            <ToggleGroup
              aria-labelledby={ids.kind}
              onValueChange={onKind}
              type="single"
              value={draft.kind}
            >
              {KINDS.map((kind) => (
                <ToggleGroupItem key={kind} value={kind}>
                  {MEMORY_KIND_LABELS[kind]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-sm font-medium" htmlFor={ids.title}>
              {isSkill ? "Skill name" : "Title"}
            </label>
            <CharCount max={MEMORY_LIMITS.title} value={draft.title} />
          </div>
          <Input
            autoFocus
            id={ids.title}
            name="title"
            onChange={onText}
            placeholder={
              isSkill ? "Triage a Sentry alert" : "Dana reviews billing changes"
            }
            value={draft.title}
          />
        </div>
        {isSkill ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-sm font-medium" htmlFor={ids.when}>
                When to use it
              </label>
              <CharCount
                max={MEMORY_LIMITS.whenToUse}
                value={draft.whenToUse}
              />
            </div>
            <Input
              id={ids.when}
              name="whenToUse"
              onChange={onText}
              placeholder="A Sentry error signal opens a thread."
              value={draft.whenToUse}
            />
            <p className="text-fg-3 text-xs">
              The orchestrator sees only the name and this line until it loads
              the skill.
            </p>
          </div>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-sm font-medium" htmlFor={ids.body}>
              {BODY_LABEL[draft.kind]}
            </label>
            <CharCount max={bodyMax} value={draft.body} />
          </div>
          <Textarea
            className={isSkill ? "min-h-[180px] font-mono text-sm" : undefined}
            id={ids.body}
            name="body"
            onChange={onText}
            placeholder={BODY_PLACEHOLDER[draft.kind]}
            value={draft.body}
          />
        </div>
        {entry ? null : (
          <div className="flex items-center gap-4 rounded-xl border px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <label className="text-sm font-medium" htmlFor={ids.shared}>
                Share with every orchestrator
              </label>
              <p className="text-fg-2 text-xs">
                When off, only {orchestratorName} reads it.
              </p>
            </div>
            <Switch
              checked={draft.shared}
              id={ids.shared}
              onCheckedChange={onShared}
            />
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 border-t px-4 py-3">
        <span className="flex-1" />
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={invalid || pending} type="submit">
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
};

export const MemoryEditorDialog = ({
  entry,
  onOpenChange,
  open,
  orchestratorId,
  orchestratorName,
}: MemoryEditorDialogProps) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const title = entry
    ? `Edit ${MEMORY_KIND_LABELS[entry.kind].toLowerCase()}`
    : "Add to memory";
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[min(620px,calc(100%-2rem))] gap-0 p-0">
        <div className="flex flex-col gap-1 px-4 pt-3.5 pr-12">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="text-fg-2 text-sm">
            The orchestrator reads its memory before it plans. Changes are in
            the audit log.
          </DialogDescription>
        </div>
        {open ? (
          <EditorForm
            entry={entry}
            key={entry?._id ?? "new"}
            onDone={close}
            orchestratorId={orchestratorId}
            orchestratorName={orchestratorName}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
