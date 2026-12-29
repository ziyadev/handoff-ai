import type { ContainerSize } from "@handoff/backend/convex/containerSizes";
import { DEFAULT_CONTAINER_SIZE } from "@handoff/backend/convex/containerSizes";
import { Settings02Icon } from "@hugeicons/core-free-icons";
import { useCallback, useId } from "react";
import { FormField, ToggleRow } from "#/components/agent-roles/edit-sheet.tsx";
import { MachinePicker } from "#/components/agent-roles/machine-picker.tsx";
import {
  harnessName,
  modelName,
  modelsFor,
  TeamAvatar,
} from "#/components/agent-roles/role-parts.tsx";
import {
  HarnessIcon,
  IntegrationIcon,
  ProviderIcon,
} from "#/components/brand-icons/brand-icon.tsx";
import { SaveState } from "#/components/team/peek/inline-text.tsx";
import {
  useSaveRole,
  useTrackedSave,
} from "#/components/team/peek/use-save.ts";
import { SettingsCard } from "#/components/team/profile/profile-section.tsx";
import { RoleDesktopApps } from "#/components/team/profile/role-desktop-apps.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { harnessIconId } from "#/lib/models.ts";
import type {
  AgentRolePatch,
  AgentRoleView,
  OrchestratorId,
  OrchestratorView,
  RoleHarnessId,
} from "#/lib/team-types.ts";
import {
  integrationInfo,
  roleHarnessIds,
  roleIntegrations,
} from "#/lib/team-types.ts";

// "How it runs": the agent's AI app, model, its team, tools and (cloud)
// machine, folded to one line by default. What it may change is no choice
// here: it gets a sensible default, and its "Ask me first" list is where a
// person says what to check with them about. This is the only
// place model ids and the like show; every control saves when it changes.

const isRoleHarness = (value: string): value is RoleHarnessId =>
  roleHarnessIds.some((harness) => harness === value);

const RunsOn = ({
  onSave,
  role,
}: {
  onSave: (patch: AgentRolePatch) => Promise<void>;
  role: AgentRoleView;
}) => {
  const id = useId();
  const setHarness = useCallback(
    (value: string) => {
      if (!isRoleHarness(value) || value === role.harnessId) {
        return;
      }
      // Keep the model when the new app offers it too.
      const models = modelsFor(value);
      const keep = models.some((model) => model.id === role.modelId);
      onSave({
        harnessId: value,
        modelId: keep ? role.modelId : (models[0]?.id ?? role.modelId),
      }).catch(() => undefined);
    },
    [onSave, role.harnessId, role.modelId]
  );
  const setModel = useCallback(
    (modelId: string) => {
      if (modelId !== role.modelId) {
        onSave({ modelId }).catch(() => undefined);
      }
    },
    [onSave, role.modelId]
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField htmlFor={`${id}-harness`} label="AI app">
        <Select onValueChange={setHarness} value={role.harnessId}>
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
        <Select onValueChange={setModel} value={role.modelId}>
          <SelectTrigger className="w-full" id={`${id}-model`}>
            <SelectValue placeholder="Choose a model" />
          </SelectTrigger>
          <SelectContent position="popper">
            {modelsFor(role.harnessId).map((model) => (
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

const TeamField = ({
  onSave,
  role,
  teams,
}: {
  onSave: (patch: AgentRolePatch) => Promise<void>;
  role: AgentRoleView;
  teams: readonly OrchestratorView[];
}) => {
  const id = useId();
  const move = useCallback(
    (value: string) => {
      if (value !== role.orchestratorId) {
        onSave({ orchestratorId: value as OrchestratorId }).catch(
          () => undefined
        );
      }
    },
    [onSave, role.orchestratorId]
  );
  return (
    <FormField
      hint="Only this team's lead gives it work. Handoff can still borrow it."
      htmlFor={id}
      label="Team"
    >
      <Select onValueChange={move} value={role.orchestratorId}>
        <SelectTrigger className="w-full sm:w-[260px]" id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {teams.map((team) => (
            <SelectItem key={team._id} value={team._id}>
              <TeamAvatar orchestrator={team} size={16} />
              {team.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormField>
  );
};

const ToolSwitches = ({
  onSave,
  role,
}: {
  onSave: (patch: AgentRolePatch) => Promise<void>;
  role: AgentRoleView;
}) => {
  const id = useId();
  const toggle = (key: string) => (on: boolean) => {
    const next = on
      ? [...role.integrationIds, key]
      : role.integrationIds.filter((item) => item !== key);
    onSave({ integrationIds: next }).catch(() => undefined);
  };
  if (roleIntegrations.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">Tools it can use</p>
      <ul className="overflow-hidden rounded-xl border">
        {roleIntegrations.map((key) => (
          <ToggleRow
            control={
              <Switch
                checked={role.integrationIds.includes(key)}
                id={`${id}-${key}`}
                onCheckedChange={toggle(key)}
              />
            }
            description={integrationInfo[key].description}
            icon={
              <span className="bg-background grid size-7 shrink-0 place-items-center rounded-md border">
                <IntegrationIcon name={key} size={15} />
              </span>
            }
            id={`${id}-${key}`}
            key={key}
            title={integrationInfo[key].label}
          />
        ))}
      </ul>
    </div>
  );
};

export const RoleHowItRuns = ({
  canManage,
  role,
  teams,
}: {
  canManage: boolean;
  role: AgentRoleView;
  teams: readonly OrchestratorView[];
}) => {
  const { save, status } = useTrackedSave(useSaveRole(role));
  const setMachine = useCallback(
    (containerSize: ContainerSize) => {
      save({ containerSize }).catch(() => undefined);
    },
    [save]
  );
  return (
    <SettingsCard
      icon={<Icon icon={Settings02Icon} />}
      status={<SaveState status={status} />}
      summary={`Runs on ${harnessName(role.harnessId)} · ${modelName(role.harnessId, role.modelId)}`}
      title="How it runs"
    >
      <fieldset
        className="flex min-w-0 flex-col gap-4 border-0 p-0"
        disabled={!canManage}
      >
        <RunsOn onSave={save} role={role} />
        <TeamField onSave={save} role={role} teams={teams} />
        <ToolSwitches onSave={save} role={role} />
        {IS_DESKTOP ? <RoleDesktopApps role={role} /> : null}
        {IS_DESKTOP ? null : (
          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-medium">Machine</p>
            <MachinePicker
              onChange={setMachine}
              value={role.containerSize ?? DEFAULT_CONTAINER_SIZE}
            />
          </div>
        )}
      </fieldset>
    </SettingsCard>
  );
};
