import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { RoutineTrigger } from "@handoff/backend/convex/routineModel";
import {
  ROUTINE_NAME_MAX,
  routineNameOf,
} from "@handoff/backend/convex/routineModel";
import type { WhenResult } from "@handoff/backend/convex/routineWhen";
import { describeWhen } from "@handoff/backend/convex/routineWhenModel";
import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { BRIEF_MAX } from "@handoff/backend/convex/threadModel";
import {
  PERMISSION_MODE_INFO,
  PERMISSION_MODES,
} from "@handoff/backend/convex/threadPermissions";
import { AlertCircleIcon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useAction, useMutation } from "convex/react";
import type { ChangeEvent } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import {
  EditSheet,
  FormField,
  SheetForm,
  ToggleRow,
} from "#/components/agent-roles/edit-sheet.tsx";
import { SheetSection } from "#/components/harnesses/harness-ui.tsx";
import type { RoutineTemplateId } from "#/components/routines/templates.ts";
import { routineTemplates } from "#/components/routines/templates.ts";
import type { ReadyPlan } from "#/components/routines/when-box.tsx";
import { WhenBox } from "#/components/routines/when-box.tsx";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import {
  PRIORITIES,
  PriorityIcon,
  priorityLabel,
} from "#/components/threads/priority.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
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
import type { RoutineRow } from "#/lib/routines.ts";
import {
  browserTimeZone,
  DEFAULT_SCHEDULE,
  routineErrorMessage,
  toSchedule,
} from "#/lib/routines.ts";
import { useOrchestrators } from "#/lib/team.ts";
import { useCan } from "#/lib/workspace.ts";

// Create / edit a routine (docs/plans/routines.md 6): a right-side sheet
// (DESIGN.md 5.16) built on the shared EditSheet. The draft is local state.
// Two plain boxes: "What should happen?" and "When?" (docs/triggers.md,
// when-box.tsx); submit waits until Handoff has said what it will do for the
// words typed, and creating the routine approves that. The name comes from
// the two sentences; it and the rest default, under a closed "More options".

type RepositoryId = Id<"repositories">;
type OrchestratorId = Id<"orchestrators">;

interface RoutineDraft {
  enabled: boolean;
  /** Typed under More options; empty = named from the two sentences. */
  name: string;
  orchestratorId: OrchestratorId | null;
  /** Skip a fire while the previous run's thread is still open. */
  overlapSkip: boolean;
  /** null = the orchestrator's default mode. */
  permissionMode: PermissionMode | null;
  priority: ThreadPriority;
  prompt: string;
  repositoryId: RepositoryId | null;
  timezone: string;
  /** "When should this run?" in the person's words. */
  when: string;
  /** Asking Handoff failed. */
  whenError: string | null;
  /** A plan that needs a folder ("this folder"): the one picked. */
  whenFolder: string;
  whenFor: string;
  /** Handoff's answer, for the words in `whenFor`. */
  whenPlan: WhenResult | null;
  /** The routine's saved trigger, unchanged (editing). */
  whenSaved: boolean;
  whenThinking: boolean;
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
  timezone: browserTimeZone(),
  when: "",
  whenFolder: "",
  whenError: null,
  whenPlan: null,
  whenSaved: false,
  whenFor: "",
  whenThinking: false,
});

/** The saved routine's "When…", as the plan the sheet starts from. */
const savedWhen = (
  routine: RoutineRow
): Pick<RoutineDraft, "when" | "whenFor" | "whenPlan" | "whenSaved"> => {
  const trigger: RoutineTrigger = routine.trigger ?? { kind: "schedule" };
  const described = describeWhen(trigger, routine.schedule);
  const when = routine.when ?? described.when;
  return {
    when,
    whenFor: when,
    whenSaved: true,
    whenPlan: {
      status: "ready",
      source: trigger.kind === "script" ? "check" : "built_in",
      trigger,
      schedule: routine.schedule,
      timezone: routine.timezone,
      preview: routine.whenPreview ?? described.preview,
    },
  };
};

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
      timezone: routine.timezone,
      ...savedWhen(routine),
      whenFolder: "",
      whenError: null,
      whenThinking: false,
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
    when: preset.when,
  };
};

const isPermissionMode = (value: string): value is PermissionMode =>
  PERMISSION_MODES.some((mode) => mode === value);

const isPriority = (value: string): value is ThreadPriority =>
  PRIORITIES.some((priority) => priority === value);

/** The fields of `draft` that differ from the saved routine (update args). */
const changesOf = (routine: RoutineRow, draft: RoutineDraft) => {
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
  const name = nameOf(draft);
  if (name !== routine.name) {
    patch.name = name;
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
  return patch;
};

/** The name it's saved under: the one typed, else from the two sentences. */
const nameOf = (draft: RoutineDraft): string =>
  draft.name.trim() || routineNameOf(draft.prompt, draft.when);

/** The plan for the words in the box, once it's usable (folder picked). */
const usablePlan = (draft: RoutineDraft): ReadyPlan | null => {
  const plan = draft.whenPlan;
  if (
    plan?.status !== "ready" ||
    draft.whenThinking ||
    draft.whenFor.trim() !== draft.when.trim()
  ) {
    return null;
  }
  if (plan.needsFolder && draft.whenFolder.trim() === "") {
    return null;
  }
  return plan;
};

/** What gets saved for a plan: the folder picked filled in. */
const triggerOf = (plan: ReadyPlan, folder: string): RoutineTrigger =>
  plan.needsFolder && plan.trigger.kind === "folder"
    ? { ...plan.trigger, path: folder.trim() }
    : plan.trigger;

const capitalize = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1);

interface FormProps {
  draft: RoutineDraft;
  editing: boolean;
  formId: string;
  onAsk: (text: string) => void;
  onSubmit: () => void;
  setDraft: (patch: Partial<RoutineDraft>) => void;
  submitError: string | null;
}

const RoutineForm = ({
  draft,
  editing,
  formId,
  onAsk,
  onSubmit,
  setDraft,
  submitError,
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
  const onTimezone = useCallback(
    (timezone: string) => setDraft({ timezone }),
    [setDraft]
  );
  const onWhen = useCallback(
    (when: string) => setDraft({ when, whenError: null }),
    [setDraft]
  );
  const onWhenFolder = useCallback(
    (whenFolder: string) => setDraft({ whenFolder }),
    [setDraft]
  );
  const planKind =
    draft.whenPlan?.status === "ready" ? draft.whenPlan.trigger.kind : null;
  const onOverlap = useCallback(
    (overlapSkip: boolean) => setDraft({ overlapSkip }),
    [setDraft]
  );
  const onEnabled = useCallback(
    (enabled: boolean) => setDraft({ enabled }),
    [setDraft]
  );

  const [more, setMore] = useState(false);
  const toggleMore = useCallback(() => setMore((current) => !current), []);
  const moreId = useId();

  const modeHint = draft.permissionMode
    ? permissionModeInfo[draft.permissionMode].description
    : "Uses the team's usual setting.";

  return (
    <SheetForm id={formId} onSubmit={onSubmit}>
      {submitError ? (
        <Alert className="mb-4" variant="danger">
          <Icon icon={AlertCircleIcon} />
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      ) : null}

      <FormField
        hint="Each time, Handoff starts this as a new task."
        htmlFor={`${id}-prompt`}
        label="What should happen?"
      >
        <Textarea
          autoFocus={!editing}
          className="min-h-[96px] text-base leading-[1.55]"
          id={`${id}-prompt`}
          maxLength={BRIEF_MAX}
          onChange={onPrompt}
          placeholder="e.g. Tell my team I'm in"
          required
          value={draft.prompt}
        />
      </FormField>

      <SheetSection title="When?">
        <WhenBox
          error={draft.whenError}
          folder={draft.whenFolder}
          onAsk={onAsk}
          onFolder={onWhenFolder}
          onText={onWhen}
          onTimezone={onTimezone}
          plan={
            draft.whenFor.trim() === draft.when.trim() ? draft.whenPlan : null
          }
          text={draft.when}
          thinking={draft.whenThinking}
          timezone={draft.timezone}
        />
        {IS_DESKTOP ? (
          <p className="text-fg-3 mt-2 text-xs">
            Runs on this computer while Handoff is open.
          </p>
        ) : null}
      </SheetSection>

      <div className="mt-[26px]">
        <button
          aria-controls={moreId}
          aria-expanded={more}
          className="text-fg-2 hover:text-foreground flex items-center gap-1.5 rounded-sm text-sm font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          onClick={toggleMore}
          type="button"
        >
          More options
          <Icon
            aria-hidden="true"
            className={cn(
              "ease-out-quint size-3 shrink-0 transition-transform duration-200",
              more && "rotate-90"
            )}
            icon={ArrowRight01Icon}
          />
        </button>
        <Collapse id={moreId} open={more}>
          <div className="flex flex-col gap-3.5 pt-3">
            <FormField
              hint="Handoff names it from what you wrote. Type to change it."
              htmlFor={`${id}-name`}
              label="Name"
            >
              <Input
                id={`${id}-name`}
                maxLength={ROUTINE_NAME_MAX}
                onChange={onName}
                placeholder={nameOf(draft) || "e.g. Office check-in"}
                value={draft.name}
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              {planKind === "folder" ? null : (
                <FormField
                  hint="Unset: Handoff picks when it runs."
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
                      <SelectItem value={AUTO_REPO}>Handoff picks</SelectItem>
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
                hint="Who takes it on each time."
                htmlFor={`${id}-orchestrator`}
                label="Handled by"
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
                    <SelectItem value={DEFAULT_MODE}>Usual setting</SelectItem>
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
            <ul className="overflow-hidden rounded-xl border">
              <ToggleRow
                control={
                  <Switch
                    checked={draft.overlapSkip}
                    id={`${id}-overlap`}
                    onCheckedChange={onOverlap}
                  />
                }
                description="If the last one isn't done yet, the next one is skipped."
                id={`${id}-overlap`}
                title="Skip it while the last one is still going"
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
                  title="Turn it on now"
                />
              )}
            </ul>
            <p className="text-fg-3 text-xs">
              {IS_DESKTOP
                ? "Runs on your AI account sign-ins. Each run counts toward your own plan's usage."
                : "Runs on the workspace's connected Claude account. Each run counts toward that subscription's usage."}
            </p>
          </div>
        </Collapse>
      </div>
    </SheetForm>
  );
};

const CREATED_LINES: Record<RoutineTrigger["kind"], string> = {
  schedule: "It runs on its schedule from now on.",
  folder: "It's watching the folder now.",
  script: "It's checking on this computer now.",
  form_entry: "It runs for each new entry from now on.",
  task_finished: "It runs after each task finishes from now on.",
  inbox_message: "It runs for each new Inbox message from now on.",
  manual: "Press Run now whenever you want it.",
};

/** Typing pauses this long before Handoff works out the "When…". */
const ASK_DELAY_MS = 900;
const ASK_MIN_LENGTH = 4;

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
  const understand = useAction(api.routineWhen.understand);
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

  // Clock times in new words are read in the routine's zone (the one it was
  // saved in, or picked under Details), not this browser's: rewording
  // "at 7" to "at 8" from another zone, or after picking the gym's zone,
  // must not move the routine to this computer's zone.
  const zoneRef = useRef(draft.timezone);
  zoneRef.current = draft.timezone;

  /** Asks Handoff what it would do for these words; stale answers are dropped. */
  const ask = useCallback(
    async (text: string) => {
      const words = text.trim();
      if (words.length === 0) {
        return;
      }
      setDraftState((current) => ({
        ...current,
        whenThinking: true,
        whenError: null,
        whenFor: words,
      }));
      let result: WhenResult | null = null;
      let failure: string | null = null;
      try {
        result = await understand({ text: words, timezone: zoneRef.current });
      } catch (error) {
        failure = routineErrorMessage(
          error,
          "Couldn't work that out just now."
        );
      }
      setDraftState((current) => {
        if (current.whenFor !== words) {
          return current;
        }
        const instruction =
          result?.status === "ready" ? result.instruction : undefined;
        const fillPrompt = instruction && current.prompt.trim() === "";
        return {
          ...current,
          whenThinking: false,
          whenError: failure,
          whenPlan: result,
          whenSaved: false,
          ...(result?.status === "ready" && result.timezone
            ? { timezone: result.timezone }
            : {}),
          ...(fillPrompt ? { prompt: capitalize(instruction) } : {}),
        };
      });
    },
    [understand]
  );

  // Typing pauses -> ask (each answer is for the exact words in the box).
  const pendingWords = draft.when.trim();
  const needsAsk =
    open &&
    !draft.whenThinking &&
    pendingWords.length >= ASK_MIN_LENGTH &&
    pendingWords !== draft.whenFor.trim();
  useEffect(() => {
    if (!needsAsk) {
      return;
    }
    const timer = setTimeout(() => {
      ask(pendingWords).catch(() => undefined);
    }, ASK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ask, needsAsk, pendingWords]);

  const plan = usablePlan(draft);
  const invalid = plan === null || draft.prompt.trim() === "";

  const saveNew = useCallback(async () => {
    if (!plan) {
      return;
    }
    const name = nameOf(draft);
    const trigger = triggerOf(plan, draft.whenFolder);
    const { routineId } = await create({
      name,
      prompt: draft.prompt.trim(),
      repositoryId: draft.repositoryId ?? undefined,
      orchestratorId: draft.orchestratorId ?? undefined,
      priority: draft.priority,
      permissionMode: draft.permissionMode ?? undefined,
      // Event routines keep a schedule too (unused): a valid one.
      schedule: plan.schedule ?? toSchedule(DEFAULT_SCHEDULE),
      timezone: draft.timezone,
      overlap: draft.overlapSkip ? "skip" : "allow",
      enabled: draft.enabled,
      ...(trigger.kind === "schedule" ? {} : { trigger }),
      when: draft.when.trim(),
      whenPreview: plan.preview,
    });
    toast.success(`Created ${name}`, {
      description: draft.enabled
        ? CREATED_LINES[trigger.kind]
        : "It's paused until you resume it.",
    });
    await navigate({ to: "/routines/$routineId", params: { routineId } });
  }, [create, draft, navigate, plan]);

  const saveEdit = useCallback(
    async (saved: RoutineRow) => {
      if (!plan) {
        return;
      }
      const patch = changesOf(saved, draft);
      const whenArgs = draft.whenSaved
        ? {}
        : {
            trigger: triggerOf(plan, draft.whenFolder),
            ...(plan.schedule ? { schedule: plan.schedule } : {}),
            when: draft.when.trim(),
            whenPreview: plan.preview,
          };
      const args = { ...patch, ...whenArgs };
      if (Object.keys(args).length > 0) {
        await update({ routineId: saved._id, ...args });
        toast.success(`Saved ${nameOf(draft)}`);
      }
      onClose();
    },
    [draft, onClose, plan, update]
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

  const onAsk = useCallback(
    (text: string) => {
      ask(text).catch(() => undefined);
    },
    [ask]
  );

  return (
    <EditSheet
      crumb="Routines"
      description={
        editing
          ? "Change what happens or when."
          : "Say what should happen and when. Handoff does it by itself from then on."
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
        onAsk={onAsk}
        onSubmit={submit}
        setDraft={setDraft}
        submitError={submitError}
      />
    </EditSheet>
  );
};
