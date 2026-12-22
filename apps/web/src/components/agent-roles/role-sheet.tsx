import type { ContainerSize } from "@handoff/backend/convex/containerSizes";
import { DEFAULT_CONTAINER_SIZE } from "@handoff/backend/convex/containerSizes";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import {
  EditSheet,
  FormField,
  SheetForm,
  ToggleRow,
} from "#/components/agent-roles/edit-sheet.tsx";
import { MachinePicker } from "#/components/agent-roles/machine-picker.tsx";
import { RoleAvatar, RoleTile } from "#/components/agent-roles/role-avatar.tsx";
import {
  harnessName,
  modelsFor,
  PermissionIcon,
  TeamAvatar,
} from "#/components/agent-roles/role-parts.tsx";
import {
  HarnessIcon,
  IntegrationIcon,
  ProviderIcon,
} from "#/components/brand-icons/brand-icon.tsx";
import { SheetSection } from "#/components/harnesses/harness-ui.tsx";
import type { SwatchOption } from "#/components/settings/color-swatches.tsx";
import { ColorSwatches } from "#/components/settings/color-swatches.tsx";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
import { formatUsd } from "#/components/thread/thread-parts.tsx";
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
import { entityColor } from "#/lib/mock-data.ts";
import { harnessIconId } from "#/lib/models.ts";
import type { RoleColor, RoleIcon } from "#/lib/role-look.ts";
import {
  leastUsedRoleColor,
  roleColorLabel,
  roleColors,
  roleIconLabel,
  roleIcons,
  roleLook,
} from "#/lib/role-look.ts";
import {
  isConflict,
  messageOf,
  useAgentRoles,
  useArchiveAgentRole,
  useCreateAgentRole,
  useUpdateAgentRole,
} from "#/lib/team.ts";
import type {
  AgentRoleInput,
  AgentRolePatch,
  AgentRoleView,
  ApprovalGate,
  OrchestratorId,
  OrchestratorView,
  RoleHarnessId,
  RolePermission,
} from "#/lib/team-types.ts";
import {
  approvalGates,
  approvalInfo,
  emptyRoleInput,
  integrationInfo,
  permissionInfo,
  permissionLevels,
  roleHarnessIds,
  roleIntegrations,
} from "#/lib/team-types.ts";

const MAX_BUDGET_USD = 1_000_000;

const toggleIn = <T,>(list: readonly T[], item: T, on: boolean): T[] =>
  on ? [...list, item] : list.filter((value) => value !== item);

const isRoleHarness = (value: string): value is RoleHarnessId =>
  roleHarnessIds.some((harness) => harness === value);

const inputOf = (role: AgentRoleView): AgentRoleInput => ({
  orchestratorId: role.orchestratorId,
  name: role.name,
  purpose: role.purpose,
  instructions: role.instructions,
  harnessId: role.harnessId,
  modelId: role.modelId,
  integrationIds: role.integrationIds,
  permission: role.permission,
  budgetPerSessionUsd: role.budgetPerSessionUsd,
  approvals: role.approvals,
  icon: role.icon,
  color: role.color,
  containerSize: role.containerSize ?? DEFAULT_CONTAINER_SIZE,
});

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

/** Only the fields the draft changed (`agentRoles.update`: omit = keep). */
const patchOf = (base: AgentRoleInput, draft: AgentRoleInput) => {
  const patch: AgentRolePatch = {};
  for (const key of Object.keys(draft) as (keyof AgentRoleInput)[]) {
    const before = base[key];
    const after = draft[key];
    const changed =
      Array.isArray(before) && Array.isArray(after)
        ? !sameList(before, after)
        : before !== after;
    if (changed) {
      (patch as Record<string, unknown>)[key] = after;
    }
  }
  return patch;
};

/** A user-facing problem with the draft, or null when it can be saved. */
const draftProblem = (draft: AgentRoleInput): string | null => {
  if (!draft.name.trim()) {
    return "Give the role a name";
  }
  if (!draft.modelId) {
    return "Choose a model";
  }
  const budget = draft.budgetPerSessionUsd;
  if (!Number.isFinite(budget) || budget < 0 || budget > MAX_BUDGET_USD) {
    return "Set a budget per session of $0 or more";
  }
  return null;
};

const PermissionOption = ({
  level,
  checked,
  name,
  onSelect,
}: {
  checked: boolean;
  level: RolePermission;
  name: string;
  onSelect: (level: RolePermission) => void;
}) => {
  const select = useCallback(() => onSelect(level), [level, onSelect]);
  return (
    <label
      className={cn(
        "flex cursor-pointer flex-col gap-1 rounded-lg border p-2.5 transition-colors",
        "has-[:disabled]:cursor-default has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:bg-surface-2 hover:border-border-strong has-[:disabled]:hover:bg-transparent"
      )}
    >
      <span className="flex items-center gap-1.5 text-sm font-medium">
        <input
          checked={checked}
          className="sr-only"
          name={name}
          onChange={select}
          type="radio"
          value={level}
        />
        <PermissionIcon className="text-fg-2 size-3.5" permission={level} />
        {permissionInfo[level].label}
      </span>
      <span className="text-fg-2 text-xs leading-normal">
        {permissionInfo[level].description}
      </span>
    </label>
  );
};

const PermissionPicker = ({
  value,
  onChange,
}: {
  onChange: (value: RolePermission) => void;
  value: RolePermission;
}) => {
  const name = useId();
  return (
    <fieldset className="grid gap-2 border-0 p-0 sm:grid-cols-3">
      <legend className="sr-only">Permission level</legend>
      {permissionLevels.map((level) => (
        <PermissionOption
          checked={value === level}
          key={level}
          level={level}
          name={name}
          onSelect={onChange}
        />
      ))}
    </fieldset>
  );
};

type UpdateDraft = (patch: Partial<AgentRoleInput>) => void;

const colorOptions: SwatchOption<RoleColor>[] = roleColors.map((color) => ({
  value: color,
  label: roleColorLabel[color],
  color: entityColor[color],
}));

const RoleIconOption = ({
  icon,
  color,
  checked,
  name,
  onSelect,
}: {
  checked: boolean;
  color: RoleColor;
  icon: RoleIcon;
  name: string;
  onSelect: (icon: RoleIcon) => void;
}) => {
  const select = useCallback(() => onSelect(icon), [icon, onSelect]);
  return (
    <label
      className={cn(
        "grid size-11 cursor-pointer place-items-center rounded-lg border transition-colors",
        "has-[:disabled]:cursor-default has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:bg-surface-2 hover:border-border-strong border-transparent has-[:disabled]:hover:border-transparent has-[:disabled]:hover:bg-transparent"
      )}
      title={roleIconLabel[icon]}
    >
      <input
        aria-label={roleIconLabel[icon]}
        checked={checked}
        className="sr-only"
        name={name}
        onChange={select}
        type="radio"
        value={icon}
      />
      <RoleTile badge={false} color={color} icon={icon} size={34} />
    </label>
  );
};

/** Face and colour of the role's avatar; the header previews both. */
const LookFields = ({
  color,
  icon,
  update,
}: {
  color: RoleColor;
  icon: RoleIcon;
  update: UpdateDraft;
}) => {
  const name = useId();
  const setIcon = useCallback(
    (next: RoleIcon) => update({ icon: next }),
    [update]
  );
  const setColor = useCallback(
    (next: RoleColor) => update({ color: next }),
    [update]
  );
  return (
    <div className="flex flex-col gap-3">
      <fieldset className="m-0 -ml-1.5 grid w-fit grid-cols-9 gap-1 border-0 p-0 max-sm:grid-cols-6">
        <legend className="sr-only">Face</legend>
        {roleIcons.map((option) => (
          <RoleIconOption
            checked={option === icon}
            color={color}
            icon={option}
            key={option}
            name={name}
            onSelect={setIcon}
          />
        ))}
      </fieldset>
      <ColorSwatches
        label="Colour"
        onChange={setColor}
        options={colorOptions}
        size={22}
        value={color}
      />
    </div>
  );
};

const RunsOnFields = ({
  draft,
  update,
}: {
  draft: AgentRoleInput;
  update: UpdateDraft;
}) => {
  const id = useId();
  const setHarness = useCallback(
    (value: string) => {
      if (!isRoleHarness(value)) {
        return;
      }
      // Keep the model when the new harness offers it too.
      const models = modelsFor(value);
      const keep = models.some((model) => model.id === draft.modelId);
      update({
        harnessId: value,
        modelId: keep ? draft.modelId : (models[0]?.id ?? ""),
      });
    },
    [draft.modelId, update]
  );
  const setModel = useCallback(
    (modelId: string) => update({ modelId }),
    [update]
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField htmlFor={`${id}-harness`} label="Coding agent">
        <Select onValueChange={setHarness} value={draft.harnessId}>
          <SelectTrigger className="w-full" id={`${id}-harness`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {roleHarnessIds.map((harness) => (
              <SelectItem key={harness} value={harness}>
                <HarnessIcon harness={harnessIconId(harness)} size={14} />
                {harnessName(harness)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField htmlFor={`${id}-model`} label="Model">
        <Select onValueChange={setModel} value={draft.modelId}>
          <SelectTrigger className="w-full" id={`${id}-model`}>
            <SelectValue placeholder="Choose a model" />
          </SelectTrigger>
          <SelectContent position="popper">
            {modelsFor(draft.harnessId).map((model) => (
              <SelectItem key={model.id} value={model.id}>
                <ProviderIcon provider={model.provider} size={14} />
                {model.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
    </div>
  );
};

const OwnerField = ({
  orchestrators,
  value,
  onChange,
}: {
  onChange: (orchestratorId: string) => void;
  orchestrators: readonly OrchestratorView[];
  value: string;
}) => {
  const id = useId();
  return (
    <FormField
      hint="Only this orchestrator delegates to the role. Handoff can still borrow it when it recalls a hand-off."
      htmlFor={id}
      label="Belongs to"
    >
      <Select onValueChange={onChange} value={value}>
        <SelectTrigger className="w-full sm:w-[260px]" id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {orchestrators.map((orchestrator) => (
            <SelectItem key={orchestrator._id} value={orchestrator._id}>
              <TeamAvatar orchestrator={orchestrator} size={16} />
              {orchestrator.name}
              {orchestrator.isLead ? (
                <span className="text-fg-3">(lead)</span>
              ) : null}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormField>
  );
};

const RoleForm = ({
  draft,
  orchestrators,
  slug,
  update,
}: {
  draft: AgentRoleInput;
  orchestrators: readonly OrchestratorView[];
  /** The saved role's slug: the stable seed of its derived look. */
  slug: string | undefined;
  update: UpdateDraft;
}) => {
  const id = useId();
  const look = roleLook({ ...draft, slug });
  const setText =
    (key: "name" | "purpose" | "instructions") =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      update({ [key]: event.target.value });
  const setBudget = (event: ChangeEvent<HTMLInputElement>) =>
    update({ budgetPerSessionUsd: event.target.valueAsNumber || 0 });
  const setContainerSize = useCallback(
    (containerSize: ContainerSize) => update({ containerSize }),
    [update]
  );
  const setPermission = useCallback(
    (permission: RolePermission) => update({ permission }),
    [update]
  );
  const setIntegration = (key: string) => (on: boolean) =>
    update({ integrationIds: toggleIn(draft.integrationIds, key, on) });
  const setApproval = (key: ApprovalGate) => (on: boolean) =>
    update({ approvals: toggleIn(draft.approvals, key, on) });
  const setOwner = useCallback(
    (orchestratorId: string) =>
      update({ orchestratorId: orchestratorId as OrchestratorId }),
    [update]
  );
  const budget = Number.isFinite(draft.budgetPerSessionUsd)
    ? draft.budgetPerSessionUsd
    : 0;

  return (
    <>
      <header className="flex items-start gap-3.5">
        <RoleAvatar role={{ ...look, harnessId: draft.harnessId }} size={48} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Input
            aria-label="Role name"
            className="h-9 text-lg font-semibold"
            maxLength={64}
            onChange={setText("name")}
            placeholder="Role name, e.g. Investigator"
            value={draft.name}
          />
          <Input
            aria-label="Purpose"
            maxLength={500}
            onChange={setText("purpose")}
            placeholder="One line: when the orchestrator should pick this role"
            value={draft.purpose}
          />
        </div>
      </header>

      <SheetSection title="Face and colour">
        <LookFields color={look.color} icon={look.icon} update={update} />
      </SheetSection>

      <SheetSection title="Team">
        <OwnerField
          onChange={setOwner}
          orchestrators={orchestrators}
          value={draft.orchestratorId}
        />
      </SheetSection>

      <SheetSection title="Instructions">
        <Textarea
          aria-describedby={`${id}-instructions-hint`}
          aria-label="Instructions"
          className="min-h-[132px] text-base leading-[1.55]"
          maxLength={8000}
          onChange={setText("instructions")}
          placeholder="How this worker should approach a task, what to report back and what it must never do."
          value={draft.instructions}
        />
        <p className="text-fg-3 mt-1.5 text-xs" id={`${id}-instructions-hint`}>
          Added to the system prompt of every session this role starts. The
          orchestrator also reads it when it picks a role.
        </p>
      </SheetSection>

      <SheetSection title="Runs on">
        <RunsOnFields draft={draft} update={update} />
      </SheetSection>

      <SheetSection title="Machine">
        <MachinePicker
          describedBy={`${id}-machine-hint`}
          onChange={setContainerSize}
          value={draft.containerSize ?? DEFAULT_CONTAINER_SIZE}
        />
        <p className="text-fg-3 mt-1.5 text-xs" id={`${id}-machine-hint`}>
          Bigger machines run builds and tests faster and cost more while
          running. Give QA roles more and research roles less.
        </p>
      </SheetSection>

      <SheetSection title="Permission level">
        <PermissionPicker onChange={setPermission} value={draft.permission} />
      </SheetSection>

      <SheetSection
        meta={`${draft.integrationIds.length} of ${roleIntegrations.length}`}
        title="Tools and MCP servers"
      >
        <ul className="overflow-hidden rounded-xl border">
          {roleIntegrations.map((key) => (
            <ToggleRow
              control={
                <Switch
                  checked={draft.integrationIds.includes(key)}
                  id={`${id}-int-${key}`}
                  onCheckedChange={setIntegration(key)}
                />
              }
              description={integrationInfo[key].description}
              icon={
                <span className="bg-background grid size-7 shrink-0 place-items-center rounded-md border">
                  <IntegrationIcon name={key} size={15} />
                </span>
              }
              id={`${id}-int-${key}`}
              key={key}
              title={integrationInfo[key].label}
            />
          ))}
        </ul>
      </SheetSection>

      <SheetSection title="Guardrails">
        <FormField
          hint={
            budget > 0
              ? `The session stops and reports back once it spends ${formatUsd(budget)}. 0 = no cap.`
              : "No cap. The session runs until it finishes. 0 = no cap."
          }
          htmlFor={`${id}-budget`}
          label="Max budget per session"
        >
          <div className="relative w-[140px]">
            <span
              aria-hidden="true"
              className="text-fg-3 absolute top-1/2 left-2.5 -translate-y-1/2 text-sm"
            >
              $
            </span>
            <Input
              className="pl-6 tabular-nums"
              id={`${id}-budget`}
              inputMode="decimal"
              max={MAX_BUDGET_USD}
              min={0}
              onChange={setBudget}
              placeholder="No cap"
              step={0.5}
              type="number"
              value={
                Number.isFinite(draft.budgetPerSessionUsd) &&
                draft.budgetPerSessionUsd > 0
                  ? draft.budgetPerSessionUsd
                  : ""
              }
            />
          </div>
        </FormField>
        <p className="mt-4 mb-2 text-sm font-medium">Requires approval for</p>
        <ul className="overflow-hidden rounded-xl border">
          {approvalGates.map((gate) => (
            <ToggleRow
              control={
                <Switch
                  checked={draft.approvals.includes(gate)}
                  id={`${id}-gate-${gate}`}
                  onCheckedChange={setApproval(gate)}
                />
              }
              description={approvalInfo[gate].description}
              id={`${id}-gate-${gate}`}
              key={gate}
              title={approvalInfo[gate].label}
            />
          ))}
        </ul>
      </SheetSection>
    </>
  );
};

interface RoleEditorProps {
  canManage: boolean;
  defaultOwnerId: OrchestratorId;
  formId: string;
  /** A save hit a newer revision than `staleRevision` (the one it edited). */
  onConflict: (staleRevision: number) => void;
  onDone: () => void;
  orchestrators: readonly OrchestratorView[];
  role: AgentRoleView | null;
  setSubmitting: (submitting: boolean) => void;
}

const RoleEditor = ({
  canManage,
  defaultOwnerId,
  formId,
  onConflict,
  onDone,
  orchestrators,
  role,
  setSubmitting,
}: RoleEditorProps) => {
  // The role as it was when editing started: saves send its revision and
  // only the fields that differ from it.
  const [base] = useState(() => role);
  const { roles } = useAgentRoles();
  // A new role starts on the colour its teammates use least; its icon
  // follows the name until someone picks one.
  const [draft, setDraft] = useState<AgentRoleInput>(() =>
    role
      ? inputOf(role)
      : { ...emptyRoleInput(defaultOwnerId), color: leastUsedRoleColor(roles) }
  );
  const createRole = useCreateAgentRole();
  const updateRole = useUpdateAgentRole();
  const update = useCallback<UpdateDraft>(
    (patch) => setDraft((current) => ({ ...current, ...patch })),
    []
  );

  const save = useCallback(async () => {
    const name = draft.name.trim();
    const next = { ...draft, name };
    if (!base) {
      // Store the look the sheet showed, so it never shifts with a rename.
      await createRole({ ...next, ...roleLook(next) });
      toast.success(`Created ${name}`);
      return;
    }
    const patch = patchOf(inputOf(base), next);
    if (Object.keys(patch).length > 0) {
      await updateRole({
        id: base._id,
        expectedRevision: base.revision,
        patch,
      });
      toast.success(`Saved ${name}`);
    }
  }, [base, createRole, draft, updateRole]);

  const submit = useCallback(async () => {
    const problem = draftProblem(draft);
    if (problem) {
      toast.error(problem);
      return;
    }
    setSubmitting(true);
    try {
      await save();
      onDone();
    } catch (error) {
      toast.error(
        messageOf(
          error,
          base
            ? "Couldn't save the role. Try again."
            : "Couldn't create the role. Try again."
        )
      );
      if (base && isConflict(error)) {
        onConflict(base.revision);
      }
    } finally {
      setSubmitting(false);
    }
  }, [base, draft, onConflict, onDone, save, setSubmitting]);

  return (
    <SheetForm disabled={!canManage} id={formId} onSubmit={submit}>
      <RoleForm
        draft={draft}
        orchestrators={orchestrators}
        slug={base?.slug}
        update={update}
      />
    </SheetForm>
  );
};

const ArchiveRole = ({
  role,
  onClose,
}: {
  onClose: () => void;
  role: AgentRoleView;
}) => {
  const archiveRole = useArchiveAgentRole();
  const confirm = useCallback(async () => {
    try {
      await archiveRole({ id: role._id });
    } catch (error) {
      toast.error(messageOf(error, "Couldn't archive the role. Try again."));
      return false;
    }
    onClose();
    toast.success(`Archived ${role.name}`);
    return true;
  }, [archiveRole, onClose, role._id, role.name]);
  return (
    <ConfirmAction
      confirmLabel="Archive role"
      description={`${role.name} stops being offered to its orchestrator. Rules that started it no longer pick a role.`}
      onConfirm={confirm}
      title={`Archive ${role.name}?`}
      triggerLabel="Archive"
    />
  );
};

interface RoleSheetProps {
  /** Whether the viewer may edit (`agent:manage`); else the sheet is read-only. */
  canManage: boolean;
  /** Orchestrator a new role belongs to (`?owner=` on /agents, else the lead). */
  defaultOwnerId: OrchestratorId | undefined;
  onClose: () => void;
  orchestrators: readonly OrchestratorView[];
  /** `undefined` closes the sheet, `null` opens a blank role. */
  role: AgentRoleView | null | undefined;
}

/** `?role=<slug>` detail and edit drawer; `?role=new` creates a role. */
export const RoleSheet = ({
  canManage,
  defaultOwnerId,
  onClose,
  orchestrators,
  role,
}: RoleSheetProps) => {
  const formId = useId();
  const [submitting, setSubmitting] = useState(false);
  // Bumped on a conflict: the editor restarts from the latest saved role,
  // once the newer revision has arrived (it can lag the error).
  const [resets, setResets] = useState(0);
  const [staleRevision, setStaleRevision] = useState<number | null>(null);
  const onConflict = useCallback(
    (revision: number) => setStaleRevision(revision),
    []
  );
  // Keep the last role rendered while the sheet animates closed.
  const [shown, setShown] = useState(role);
  if (role !== undefined && role !== shown) {
    setShown(role);
  }
  if (staleRevision !== null && shown && shown.revision !== staleRevision) {
    setStaleRevision(null);
    setResets((count) => count + 1);
  }
  const isNew = shown === null;
  const readOnly = !canManage;
  const owner = defaultOwnerId ?? orchestrators[0]?._id;
  const canRender = shown !== undefined && owner !== undefined;
  const title = isNew ? "New role" : (shown?.name ?? "");

  return (
    <EditSheet
      crumb="Agent roles"
      description={
        readOnly
          ? "How this worker role runs: instructions, coding agent, model, tools and guardrails."
          : "Edit how this worker role runs: instructions, coding agent, model, tools and guardrails."
      }
      footerStart={
        shown && canManage ? (
          <ArchiveRole onClose={onClose} role={shown} />
        ) : null
      }
      formId={formId}
      icon={shown ? <RoleAvatar role={shown} size={16} /> : null}
      onClose={onClose}
      open={role !== undefined}
      readOnly={readOnly}
      submitLabel={isNew ? "Create role" : "Save changes"}
      submitting={submitting}
      title={title}
    >
      {canRender ? (
        <RoleEditor
          canManage={canManage}
          defaultOwnerId={owner}
          formId={formId}
          key={`${shown?._id ?? "new"}:${resets}`}
          onConflict={onConflict}
          onDone={onClose}
          orchestrators={orchestrators}
          role={shown}
          setSubmitting={setSubmitting}
        />
      ) : null}
    </EditSheet>
  );
};
