import {
  FOLDER_GLOB_MAX,
  FOLDER_PATH_MAX,
  MAX_PER_MINUTE_MAX,
  SETTLE_SECONDS_MAX,
} from "@handoff/backend/convex/routineModel";
import { FILE_TYPE_LABELS } from "@handoff/backend/convex/routineTriggers";
import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  FolderOpenIcon,
  InboxIcon,
  PlayIcon,
  TableIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { FormField, ToggleRow } from "#/components/agent-roles/edit-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { useBrowseFolder } from "#/lib/local-folders.ts";
import type {
  FolderChange,
  FolderDraft,
  FolderFileType,
  TaskOutcome,
  TriggerDraft,
  TriggerKind,
} from "#/lib/routine-triggers.ts";

// The "When…" picker of the routine sheet: plain-words radio cards (native
// radios, so arrow keys move the choice; DESIGN.md 14.4 card recipe), then
// the chosen trigger's settings. Folder watching is desktop-only: the
// files are on this computer.

interface WhenOption {
  description: string;
  icon: AppIcon;
  kind: TriggerKind;
  label: string;
}

const WHEN_OPTIONS: readonly WhenOption[] = [
  {
    kind: "schedule",
    label: "On a schedule",
    description: "Every morning, every Monday, once a month…",
    icon: Calendar03Icon,
  },
  {
    kind: "folder",
    label: "When a file appears in a folder",
    description: "A download, a scan, a photo: the agent picks it up.",
    icon: FolderOpenIcon,
  },
  {
    kind: "form_entry",
    label: "When a form gets a new entry",
    description: "Someone fills in a Handoff form or adds a table row.",
    icon: TableIcon,
  },
  {
    kind: "task_finished",
    label: "When a task finishes",
    description: "Follow up after any task is done or fails.",
    icon: CheckmarkCircle02Icon,
  },
  {
    kind: "inbox_message",
    label: "When I get a message in the Inbox",
    description: "Sort, summarise or answer what lands there.",
    icon: InboxIcon,
  },
  {
    kind: "manual",
    label: "Only when I press Run now",
    description: "Keep it ready and start it yourself.",
    icon: PlayIcon,
  },
];

/** The options this app offers (folders only on the desktop app). */
const shownOptions = (current: TriggerKind) =>
  WHEN_OPTIONS.filter(
    (option) => option.kind !== "folder" || IS_DESKTOP || current === "folder"
  );

const FILE_TYPES: readonly FolderFileType[] = [
  "any",
  "pdf",
  "images",
  "documents",
  "custom",
];

const CHANGE_LABELS: Record<FolderChange, string> = {
  added: "A file is added",
  changed: "A file changes",
  deleted: "A file is removed",
};
const CHANGES: readonly FolderChange[] = ["added", "changed", "deleted"];

const OUTCOME_LABELS: Record<TaskOutcome, string> = {
  any: "Done or failed",
  done: "Only when done",
  failed: "Only when it fails",
};
const OUTCOMES: readonly TaskOutcome[] = ["any", "done", "failed"];

const isFileType = (value: string): value is FolderFileType =>
  FILE_TYPES.some((type) => type === value);
const isOutcome = (value: string): value is TaskOutcome =>
  OUTCOMES.some((outcome) => outcome === value);

const WhenCard = ({
  checked,
  name,
  onSelect,
  option,
}: {
  checked: boolean;
  name: string;
  onSelect: (kind: TriggerKind) => void;
  option: WhenOption;
}) => {
  const onChange = useCallback(
    () => onSelect(option.kind),
    [onSelect, option.kind]
  );
  return (
    <label
      className={cn(
        "bg-background flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-[border-color,box-shadow]",
        "hover:border-border-strong has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked && "border-primary shadow-[0_0_0_3px_var(--brand-soft)]"
      )}
      data-testid={`when-${option.kind}`}
    >
      <input
        checked={checked}
        className="sr-only"
        name={name}
        onChange={onChange}
        type="radio"
        value={option.kind}
      />
      <span
        aria-hidden="true"
        className={cn(
          "bg-surface-2 text-fg-2 grid size-7 shrink-0 place-items-center rounded-md",
          checked && "bg-primary text-primary-foreground"
        )}
      >
        <Icon className="size-4" icon={option.icon} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{option.label}</span>
        <span className="text-fg-3 block text-xs">{option.description}</span>
      </span>
    </label>
  );
};

/** The plain-words "When…" radio cards. */
export const WhenPicker = ({
  value,
  onChange,
}: {
  onChange: (kind: TriggerKind) => void;
  value: TriggerKind;
}) => {
  const name = useId();
  return (
    <fieldset>
      <legend className="sr-only">When should it run?</legend>
      <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
        {shownOptions(value).map((option) => (
          <WhenCard
            checked={value === option.kind}
            key={option.kind}
            name={name}
            onSelect={onChange}
            option={option}
          />
        ))}
      </div>
    </fieldset>
  );
};

const FolderPathField = ({
  hint,
  id,
  label,
  onChange,
  optional,
  placeholder,
  title,
  value,
}: {
  hint: string;
  id: string;
  label: string;
  onChange: (path: string) => void;
  optional?: boolean;
  placeholder: string;
  title: string;
  value: string;
}) => {
  const picker = useBrowseFolder();
  const [browseError, setBrowseError] = useState<string | null>(null);
  const onInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
    [onChange]
  );
  const browse = useCallback(async () => {
    setBrowseError(null);
    const result = await picker.browse(title);
    if ("path" in result) {
      onChange(result.path);
    } else if ("error" in result) {
      setBrowseError(result.error);
    }
  }, [onChange, picker, title]);
  return (
    <FormField hint={browseError ?? hint} htmlFor={id} label={label}>
      <div className="flex gap-2">
        <Input
          className="font-mono text-sm"
          id={id}
          maxLength={FOLDER_PATH_MAX}
          onChange={onInput}
          placeholder={placeholder}
          required={!optional}
          spellCheck={false}
          value={value}
        />
        {picker.available ? (
          <Button onClick={browse} type="button" variant="secondary">
            Browse…
          </Button>
        ) : null}
      </div>
    </FormField>
  );
};

const clampNumber = (raw: string, max: number, fallback: number): number => {
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(0, Math.round(value)));
};

/** The folder trigger's settings: which folder, which files, how. */
const FolderFields = ({
  folder,
  onChange,
}: {
  folder: FolderDraft;
  onChange: (patch: Partial<FolderDraft>) => void;
}) => {
  const id = useId();
  const onPath = useCallback((path: string) => onChange({ path }), [onChange]);
  const onDestination = useCallback(
    (destination: string) => onChange({ destination }),
    [onChange]
  );
  const onFileTypes = useCallback(
    (value: string) => {
      if (isFileType(value)) {
        onChange({ fileTypes: value });
      }
    },
    [onChange]
  );
  const onGlob = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange({ glob: event.target.value }),
    [onChange]
  );
  const onSettle = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange({
        settleSeconds: clampNumber(event.target.value, SETTLE_SECONDS_MAX, 3),
      }),
    [onChange]
  );
  const onRate = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange({
        maxPerMinute: Math.max(
          1,
          clampNumber(event.target.value, MAX_PER_MINUTE_MAX, 10)
        ),
      }),
    [onChange]
  );
  const toggleChange = useCallback(
    (change: FolderChange, on: boolean) =>
      onChange({
        changes: on
          ? CHANGES.filter(
              (item) => item === change || folder.changes.includes(item)
            )
          : folder.changes.filter((item) => item !== change),
      }),
    [folder.changes, onChange]
  );
  const onSubfolders = useCallback(
    (subfolders: boolean) => onChange({ subfolders }),
    [onChange]
  );
  const onCatchUp = useCallback(
    (catchUp: boolean) => onChange({ catchUp }),
    [onChange]
  );

  return (
    <div className="mt-3 flex flex-col gap-3.5">
      <FolderPathField
        hint="The agent can only touch files in this folder (and the destination below)."
        id={`${id}-path`}
        label="Folder to watch"
        onChange={onPath}
        placeholder="/Users/you/Downloads"
        title="Choose the folder to watch"
        value={folder.path}
      />
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <FormField htmlFor={`${id}-types`} label="Which files">
          <Select onValueChange={onFileTypes} value={folder.fileTypes}>
            <SelectTrigger className="w-full" id={`${id}-types`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {FILE_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {FILE_TYPE_LABELS[type]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        {folder.fileTypes === "custom" ? (
          <FormField
            hint="Matches file names, e.g. *.csv or invoice-*.{pdf,png}."
            htmlFor={`${id}-glob`}
            label="Pattern"
          >
            <Input
              className="font-mono text-sm"
              id={`${id}-glob`}
              maxLength={FOLDER_GLOB_MAX}
              onChange={onGlob}
              placeholder="*.csv"
              spellCheck={false}
              value={folder.glob}
            />
          </FormField>
        ) : null}
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Run when</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {CHANGES.map((change) => (
            <ChangeBox
              change={change}
              checked={folder.changes.includes(change)}
              id={`${id}-change-${change}`}
              key={change}
              onToggle={toggleChange}
            />
          ))}
        </div>
      </fieldset>
      <FolderPathField
        hint="Optional. Where the agent may file things; otherwise it sorts inside the watched folder."
        id={`${id}-destination`}
        label="Destination folder"
        onChange={onDestination}
        optional
        placeholder="/Users/you/Documents/Sorted"
        title="Choose where files go"
        value={folder.destination}
      />
      <ul className="overflow-hidden rounded-xl border">
        <ToggleRow
          control={
            <Switch
              checked={folder.subfolders}
              id={`${id}-subfolders`}
              onCheckedChange={onSubfolders}
            />
          }
          description="Also watch the folders inside it."
          id={`${id}-subfolders`}
          title="Include subfolders"
        />
        <ToggleRow
          control={
            <Switch
              checked={folder.catchUp}
              id={`${id}-catchup`}
              onCheckedChange={onCatchUp}
            />
          }
          description="Handle files that arrived while Handoff was closed."
          id={`${id}-catchup`}
          title="Catch up after a restart"
        />
      </ul>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <FormField
          hint="A file counts once it stops changing this long (still downloading)."
          htmlFor={`${id}-settle`}
          label="Wait (seconds)"
        >
          <Input
            id={`${id}-settle`}
            inputMode="numeric"
            max={SETTLE_SECONDS_MAX}
            min={0}
            onChange={onSettle}
            type="number"
            value={folder.settleSeconds}
          />
        </FormField>
        <FormField
          hint="More files than this wait their turn."
          htmlFor={`${id}-rate`}
          label="At most, runs per minute"
        >
          <Input
            id={`${id}-rate`}
            inputMode="numeric"
            max={MAX_PER_MINUTE_MAX}
            min={1}
            onChange={onRate}
            type="number"
            value={folder.maxPerMinute}
          />
        </FormField>
      </div>
      <p className="text-fg-3 text-xs">
        The agent may move and rename files here. It never deletes anything
        without asking you first, and every move can be undone from the
        routine's Activity.
      </p>
    </div>
  );
};

const ChangeBox = ({
  change,
  checked,
  id,
  onToggle,
}: {
  change: FolderChange;
  checked: boolean;
  id: string;
  onToggle: (change: FolderChange, on: boolean) => void;
}) => {
  const onCheckedChange = useCallback(
    (state: boolean | "indeterminate") => onToggle(change, state === true),
    [change, onToggle]
  );
  return (
    <div className="flex items-center gap-2">
      <Checkbox checked={checked} id={id} onCheckedChange={onCheckedChange} />
      <label className="text-sm" htmlFor={id}>
        {CHANGE_LABELS[change]}
      </label>
    </div>
  );
};

/** The settings for the chosen kind (none for schedule / Run now). */
export const TriggerFields = ({
  draft,
  onChange,
}: {
  draft: TriggerDraft;
  onChange: (patch: Partial<TriggerDraft>) => void;
}) => {
  const id = useId();
  const onFolder = useCallback(
    (patch: Partial<FolderDraft>) =>
      onChange({ folder: { ...draft.folder, ...patch } }),
    [draft.folder, onChange]
  );
  const onFormTitle = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange({ formTitle: event.target.value }),
    [onChange]
  );
  const onOutcome = useCallback(
    (value: string) => {
      if (isOutcome(value)) {
        onChange({ outcome: value });
      }
    },
    [onChange]
  );
  switch (draft.kind) {
    case "folder":
      return <FolderFields folder={draft.folder} onChange={onFolder} />;
    case "form_entry":
      return (
        <div className="mt-3">
          <FormField
            hint="Leave empty to run for any form or table in this workspace. The entry's answers are passed to the agent."
            htmlFor={`${id}-form`}
            label="Which form or table"
          >
            <Input
              id={`${id}-form`}
              onChange={onFormTitle}
              placeholder="e.g. Sales"
              value={draft.formTitle}
            />
          </FormField>
        </div>
      );
    case "task_finished":
      return (
        <div className="mt-3">
          <FormField
            hint="Tasks started by routines don't count, so routines can't set each other off."
            htmlFor={`${id}-outcome`}
            label="Run when a task is"
          >
            <Select onValueChange={onOutcome} value={draft.outcome}>
              <SelectTrigger className="w-full" id={`${id}-outcome`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {OUTCOMES.map((outcome) => (
                  <SelectItem key={outcome} value={outcome}>
                    {OUTCOME_LABELS[outcome]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        </div>
      );
    case "inbox_message":
      return (
        <p className="text-fg-3 mt-3 text-xs">
          Runs for each new item in your own Inbox. Items about routine runs
          don't count.
        </p>
      );
    case "manual":
      return (
        <p className="text-fg-3 mt-3 text-xs">
          It never starts on its own. Use Run now on the routine's page.
        </p>
      );
    default:
      return null;
  }
};
