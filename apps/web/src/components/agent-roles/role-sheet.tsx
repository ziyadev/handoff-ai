import type { ContainerSize } from "@handoff/backend/convex/containerSizes";
import { DEFAULT_CONTAINER_SIZE } from "@handoff/backend/convex/containerSizes";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { BrainSettings } from "#/components/agent-files/brain-settings.tsx";
import {
  EditSheet,
  FormField,
  SheetForm,
  ToggleRow,
} from "#/components/agent-roles/edit-sheet.tsx";
import { MachinePicker } from "#/components/agent-roles/machine-picker.tsx";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import {
  harnessName,
  modelsFor,
  PermissionIcon,
  TeamAvatar,
} from "#/components/agent-roles/role-parts.tsx";
import { MarkPicker } from "#/components/avatars/mark-picker.tsx";
import {
  HarnessIcon,
  IntegrationIcon,
  ProviderIcon,
} from "#/components/brand-icons/brand-icon.tsx";
import { SheetSection } from "#/components/harnesses/harness-ui.tsx";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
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
import { useDraftMark } from "#/hooks/use-draft-mark.ts";
import type { StoredMark } from "#/lib/agent-marks.ts";
import { resolveMark } from "#/lib/agent-marks.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { harnessIconId } from "#/lib/models.ts";
import {
  isConflict,
  messageOf,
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
  approvals: role.approvals,
  mark: role.mark,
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
    <fieldset
      className={cn(
        "grid gap-2 border-0 p-0",
        permissionLevels.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"
      )}
    >
      <legend className="sr-only">Permission level</legend>
      {permissionLevels.map((level) => (
        <PermissionOption
          checked={
            value === level ||
            // Desktop shows "open-prs" as "edit-code" (no pull requests).
            (IS_DESKTOP && level === "edit-code" && value === "open-prs")
          }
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
  canManage,
  draft,
  orchestrators,
  icon,
  roleId,
  update,
}: {
  canManage: boolean;
  draft: AgentRoleInput;
  orchestrators: readonly OrchestratorView[];
  /** The icon the saved role had before marks. */
  icon: AgentRoleView["icon"];
  /** The saved role (absent while creating one): its Brain section. */
  roleId?: string;
  update: UpdateDraft;
}) => {
  const id = useId();
  const mark = useDraftMark({ icon, mark: draft.mark, name: draft.name });
  const setMark = useCallback(
    (next: StoredMark) => update({ mark: next }),
    [update]
  );
  const setText =
    (key: "name" | "purpose" | "instructions") =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      update({ [key]: event.target.value });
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

  return (
    <>
      <header className="flex items-start gap-3.5">
        <RoleAvatar role={{ mark }} size={48} />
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

      <SheetSection title="Avatar">
        <MarkPicker
          description={`${draft.purpose}\n${draft.instructions}`}
          name={draft.name}
          onChange={setMark}
          value={mark}
        />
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

      {roleId ? (
        <SheetSection title="Brain">
          <p className="text-fg-2 mb-2.5 text-sm">
            Its own files, kept in Handoff: AGENT.md (the instructions above),
            USER.md, MEMORY.md and its skills. Every session reads them, and it
            updates them when you give it feedback.
          </p>
          <BrainSettings
            readOnly={!canManage}
            target={{ kind: "role", id: roleId }}
          />
        </SheetSection>
      ) : null}

      <SheetSection title="Runs on">
        <RunsOnFields draft={draft} update={update} />
        {IS_DESKTOP ? (
          <p className="text-fg-3 mt-1.5 text-xs">
            Runs on this computer with its {harnessName(draft.harnessId)} login.
            In a git folder it works on its own branch, and your files change
            only when Handoff merges that branch after someone approves. In a
            plain folder it changes the files directly.
          </p>
        ) : null}
      </SheetSection>

      {IS_DESKTOP ? null : (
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
      )}

      <SheetSection title="Permission level">
        <PermissionPicker onChange={setPermission} value={draft.permission} />
      </SheetSection>

      <SheetSection
        meta={`${draft.integrationIds.filter((key) => roleIntegrations.some((shown) => shown === key)).length} of ${roleIntegrations.length}`}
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
        <p className="mb-2 text-sm font-medium">Requires approval for</p>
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
  const [draft, setDraft] = useState<AgentRoleInput>(() =>
    role ? inputOf(role) : emptyRoleInput(defaultOwnerId)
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
      // Store the mark the sheet showed, so it never shifts with a rename.
      await createRole({ ...next, mark: resolveMark(next) });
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
        canManage={canManage}
        draft={draft}
        icon={base?.icon}
        orchestrators={orchestrators}
        roleId={base?._id}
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
