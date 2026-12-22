import {
  Add01Icon,
  Delete02Icon,
  Edit02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { EscalateTo, Escalation } from "#/lib/team-types.ts";

const TITLE_MAX = 40;

const ROW_ACTION =
  "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100";

const TriggerRow = ({
  trigger,
  readOnly,
  onToggle,
  onEdit,
  onRemove,
}: {
  onEdit: (key: string) => void;
  onRemove: (key: string) => void;
  onToggle: (key: string, enabled: boolean) => void;
  readOnly: boolean;
  trigger: Escalation;
}) => {
  const id = useId();
  const toggle = useCallback(
    (enabled: boolean) => onToggle(trigger.key, enabled),
    [onToggle, trigger.key]
  );
  const edit = useCallback(() => onEdit(trigger.key), [onEdit, trigger.key]);
  const remove = useCallback(
    () => onRemove(trigger.key),
    [onRemove, trigger.key]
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
      <span className={cn("flex", readOnly && "hidden")}>
        <Button
          aria-label={`Edit condition: ${trigger.title}`}
          className={ROW_ACTION}
          onClick={edit}
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={Edit02Icon} />
        </Button>
        <Button
          aria-label={`Delete condition: ${trigger.title}`}
          className={ROW_ACTION}
          onClick={remove}
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={Delete02Icon} />
        </Button>
      </span>
      <Switch
        checked={trigger.enabled}
        className="mt-0.5"
        disabled={readOnly}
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

const AddConditionFooter = ({
  adding,
  onAdd,
  onCancel,
  onStart,
}: {
  adding: boolean;
  onAdd: (draft: TriggerDraft) => void;
  onCancel: () => void;
  onStart: () => void;
}) =>
  adding ? (
    <TriggerForm
      onCancel={onCancel}
      onSave={onAdd}
      submitLabel="Add condition"
    />
  ) : (
    <button
      className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground focus-visible:bg-surface-2 flex h-[34px] w-full items-center gap-1.5 border-t px-3.5 text-sm transition-colors outline-none"
      onClick={onStart}
      type="button"
    >
      <Icon aria-hidden="true" className="size-3.5" icon={Add01Icon} />
      Add condition
    </button>
  );

/** A workspace member who can be on call. */
export interface OnCallOption {
  image: string | null;
  name: string;
  userId: string;
}

const NOBODY = "nobody";

const isEscalateTo = (value: string): value is EscalateTo =>
  value === "lead" || value === "on-call";

interface EscalationSettingsProps {
  /** Specialists only: who hears first, the lead or the on-call person. */
  escalateTo?: EscalateTo;
  members: OnCallOption[];
  onCall: string | undefined;
  onEscalateTo?: (value: EscalateTo) => void;
  onOnCall: (userId: string | undefined) => void;
  onTriggers: (triggers: Escalation[]) => void;
  readOnly: boolean;
  triggers: Escalation[];
}

const triggerKey = (triggers: Escalation[]) => {
  const keys = new Set(triggers.map((trigger) => trigger.key));
  let index = triggers.length + 1;
  while (keys.has(`e${index}`)) {
    index += 1;
  }
  return `e${index}`;
};

export const EscalationSettings = ({
  triggers,
  members,
  onCall,
  readOnly,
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
  // A stored on-call who left the workspace still shows, as "Former member".
  const options =
    onCall && !members.some((member) => member.userId === onCall)
      ? [...members, { userId: onCall, name: "Former member", image: null }]
      : members;
  const changeOnCall = useCallback(
    (value: string) => onOnCall(value === NOBODY ? undefined : value),
    [onOnCall]
  );
  const toggle = useCallback(
    (key: string, enabled: boolean) =>
      onTriggers(
        triggers.map((trigger) =>
          trigger.key === key ? { ...trigger, enabled } : trigger
        )
      ),
    [onTriggers, triggers]
  );
  const [adding, setAdding] = useState(false);
  const remove = useCallback(
    (key: string) =>
      onTriggers(triggers.filter((trigger) => trigger.key !== key)),
    [onTriggers, triggers]
  );
  const add = useCallback(
    (draft: TriggerDraft) => {
      onTriggers([
        ...triggers,
        { ...draft, key: triggerKey(triggers), enabled: true },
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
          trigger.key === editingId ? { ...trigger, ...draft } : trigger
        )
      );
      setEditingId(null);
    },
    [editingId, onTriggers, triggers]
  );
  const startEditing = useCallback((key: string) => {
    setEditingId(key);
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
                Whose on-call is pulled in when this orchestrator needs an
                approval or hits a budget: Handoff's, or its own.
              </p>
            </div>
            <ToggleGroup
              aria-labelledby={`${id}-to`}
              disabled={readOnly}
              onValueChange={changeEscalateTo}
              type="single"
              value={escalateTo}
            >
              <ToggleGroupItem value="lead">
                <LeadAvatar size={14} />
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
                ? "Pulled in when Handoff has nobody on call."
                : "Gets budget notices and failed threads. Approvals reach the thread's people at once, and them too if still open after 15 minutes."}
            </p>
          </div>
          <Select
            disabled={readOnly}
            onValueChange={changeOnCall}
            value={onCall ?? NOBODY}
          >
            <SelectTrigger className="w-[200px]" id={`${id}-oncall`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectGroup>
                <SelectItem value={NOBODY}>Nobody</SelectItem>
              </SelectGroup>
              {options.length > 0 ? <SelectSeparator /> : null}
              <SelectGroup>
                {options.map((person) => (
                  <SelectItem key={person.userId} value={person.userId}>
                    <UserAvatar
                      image={person.image}
                      name={person.name}
                      size={18}
                      userId={person.userId}
                    />
                    {person.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div>
        <p className="text-sm font-medium">
          {toLead ? "Pull in Handoff when" : "Pull in a human when"}
        </p>
        <p className="text-fg-3 mb-2 text-xs">
          Budget warning and Repeated failures are checked automatically. The
          orchestrator judges the others and asks before acting.
        </p>
        <div className="overflow-hidden rounded-xl border">
          <ul aria-label="Conditions that pull in a human">
            {triggers.map((trigger) =>
              trigger.key === editingId ? (
                <li
                  className="border-divider border-t first:border-t-0 [&>div]:border-t-0"
                  key={trigger.key}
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
                  key={trigger.key}
                  onEdit={startEditing}
                  onRemove={remove}
                  onToggle={toggle}
                  readOnly={readOnly}
                  trigger={trigger}
                />
              )
            )}
          </ul>
          {readOnly ? null : (
            <AddConditionFooter
              adding={adding}
              onAdd={add}
              onCancel={stopAdding}
              onStart={startAdding}
            />
          )}
        </div>
      </div>
    </div>
  );
};
