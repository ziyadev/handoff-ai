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
import {
  modelsFor,
  PermissionIcon,
  RoleAvatar,
} from "#/components/agent-roles/role-parts.tsx";
import {
  HarnessIcon,
  IntegrationIcon,
  ProviderIcon,
} from "#/components/brand-icons/brand-icon.tsx";
import { SheetSection } from "#/components/harnesses/harness-ui.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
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
import type {
  AgentRole,
  ApprovalGate,
  PermissionLevel,
  RoleIntegration,
} from "#/lib/mock-agent-roles.ts";
import {
  approvalGates,
  approvalInfo,
  emptyRole,
  integrationInfo,
  permissionInfo,
  permissionLevels,
  roleHarnesses,
  roleIntegrations,
} from "#/lib/mock-agent-roles.ts";
import type { HarnessName } from "#/lib/mock-data.ts";
import {
  uniqueRoleId,
  useOrchestrators,
} from "#/lib/mock-orchestrator-store.ts";
import { harnessIdFromName } from "#/lib/models.ts";

const NON_SLUG = /[^a-z0-9]+/gu;
const EDGE_DASHES = /^-|-$/gu;

const toggleIn = <T,>(list: T[], item: T, on: boolean) =>
  on ? [...list, item] : list.filter((value) => value !== item);

const slugify = (name: string) =>
  name.trim().toLowerCase().replace(NON_SLUG, "-").replace(EDGE_DASHES, "");

const isHarness = (value: string): value is HarnessName =>
  roleHarnesses.some((harness) => harness === value);

const PermissionOption = ({
  level,
  checked,
  name,
  onSelect,
}: {
  checked: boolean;
  level: PermissionLevel;
  name: string;
  onSelect: (level: PermissionLevel) => void;
}) => {
  const select = useCallback(() => onSelect(level), [level, onSelect]);
  return (
    <label
      className={cn(
        "flex cursor-pointer flex-col gap-1 rounded-lg border p-2.5 transition-colors",
        "has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:bg-surface-2 hover:border-border-strong"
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
  onChange: (value: PermissionLevel) => void;
  value: PermissionLevel;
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

const RunsOnFields = ({
  draft,
  update,
}: {
  draft: AgentRole;
  update: (patch: Partial<AgentRole>) => void;
}) => {
  const id = useId();
  const setHarness = useCallback(
    (value: string) => {
      if (!isHarness(value)) {
        return;
      }
      const [first] = modelsFor(value);
      update({ harness: value, modelId: first?.id ?? "" });
    },
    [update]
  );
  const setModel = useCallback(
    (modelId: string) => update({ modelId }),
    [update]
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField htmlFor={`${id}-harness`} label="Harness">
        <Select onValueChange={setHarness} value={draft.harness}>
          <SelectTrigger className="w-full" id={`${id}-harness`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {roleHarnesses.map((harness) => (
              <SelectItem key={harness} value={harness}>
                <HarnessIcon harness={harnessIdFromName(harness)} size={14} />
                {harness}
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
            {modelsFor(draft.harness).map((model) => (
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
  value,
  onChange,
}: {
  onChange: (orchestratorId: string) => void;
  value: string;
}) => {
  const id = useId();
  const orchestrators = useOrchestrators();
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
            <SelectItem key={orchestrator.id} value={orchestrator.id}>
              <OrchestratorAvatar orchestratorId={orchestrator.id} size={16} />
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
  update,
}: {
  draft: AgentRole;
  update: (patch: Partial<AgentRole>) => void;
}) => {
  const id = useId();
  const setText =
    (key: "name" | "purpose" | "instructions") =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      update({ [key]: event.target.value });
  const setBudget = (event: ChangeEvent<HTMLInputElement>) =>
    update({ budgetPerSession: Number(event.target.value) });
  const setPermission = useCallback(
    (permission: PermissionLevel) => update({ permission }),
    [update]
  );
  const setIntegration = (key: RoleIntegration) => (on: boolean) =>
    update({ integrations: toggleIn(draft.integrations, key, on) });
  const setApproval = (key: ApprovalGate) => (on: boolean) =>
    update({ approvals: toggleIn(draft.approvals, key, on) });
  const setOwner = useCallback(
    (orchestratorId: string) => update({ orchestratorId }),
    [update]
  );

  return (
    <>
      <header className="flex items-start gap-3.5">
        <RoleAvatar role={draft} size={48} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Input
            aria-label="Role name"
            className="h-9 text-lg font-semibold"
            onChange={setText("name")}
            placeholder="Role name, e.g. Investigator"
            value={draft.name}
          />
          <Input
            aria-label="Purpose"
            onChange={setText("purpose")}
            placeholder="One line: when the orchestrator should pick this role"
            value={draft.purpose}
          />
        </div>
      </header>

      <SheetSection title="Team">
        <OwnerField onChange={setOwner} value={draft.orchestratorId} />
      </SheetSection>

      <SheetSection title="Instructions">
        <Textarea
          aria-describedby={`${id}-instructions-hint`}
          aria-label="Instructions"
          className="min-h-[132px] text-base leading-[1.55]"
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

      <SheetSection title="Permission level">
        <PermissionPicker onChange={setPermission} value={draft.permission} />
      </SheetSection>

      <SheetSection
        meta={`${draft.integrations.length} of ${roleIntegrations.length}`}
        title="Tools and MCP servers"
      >
        <ul className="overflow-hidden rounded-xl border">
          {roleIntegrations.map((key) => (
            <ToggleRow
              control={
                <Switch
                  checked={draft.integrations.includes(key)}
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
          hint={`The session stops and reports back once it spends ${formatUsd(draft.budgetPerSession || 0)}.`}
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
              min={0.5}
              onChange={setBudget}
              step={0.5}
              type="number"
              value={draft.budgetPerSession}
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

const RoleEditor = ({
  formId,
  role,
  onSave,
  defaultOwner,
}: {
  defaultOwner: string | undefined;
  formId: string;
  onSave: (role: AgentRole) => void;
  role: AgentRole | null;
}) => {
  const [draft, setDraft] = useState<AgentRole>(
    () =>
      role ?? {
        ...emptyRole(),
        orchestratorId: defaultOwner ?? emptyRole().orchestratorId,
      }
  );
  const update = useCallback(
    (patch: Partial<AgentRole>) =>
      setDraft((current) => ({ ...current, ...patch })),
    []
  );
  const submit = useCallback(() => {
    const name = draft.name.trim();
    if (!name) {
      toast.error("Give the role a name");
      return;
    }
    onSave({ ...draft, name, id: draft.id || uniqueRoleId(slugify(name)) });
  }, [draft, onSave]);
  return (
    <SheetForm id={formId} onSubmit={submit}>
      <RoleForm draft={draft} update={update} />
    </SheetForm>
  );
};

interface RoleSheetProps {
  /** Orchestrator a new role belongs to (`?owner=` on /agents). */
  defaultOwner?: string;
  onClose: () => void;
  onSave: (role: AgentRole) => void;
  /** `undefined` closes the sheet, `null` opens a blank role. */
  role: AgentRole | null | undefined;
}

/** `?role=<id>` detail and edit drawer; `?role=new` creates a role. */
export const RoleSheet = ({
  role,
  onClose,
  onSave,
  defaultOwner,
}: RoleSheetProps) => {
  const formId = useId();
  // Keep the last role rendered while the sheet animates closed.
  const [shown, setShown] = useState(role);
  if (role !== undefined && role !== shown) {
    setShown(role);
  }
  const isNew = shown === null;

  return (
    <EditSheet
      crumb="Agent roles"
      description="Edit how this worker role runs: instructions, harness, model, tools and guardrails."
      formId={formId}
      icon={shown ? <RoleAvatar role={shown} size={16} /> : null}
      onClose={onClose}
      open={role !== undefined}
      submitLabel={isNew ? "Create role" : "Save changes"}
      title={isNew ? "New role" : (shown?.name ?? "")}
    >
      {shown === undefined ? null : (
        <RoleEditor
          defaultOwner={defaultOwner}
          formId={formId}
          key={shown?.id ?? "new"}
          onSave={onSave}
          role={shown}
        />
      )}
    </EditSheet>
  );
};
