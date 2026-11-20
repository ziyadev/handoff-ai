import { cn } from "cn";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { LogoTile } from "#/components/brand/logo.tsx";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { EscalationTrigger } from "#/lib/mock-orchestrator.ts";
import { teammates } from "#/lib/mock-orchestrator.ts";
import { isViewerId, useViewer } from "#/lib/viewer.ts";

const TITLE_MAX = 40;

const ROW_ACTION =
  "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100";

const TriggerRow = ({
  trigger,
  onToggle,
  onEdit,
  onRemove,
}: {
  onEdit: (id: string) => void;
  onRemove: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
  trigger: EscalationTrigger;
}) => {
  const id = useId();
  const toggle = useCallback(
    (enabled: boolean) => onToggle(trigger.id, enabled),
    [onToggle, trigger.id]
  );
  const edit = useCallback(() => onEdit(trigger.id), [onEdit, trigger.id]);
  const remove = useCallback(
    () => onRemove(trigger.id),
    [onRemove, trigger.id]
  );
  return (
    <li
      className={cn(
        "group border-divider flex items-start gap-3 border-t px-3.5 py-2.5 first:border-t-0",
        !trigger.enabled && "[&_.trigger-body]:opacity-55"
      )}
    >
      <div className="trigger-body flex min-w-0 flex-1 flex-col gap-0.5">
        <label className="text-sm font-medium" htmlFor={id}>
          {trigger.title}
        </label>
        <p className="text-fg-2 text-xs">{trigger.description}</p>
      </div>
      <span className="flex">
        <Button
          aria-label={`Edit condition: ${trigger.title}`}
          className={ROW_ACTION}
          onClick={edit}
          size="icon-sm"
          variant="ghost"
        >
          <PencilIcon />
        </Button>
        <Button
          aria-label={`Delete condition: ${trigger.title}`}
          className={ROW_ACTION}
          onClick={remove}
          size="icon-sm"
          variant="ghost"
        >
          <Trash2Icon />
        </Button>
      </span>
      <Switch
        checked={trigger.enabled}
        className="mt-0.5"
        id={id}
        onCheckedChange={toggle}
      />
    </li>
  );
};

interface TriggerDraft {
  description: string;
  title: string;
}

/** Shared by "Add condition" and editing an existing one in place. */
const TriggerForm = ({
  initial,
  submitLabel,
  onSave,
  onCancel,
}: {
  initial?: TriggerDraft;
  onCancel: () => void;
  onSave: (draft: TriggerDraft) => void;
  submitLabel: string;
}) => {
  const id = useId();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const onTitle = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
    []
  );
  const onDescription = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      setDescription(event.target.value),
    []
  );
  const save = useCallback(() => {
    if (!(title.trim() && description.trim())) {
      toast.error("Give the condition a title and a description");
      return;
    }
    onSave({ title: title.trim(), description: description.trim() });
  }, [description, onSave, title]);

  return (
    <div className="bg-sunken border-divider flex flex-col gap-2.5 border-t px-3.5 py-3">
      <label className="sr-only" htmlFor={`${id}-title`}>
        Title
      </label>
      <Input
        autoFocus
        className="h-7 text-sm font-medium"
        id={`${id}-title`}
        maxLength={TITLE_MAX}
        onChange={onTitle}
        placeholder="Title, e.g. Customer data"
        value={title}
      />
      <label className="sr-only" htmlFor={`${id}-description`}>
        Description
      </label>
      <Textarea
        className="min-h-16 text-sm"
        id={`${id}-description`}
        onChange={onDescription}
        placeholder="When should the orchestrator stop and ask? e.g. A worker wants to read or export customer emails."
        value={description}
      />
      <span className="flex justify-end gap-1.5">
        <Button onClick={onCancel} size="sm" variant="ghost">
          Cancel
        </Button>
        <Button onClick={save} size="sm">
          {submitLabel}
        </Button>
      </span>
    </div>
  );
};

export type EscalateTo = "lead" | "on-call";

const isEscalateTo = (value: string): value is EscalateTo =>
  value === "lead" || value === "on-call";

interface EscalationSettingsProps {
  /** Specialists only: who hears first, the lead or the on-call person. */
  escalateTo?: EscalateTo;
  onCall: string;
  onEscalateTo?: (value: EscalateTo) => void;
  onOnCall: (id: string) => void;
  onTriggers: (triggers: EscalationTrigger[]) => void;
  triggers: EscalationTrigger[];
}

export const EscalationSettings = ({
  triggers,
  onCall,
  onTriggers,
  onOnCall,
  escalateTo,
  onEscalateTo,
}: EscalationSettingsProps) => {
  const id = useId();
  const toLead = escalateTo === "lead";
  const changeEscalateTo = useCallback(
    (value: string) => {
      if (isEscalateTo(value)) {
        onEscalateTo?.(value);
      }
    },
    [onEscalateTo]
  );
  const viewer = useViewer();
  const people = teammates.map((person) =>
    isViewerId(person.id)
      ? { ...person, name: viewer.name, image: viewer.image }
      : { ...person, image: null }
  );
  const toggle = useCallback(
    (triggerId: string, enabled: boolean) =>
      onTriggers(
        triggers.map((trigger) =>
          trigger.id === triggerId ? { ...trigger, enabled } : trigger
        )
      ),
    [onTriggers, triggers]
  );
  const [adding, setAdding] = useState(false);
  const remove = useCallback(
    (triggerId: string) =>
      onTriggers(triggers.filter((trigger) => trigger.id !== triggerId)),
    [onTriggers, triggers]
  );
  const add = useCallback(
    (draft: TriggerDraft) => {
      onTriggers([
        ...triggers,
        { ...draft, id: `e-${Date.now()}`, enabled: true },
      ]);
      setAdding(false);
    },
    [onTriggers, triggers]
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const saveEdit = useCallback(
    (draft: TriggerDraft) => {
      onTriggers(
        triggers.map((trigger) =>
          trigger.id === editingId ? { ...trigger, ...draft } : trigger
        )
      );
      setEditingId(null);
    },
    [editingId, onTriggers, triggers]
  );
  const startEditing = useCallback((triggerId: string) => {
    setEditingId(triggerId);
    setAdding(false);
  }, []);
  const stopEditing = useCallback(() => setEditingId(null), []);
  const startAdding = useCallback(() => {
    setAdding(true);
    setEditingId(null);
  }, []);
  const stopAdding = useCallback(() => setAdding(false), []);

  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-xl border">
        {escalateTo ? (
          <div className="border-divider flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3.5 py-3">
            <div className="min-w-0 flex-1 basis-[220px]">
              <p className="text-sm font-medium" id={`${id}-to`}>
                Escalate to
              </p>
              <p className="text-fg-2 text-xs">
                Who hears first when this orchestrator is stuck or needs an
                approval.
              </p>
            </div>
            <ToggleGroup
              aria-labelledby={`${id}-to`}
              onValueChange={changeEscalateTo}
              type="single"
              value={escalateTo}
            >
              <ToggleGroupItem value="lead">
                <LogoTile size={14} />
                Handoff
              </ToggleGroupItem>
              <ToggleGroupItem value="on-call">On-call person</ToggleGroupItem>
            </ToggleGroup>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3">
          <div className="min-w-0 flex-1 basis-[220px]">
            <label className="text-sm font-medium" htmlFor={`${id}-oncall`}>
              {toLead ? "Fallback on call" : "On call"}
            </label>
            <p className="text-fg-2 text-xs">
              {toLead
                ? "Handoff pulls them in when it can't decide on its own."
                : "Gets approvals and questions first. Others in the thread are mentioned if there's no reply in 15 minutes."}
            </p>
          </div>
          <Select onValueChange={onOnCall} value={onCall}>
            <SelectTrigger className="w-[180px]" id={`${id}-oncall`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {people.map((person) => (
                <SelectItem key={person.id} value={person.id}>
                  <UserAvatar
                    color={person.color}
                    image={person.image}
                    name={person.name}
                    size={18}
                  />
                  {person.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div>
        <p className="mb-2 text-sm font-medium">
          {toLead ? "Pull in Handoff when" : "Pull in a human when"}
        </p>
        <div className="overflow-hidden rounded-xl border">
          <ul aria-label="Conditions that pull in a human">
            {triggers.map((trigger) =>
              trigger.id === editingId ? (
                <li
                  className="border-divider border-t first:border-t-0 [&>div]:border-t-0"
                  key={trigger.id}
                >
                  <TriggerForm
                    initial={trigger}
                    onCancel={stopEditing}
                    onSave={saveEdit}
                    submitLabel="Save"
                  />
                </li>
              ) : (
                <TriggerRow
                  key={trigger.id}
                  onEdit={startEditing}
                  onRemove={remove}
                  onToggle={toggle}
                  trigger={trigger}
                />
              )
            )}
          </ul>
          {adding ? (
            <TriggerForm
              onCancel={stopAdding}
              onSave={add}
              submitLabel="Add condition"
            />
          ) : (
            <button
              className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground focus-visible:bg-surface-2 flex h-[34px] w-full items-center gap-1.5 border-t px-3.5 text-sm transition-colors outline-none"
              onClick={startAdding}
              type="button"
            >
              <PlusIcon aria-hidden="true" className="size-3.5" />
              Add condition
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
