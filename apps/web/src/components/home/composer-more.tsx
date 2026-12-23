import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { DEFAULT_REASONING_EFFORT } from "@handoff/backend/convex/threadModel";
import {
  ArchiveIcon,
  ArrowDown01Icon,
  SlidersHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { ProviderIcon } from "#/components/brand-icons/brand-icon.tsx";
import type { Effort } from "#/components/composer/model-picker.tsx";
import { ModelPicker } from "#/components/composer/model-picker.tsx";
import type { ComposerExtras } from "#/components/home/composer-args.ts";
import type { PickerGroup } from "#/components/home/entity-picker.tsx";
import { EntityPicker } from "#/components/home/entity-picker.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import {
  PriorityPicker,
  priorityLabel,
} from "#/components/threads/priority.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { OrchestratorView } from "#/lib/team-types.ts";
import { orchestratorModelsQuery, providerIconId } from "#/lib/threads.ts";

const EFFORT_UNAVAILABLE = "This model runs without an effort level.";
const AVATAR_SIZE = 16;

const orchestratorGroups = (
  orchestrators: readonly OrchestratorView[]
): PickerGroup[] => {
  const toOption = (item: OrchestratorView) => ({
    id: item._id,
    label: item.name,
    meta: item.status === "paused" ? "Paused" : undefined,
    icon: (
      <OrchestratorAvatar
        icon={item.icon}
        isLead={item.isLead}
        mark={item.mark}
        name={item.name}
        size={AVATAR_SIZE}
      />
    ),
  });
  return [
    {
      id: "lead",
      heading: "Lead",
      options: orchestrators.filter((item) => item.isLead).map(toOption),
    },
    {
      id: "specialists",
      heading: "Specialists",
      options: orchestrators.filter((item) => !item.isLead).map(toOption),
    },
  ].filter((group) => group.options.length > 0);
};

const MoreRow = ({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) => (
  <div className="flex min-h-9 items-center gap-2 pr-1 pl-2">
    <span className="text-fg-2 shrink-0 text-sm">{label}</span>
    <span className="ml-auto flex min-w-0 justify-end">{children}</span>
  </div>
);

interface ModelRowProps {
  extras: ComposerExtras;
  onChange: (extras: ComposerExtras) => void;
  orchestrator: OrchestratorView;
}

/** Mounted with the open popover, so Home itself never loads the models. */
const ModelRow = ({ extras, onChange, orchestrator }: ModelRowProps) => {
  const { data: models } = useQuery(orchestratorModelsQuery);
  const options = useMemo(
    () =>
      (models ?? []).map((model) => ({
        id: model.id,
        label: model.label,
        hint: model.isDefault ? "Default" : undefined,
        icon: (
          <ProviderIcon provider={providerIconId(model.provider)} size={14} />
        ),
      })),
    [models]
  );
  const configured =
    models?.find((model) => model.id === orchestrator.modelId) ??
    models?.find((model) => model.isDefault);
  const selected = extras.model ?? configured;
  const pickModel = useCallback(
    (id: string) =>
      onChange({
        ...extras,
        model: models?.find((model) => model.id === id),
      }),
    [extras, models, onChange]
  );
  // An effort belongs to a model: picking one pins the model it was picked for.
  const pickEffort = useCallback(
    (effort: Effort) => onChange({ ...extras, effort, model: selected }),
    [extras, onChange, selected]
  );
  if (models === undefined) {
    return (
      <MoreRow label="Model">
        <Skeleton className="h-5 w-28 rounded-md" />
      </MoreRow>
    );
  }
  if (!selected) {
    return null;
  }
  return (
    <MoreRow label="Model">
      <ModelPicker
        effort={extras.effort ?? DEFAULT_REASONING_EFFORT}
        effortUnavailable={
          selected.supportsEffort ? undefined : EFFORT_UNAVAILABLE
        }
        heading={`${orchestrator.name} model`}
        models={options}
        onEffortChange={pickEffort}
        onModelChange={pickModel}
        value={selected.id}
      />
    </MoreRow>
  );
};

interface ComposerMoreProps {
  /** Nothing to park yet, or something is still uploading or sending. */
  backlogDisabled: boolean;
  extras: ComposerExtras;
  onExtrasChange: (extras: ComposerExtras) => void;
  onOrchestratorChange: (id: Id<"orchestrators">) => void;
  onSaveToBacklog: () => void;
  orchestrator: OrchestratorView | undefined;
  /** The lead and the specialists that take work. */
  orchestrators: readonly OrchestratorView[];
}

/**
 * Everything a first thread doesn't need: who takes it, model, priority and
 * parking it. The button names what differs from the defaults.
 */
export const ComposerMore = ({
  backlogDisabled,
  extras,
  onExtrasChange,
  onOrchestratorChange,
  onSaveToBacklog,
  orchestrator,
  orchestrators,
}: ComposerMoreProps) => {
  const [open, setOpen] = useState(false);
  const groups = useMemo(
    () => orchestratorGroups(orchestrators),
    [orchestrators]
  );
  const toSpecialist = orchestrator !== undefined && !orchestrator.isLead;
  const summary = [
    toSpecialist ? orchestrator.name : undefined,
    extras.model?.label,
    extras.priority === "none" ? undefined : priorityLabel[extras.priority],
  ]
    .filter((part) => part !== undefined)
    .join(" · ");

  const pickOrchestrator = useCallback(
    (id: string) => onOrchestratorChange(id as Id<"orchestrators">),
    [onOrchestratorChange]
  );
  const pickPriority = useCallback(
    (priority: ThreadPriority) => onExtrasChange({ ...extras, priority }),
    [extras, onExtrasChange]
  );
  const park = useCallback(() => {
    setOpen(false);
    onSaveToBacklog();
  }, [onSaveToBacklog]);

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-label={summary ? `More options: ${summary}` : "More options"}
          className={cn(
            "hover:bg-surface-2 data-[state=open]:bg-surface-2 inline-flex h-6.5 max-w-[220px] min-w-0 items-center gap-1.5 rounded-md px-[7px] text-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
            summary ? "text-foreground" : "text-fg-3"
          )}
          type="button"
        >
          <Icon className="size-3.5 shrink-0" icon={SlidersHorizontalIcon} />
          <span className={summary ? "truncate" : "max-sm:sr-only"}>
            {summary || "More"}
          </span>
          <Icon
            className="text-fg-4 size-3 shrink-0 max-sm:hidden"
            icon={ArrowDown01Icon}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="More options"
        className="w-[300px] max-w-[calc(100vw-16px)]"
        collisionPadding={8}
      >
        {orchestrators.length > 1 ? (
          <MoreRow label="Orchestrator">
            <EntityPicker
              emptyLabel="Choose"
              groups={groups}
              label="Orchestrator"
              onChange={pickOrchestrator}
              searchPlaceholder="Search orchestrators…"
              value={orchestrator?._id ?? ""}
            />
          </MoreRow>
        ) : null}
        {orchestrator ? (
          <ModelRow
            extras={extras}
            onChange={onExtrasChange}
            orchestrator={orchestrator}
          />
        ) : null}
        <MoreRow label="Priority">
          <PriorityPicker
            onChange={pickPriority}
            unsetLabel="None"
            value={extras.priority}
          />
        </MoreRow>
        <div className="border-divider mt-1 border-t pt-1">
          <Button
            className="w-full justify-start"
            disabled={backlogDisabled || toSpecialist}
            onClick={park}
            size="sm"
            variant="ghost"
          >
            <Icon icon={ArchiveIcon} />
            Save to backlog
          </Button>
          <p className="text-fg-3 px-2 pt-0.5 pb-1.5 text-xs">
            {toSpecialist
              ? "Only the lead takes backlog threads."
              : "Nobody starts on it until it moves out."}
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
};
