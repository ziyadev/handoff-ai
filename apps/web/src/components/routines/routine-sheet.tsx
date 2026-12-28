import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { ROUTINE_NAME_MAX } from "@handoff/backend/convex/routineModel";
import { toCron } from "@handoff/backend/convex/routineSchedule";
import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { BRIEF_MAX } from "@handoff/backend/convex/threadModel";
import {
  PERMISSION_MODE_INFO,
  PERMISSION_MODES,
} from "@handoff/backend/convex/threadPermissions";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useAction, useMutation } from "convex/react";
import type { ChangeEvent, Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import {
  EditSheet,
  FormField,
  SheetForm,
  ToggleRow,
} from "#/components/agent-roles/edit-sheet.tsx";
import { SheetSection } from "#/components/harnesses/harness-ui.tsx";
import {
  ScheduleBuilder,
  useSchedulePreview,
} from "#/components/routines/schedule-builder.tsx";
import type { RoutineTemplateId } from "#/components/routines/templates.ts";
import { routineTemplates } from "#/components/routines/templates.ts";
import {
  TriggerFields,
  WhenPicker,
} from "#/components/routines/trigger-picker.tsx";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import {
  PRIORITIES,
  PriorityIcon,
  priorityLabel,
} from "#/components/threads/priority.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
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
import { Textarea } from "#/components/ui/textarea.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { permissionModeInfo } from "#/lib/permission-modes.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import type { TriggerDraft, TriggerKind } from "#/lib/routine-triggers.ts";
import {
  draftFromTrigger,
  sameTrigger,
  toTrigger,
  triggerDraftError,
} from "#/lib/routine-triggers.ts";
import type { RoutineRow, ScheduleDraft } from "#/lib/routines.ts";
import {
  browserTimeZone,
  DEFAULT_SCHEDULE,
  draftFromSchedule,
  routineErrorMessage,
  toSchedule,
} from "#/lib/routines.ts";
import { useNow } from "#/lib/signals.ts";
import { useOrchestrators } from "#/lib/team.ts";
import { useCan } from "#/lib/workspace.ts";

// Create / edit a routine (docs/plans/routines.md 6): a right-side sheet
// (DESIGN.md 5.16) built on the shared EditSheet. The draft is local state;
// submit is disabled while the schedule is invalid.

type RepositoryId = Id<"repositories">;
type OrchestratorId = Id<"orchestrators">;

interface RoutineDraft {
  enabled: boolean;
  name: string;
  orchestratorId: OrchestratorId | null;
  /** Skip a fire while the previous run's thread is still open. */
  overlapSkip: boolean;
  /** null = the orchestrator's default mode. */
  permissionMode: PermissionMode | null;
  priority: ThreadPriority;
  prompt: string;
  repositoryId: RepositoryId | null;
  schedule: ScheduleDraft;
  timezone: string;
  /** What starts it ("When…"). */
  trigger: TriggerDraft;
}

/** Select values that stand for "unset" (Radix Select can't use ""). */
const AUTO_REPO = "__auto__";
const LEAD = "__lead__";
const DEFAULT_MODE = "__default__";

const blankDraft = (): RoutineDraft => ({
  name: "",
  prompt: "",
  repositoryId: null,
  orchestratorId: null,
  priority: "none",
  permissionMode: null,
  overlapSkip: true,
  enabled: true,
  schedule: DEFAULT_SCHEDULE,
  timezone: browserTimeZone(),
  trigger: draftFromTrigger(undefined),
});

const draftOf = (
  routine: RoutineRow | null | undefined,
  template: RoutineTemplateId | undefined
): RoutineDraft => {
  if (routine) {
    return {
      name: routine.name,
      prompt: routine.prompt,
      repositoryId: routine.repositoryId ?? null,
      orchestratorId: routine.orchestratorId ?? null,
      priority: routine.priority ?? "none",
      permissionMode: routine.permissionMode ?? null,
      overlapSkip: routine.overlap === "skip",
      enabled: routine.status === "active",
      schedule: draftFromSchedule(routine.schedule),
      timezone: routine.timezone,
      trigger: draftFromTrigger(routine.trigger),
    };
  }
  const blank = blankDraft();
  if (!template) {
    return blank;
  }
  const preset = routineTemplates[template];
  return {
    ...blank,
    name: preset.name,
    prompt: preset.prompt,
    schedule: preset.schedule,
    trigger: preset.trigger ?? blank.trigger,
  };
};

const isPermissionMode = (value: string): value is PermissionMode =>
  PERMISSION_MODES.some((mode) => mode === value);

const isPriority = (value: string): value is ThreadPriority =>
  PRIORITIES.some((priority) => priority === value);

/** The fields of `draft` that differ from the saved routine (update args). */
const changesOf = (routine: RoutineRow, draft: RoutineDraft) => {
  const schedule = toCron(routine.schedule);
  const patch: {
    name?: string;
    orchestratorId?: OrchestratorId | null;
    overlap?: "skip" | "allow";
    permissionMode?: PermissionMode | null;
    priority?: ThreadPriority;
    prompt?: string;
    repositoryId?: RepositoryId | null;
    timezone?: string;
  } = {};
  if (draft.name.trim() !== routine.name) {
    patch.name = draft.name.trim();
  }
  if (draft.prompt.trim() !== routine.prompt) {
    patch.prompt = draft.prompt.trim();
  }
  if (draft.repositoryId !== (routine.repositoryId ?? null)) {
    patch.repositoryId = draft.repositoryId;
  }
  if (draft.orchestratorId !== (routine.orchestratorId ?? null)) {
    patch.orchestratorId = draft.orchestratorId;
  }
  if (draft.priority !== (routine.priority ?? "none")) {
    patch.priority = draft.priority;
  }
  if (draft.permissionMode !== (routine.permissionMode ?? null)) {
    patch.permissionMode = draft.permissionMode;
  }
  if (draft.timezone !== routine.timezone) {
    patch.timezone = draft.timezone;
  }
  const overlap = draft.overlapSkip ? "skip" : "allow";
  if (overlap !== routine.overlap) {
    patch.overlap = overlap;
  }
  return { patch, schedule };
};

interface FormProps {
  draft: RoutineDraft;
  editing: boolean;
  formId: string;
  now: number;
  onSubmit: () => void;
  scheduleError: string | null;
  scheduleRuns: readonly number[];
  setDraft: (patch: Partial<RoutineDraft>) => void;
  submitError: string | null;
}

const RoutineForm = ({
  draft,
  editing,
  formId,
  onSubmit,
  scheduleError,
  scheduleRuns,
  setDraft,
  submitError,
  now,
}: FormProps) => {
  const id = useId();
  const canBypass = useCan("agent:manage");
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const repositories = overview?.repositories ?? [];
  const { orchestrators } = useOrchestrators();
  const lead = orchestrators.find((item) => item.isLead);
  const specialists = orchestrators.filter(
    (item) =>
      !item.isLead &&
      (item.acceptsHandoffs || item._id === draft.orchestratorId)
  );

  const onName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      setDraft({ name: event.target.value }),
    [setDraft]
  );
  const onPrompt = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      setDraft({ prompt: event.target.value }),
    [setDraft]
  );
  const onRepository = useCallback(
    (value: string) =>
      setDraft({
        repositoryId:
          value === AUTO_REPO
            ? null
            : (repositories.find((repo) => repo._id === value)?._id ?? null),
      }),
    [repositories, setDraft]
  );
  const onOrchestrator = useCallback(
    (value: string) =>
      setDraft({
        orchestratorId:
          value === LEAD
            ? null
            : (orchestrators.find((item) => item._id === value)?._id ?? null),
      }),
    [orchestrators, setDraft]
  );
  const onPriority = useCallback(
    (value: string) => {
      if (isPriority(value)) {
        setDraft({ priority: value });
      }
    },
    [setDraft]
  );
  const onPermission = useCallback(
    (value: string) =>
      setDraft({ permissionMode: isPermissionMode(value) ? value : null }),
    [setDraft]
  );
  const onSchedule = useCallback(
    (schedule: ScheduleDraft) => setDraft({ schedule }),
    [setDraft]
  );
  const onTimezone = useCallback(
    (timezone: string) => setDraft({ timezone }),
    [setDraft]
  );
  const onTriggerKind = useCallback(
    (kind: TriggerKind) => setDraft({ trigger: { ...draft.trigger, kind } }),
    [draft.trigger, setDraft]
  );
  const onTrigger = useCallback(
    (patch: Partial<TriggerDraft>) =>
      setDraft({ trigger: { ...draft.trigger, ...patch } }),
    [draft.trigger, setDraft]
  );
  const onOverlap = useCallback(
    (overlapSkip: boolean) => setDraft({ overlapSkip }),
    [setDraft]
  );
  const onEnabled = useCallback(
    (enabled: boolean) => setDraft({ enabled }),
    [setDraft]
  );

  const modeHint = draft.permissionMode
    ? permissionModeInfo[draft.permissionMode].description
    : "Uses the orchestrator's default permission mode.";

  return (
    <SheetForm id={formId} onSubmit={onSubmit}>
      {submitError ? (
        <Alert className="mb-4" variant="danger">
          <Icon icon={AlertCircleIcon} />
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-3.5">
        <FormField htmlFor={`${id}-name`} label="Name">
          <Input
            autoFocus={!editing}
            id={`${id}-name`}
            maxLength={ROUTINE_NAME_MAX}
            onChange={onName}
            placeholder="e.g. Weekly dependency audit"
            required
            value={draft.name}
          />
        </FormField>
        <FormField
          hint="Each run opens a new thread with this as its brief."
          htmlFor={`${id}-prompt`}
          label="Prompt"
        >
          <Textarea
            className="min-h-[140px] text-base leading-[1.55]"
            id={`${id}-prompt`}
            maxLength={BRIEF_MAX}
            onChange={onPrompt}
            placeholder="What the agent should do on every run, and what it should report back."
            required
            value={draft.prompt}
          />
        </FormField>
      </div>

      <SheetSection title="When should it run?">
        <WhenPicker onChange={onTriggerKind} value={draft.trigger.kind} />
        {draft.trigger.kind === "schedule" ? (
          <div className="mt-3">
            <ScheduleBuilder
              error={scheduleError}
              now={now}
              onChange={onSchedule}
              onTimezoneChange={onTimezone}
              runs={scheduleRuns}
              timezone={draft.timezone}
              value={draft.schedule}
            />
          </div>
        ) : (
          <TriggerFields draft={draft.trigger} onChange={onTrigger} />
        )}
        {IS_DESKTOP ? (
          <p className="text-fg-3 mt-2 text-xs">
            Runs on this computer while Handoff is open.
          </p>
        ) : null}
      </SheetSection>

      <SheetSection title="Thread">
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          {draft.trigger.kind === "folder" ? null : (
            <FormField
              hint={
                IS_DESKTOP
                  ? "Unset uses your default folder when the routine runs."
                  : "Unset uses the workspace default repository when the routine runs."
              }
              htmlFor={`${id}-repo`}
              label={IS_DESKTOP ? "Folder" : "Repository"}
            >
              <Select
                onValueChange={onRepository}
                value={draft.repositoryId ?? AUTO_REPO}
              >
                <SelectTrigger className="w-full" id={`${id}-repo`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value={AUTO_REPO}>Let Handoff pick</SelectItem>
                  {repositories.map((repo) => (
                    <SelectItem key={repo._id} value={repo._id}>
                      {repo.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
          <FormField
            hint="Who the thread is handed to."
            htmlFor={`${id}-orchestrator`}
            label="Orchestrator"
          >
            <Select
              onValueChange={onOrchestrator}
              value={draft.orchestratorId ?? LEAD}
            >
              <SelectTrigger className="w-full" id={`${id}-orchestrator`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={LEAD}>
                  {lead ? `${lead.name} (lead)` : "The lead"}
                </SelectItem>
                {specialists.map((item) => (
                  <SelectItem key={item._id} value={item._id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField htmlFor={`${id}-priority`} label="Priority">
            <Select onValueChange={onPriority} value={draft.priority}>
              <SelectTrigger className="w-full" id={`${id}-priority`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {PRIORITIES.map((priority) => (
                  <SelectItem key={priority} value={priority}>
                    <PriorityIcon decorative priority={priority} />
                    {priority === "none"
                      ? "No priority"
                      : priorityLabel[priority]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField
            hint={modeHint}
            htmlFor={`${id}-mode`}
            label="Permission mode"
          >
            <Select
              onValueChange={onPermission}
              value={draft.permissionMode ?? DEFAULT_MODE}
            >
              <SelectTrigger className="w-full" id={`${id}-mode`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={DEFAULT_MODE}>
                  Orchestrator default
                </SelectItem>
                {PERMISSION_MODES.map((mode) => {
                  const locked = mode === "bypassPermissions" && !canBypass;
                  return (
                    <SelectItem
                      disabled={locked && draft.permissionMode !== mode}
                      key={mode}
                      value={mode}
                    >
                      {PERMISSION_MODE_INFO[mode].label}
                      {locked ? (
                        <span className="text-fg-3 text-xs">
                          Needs agent management
                        </span>
                      ) : null}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </FormField>
        </div>
      </SheetSection>

      <SheetSection title="Behaviour">
        <ul className="overflow-hidden rounded-xl border">
          <ToggleRow
            control={
              <Switch
                checked={draft.overlapSkip}
                id={`${id}-overlap`}
                onCheckedChange={onOverlap}
              />
            }
            description="If the last run's thread isn't done yet, the next fire is recorded as skipped."
            id={`${id}-overlap`}
            title="Skip a run while the previous one is still open"
          />
          {editing ? null : (
            <ToggleRow
              control={
                <Switch
                  checked={draft.enabled}
                  id={`${id}-enabled`}
                  onCheckedChange={onEnabled}
                />
              }
              description="Turn off to save it paused and start it later."
              id={`${id}-enabled`}
              title={
                draft.trigger.kind === "schedule"
                  ? "Start running on schedule"
                  : "Turn it on now"
              }
            />
          )}
        </ul>
        <p className="text-fg-3 mt-2 text-xs">
          {IS_DESKTOP
            ? "Runs with the AI agent logins on this computer. Each run counts toward your own plan's usage."
            : "Runs on the workspace's connected Claude account. Each run counts toward that subscription's usage."}
        </p>
      </SheetSection>
    </SheetForm>
  );
};

const CREATED_LINES: Record<TriggerKind, string> = {
  schedule: "It runs on its schedule from now on.",
  folder: "It's watching the folder now.",
  form_entry: "It runs for each new entry from now on.",
  task_finished: "It runs after each task finishes from now on.",
  inbox_message: "It runs for each new Inbox message from now on.",
  manual: "Press Run now whenever you want it.",
};

const createdLine = (kind: TriggerKind): string => CREATED_LINES[kind];

/**
 * A new folder routine from a template ("Tidy my Downloads") starts with
 * this computer's real folder; asked once each time the sheet opens.
 */
const usePlaceDefaults = (
  open: boolean,
  trigger: TriggerDraft,
  setDraftState: Dispatch<SetStateAction<RoutineDraft>>
) => {
  const places = useAction(api.routineFiles.places);
  const { folder, kind, place } = trigger;
  const wanted =
    open && kind === "folder" && folder.path === "" ? place : undefined;
  useEffect(() => {
    if (!wanted) {
      return;
    }
    let live = true;
    const fill = (found: Record<string, string>) => {
      const path = found[wanted];
      if (!(live && path)) {
        return;
      }
      setDraftState((current) =>
        current.trigger.folder.path === ""
          ? {
              ...current,
              trigger: {
                ...current.trigger,
                folder: { ...current.trigger.folder, path },
              },
            }
          : current
      );
    };
    places({})
      .then(fill)
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [wanted, places, setDraftState]);
};

interface RoutineSheetProps {
  onClose: () => void;
  open: boolean;
  /** Edit this routine; omit to create one. */
  routine?: RoutineRow | null;
  /** Prefill a new routine from a template. */
  template?: RoutineTemplateId;
}

/** Create or edit a routine in a right-side sheet. */
export const RoutineSheet = ({
  open,
  onClose,
  routine,
  template,
}: RoutineSheetProps) => {
  const formId = useId();
  const navigate = useNavigate();
  const create = useMutation(api.routines.create);
  const update = useMutation(api.routines.update);
  const now = useNow();
  const [draft, setDraftState] = useState<RoutineDraft>(() =>
    draftOf(routine, template)
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // A fresh draft every time the sheet opens. The routine it opened for is
  // kept, so the title and mode don't flip while the sheet animates closed.
  const [target, setTarget] = useState(open ? routine : undefined);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setTarget(routine);
      setDraftState(draftOf(routine, template));
      setSubmitError(null);
    }
  }
  const editing = Boolean(target);
  const setDraft = useCallback(
    (patch: Partial<RoutineDraft>) =>
      setDraftState((current) => ({ ...current, ...patch })),
    []
  );
  const preview = useSchedulePreview(draft.schedule, draft.timezone, now);
  const scheduled = draft.trigger.kind === "schedule";
  const triggerError = triggerDraftError(draft.trigger);
  const invalid =
    (scheduled && preview.error !== null) ||
    triggerError !== null ||
    draft.name.trim() === "" ||
    draft.prompt.trim() === "";
  // Event routines keep a schedule too (unused): a valid one.
  const schedule = scheduled ? preview.schedule : toSchedule(DEFAULT_SCHEDULE);
  usePlaceDefaults(open, draft.trigger, setDraftState);

  const saveNew = useCallback(async () => {
    const name = draft.name.trim();
    const { routineId } = await create({
      name,
      prompt: draft.prompt.trim(),
      repositoryId: draft.repositoryId ?? undefined,
      orchestratorId: draft.orchestratorId ?? undefined,
      priority: draft.priority,
      permissionMode: draft.permissionMode ?? undefined,
      schedule,
      timezone: draft.timezone,
      overlap: draft.overlapSkip ? "skip" : "allow",
      enabled: draft.enabled,
      ...(scheduled ? {} : { trigger: toTrigger(draft.trigger) }),
    });
    toast.success(`Created ${name}`, {
      description: draft.enabled
        ? createdLine(draft.trigger.kind)
        : "It's paused until you resume it.",
    });
    await navigate({ to: "/routines/$routineId", params: { routineId } });
  }, [create, draft, navigate, scheduled, schedule]);

  const saveEdit = useCallback(
    async (saved: RoutineRow) => {
      const { patch, schedule: savedCron } = changesOf(saved, draft);
      const scheduleChanged =
        scheduled &&
        (savedCron !== toCron(preview.schedule) ||
          saved.schedule.kind !== preview.schedule.kind);
      const trigger = toTrigger(draft.trigger);
      const triggerChanged = !sameTrigger(saved.trigger, trigger);
      const args = {
        ...patch,
        ...(scheduleChanged ? { schedule: preview.schedule } : {}),
        ...(triggerChanged ? { trigger } : {}),
      };
      if (Object.keys(args).length > 0) {
        await update({ routineId: saved._id, ...args });
        toast.success(`Saved ${draft.name.trim()}`);
      }
      onClose();
    },
    [draft, onClose, scheduled, preview.schedule, update]
  );

  const submit = useCallback(async () => {
    if (submitting || invalid) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      if (target) {
        await saveEdit(target);
      } else {
        await saveNew();
      }
    } catch (error) {
      const message = routineErrorMessage(
        error,
        target
          ? "Couldn't save the routine. Try again."
          : "Couldn't create the routine. Try again."
      );
      setSubmitError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  }, [invalid, saveEdit, saveNew, submitting, target]);

  return (
    <EditSheet
      crumb="Routines"
      description={
        editing
          ? "Edit the routine's prompt, schedule and thread settings."
          : "Create a routine: an agent run that opens a thread each time — on a schedule, or when something happens."
      }
      formId={formId}
      onClose={onClose}
      open={open}
      submitLabel={editing ? "Save changes" : "Create routine"}
      submitting={submitting || invalid}
      title={target ? target.name : "New routine"}
    >
      <RoutineForm
        draft={draft}
        editing={editing}
        formId={formId}
        now={now}
        onSubmit={submit}
        scheduleError={preview.error}
        scheduleRuns={preview.runs}
        setDraft={setDraft}
        submitError={submitError}
      />
    </EditSheet>
  );
};
