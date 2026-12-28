import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { orchestratorDefaultMode } from "@handoff/backend/convex/threadPermissions";
import {
  Add01Icon,
  MessageMultiple01Icon,
  Settings02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useMemo } from "react";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { DefaultModePicker } from "#/components/orchestrator/default-mode-picker.tsx";
import { ModelPicker } from "#/components/orchestrator/model-picker.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { OrchestratorStatusBadge } from "#/components/orchestrator/orchestrator-parts.tsx";
import { teamOf } from "#/components/orchestrator/page/orchestrator-team.tsx";
import { ScopeTags } from "#/components/orchestrator/scope-tags.tsx";
import { InlineText, SaveState } from "#/components/team/peek/inline-text.tsx";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import {
  useSaveTeam,
  useTrackedSave,
} from "#/components/team/peek/use-save.ts";
import { AvatarButton } from "#/components/team/profile/avatar-button.tsx";
import {
  BrainSlot,
  InstructionsSection,
} from "#/components/team/profile/brain-slot.tsx";
import {
  ProfileSection,
  SettingsCard,
} from "#/components/team/profile/profile-section.tsx";
import { SkillChips } from "#/components/team/profile/skill-chips.tsx";
import { NewAgentButton } from "#/components/team-create/new-agent-button.tsx";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { workingSummary } from "#/components/teammates/teammate-data.ts";
import { WorkingBadge } from "#/components/teammates/teammate-header.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { StoredMark } from "#/lib/agent-marks.ts";
import { resolveMark, specialistIcon } from "#/lib/agent-marks.ts";
import { permissionModeInfo } from "#/lib/permission-modes.ts";
import { useOrchestrators } from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { orchestratorModelsQuery } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

// A team's profile (its lead, an orchestrator), shared by the team peek and
// the team page's Profile tab: who leads it, what it owns (the Brain slot),
// its topics, its agents, skills and how it runs. Fields save themselves.

/** "Handoff · runs every task" or "Team lead · gets work from Handoff". */
export const teamKind = (team: OrchestratorView) =>
  team.isLead ? "Runs every task" : "Team lead · gets work from Handoff";

export const TeamActions = ({
  size = "default",
  team,
}: {
  size?: "default" | "sm";
  team: OrchestratorView;
}) => {
  const canCreate = useCan("thread:create");
  if (!canCreate) {
    return null;
  }
  return (
    <Button asChild size={size} variant="secondary">
      <Link search={{ with: `orchestrator:${team.slug}` }} to="/dashboard">
        <Icon icon={MessageMultiple01Icon} />
        Chat
      </Link>
    </Button>
  );
};

export const TeamHeader = ({
  actions,
  canManage,
  team,
  variant,
  working,
}: {
  actions?: ReactNode;
  canManage: boolean;
  team: OrchestratorView;
  variant: "page" | "peek";
  working: readonly WorkingAgent[] | undefined;
}) => {
  const save = useSaveTeam(team);
  const saveName = useCallback((name: string) => save({ name }), [save]);
  const saveMark = useCallback((mark: StoredMark) => save({ mark }), [save]);
  const page = variant === "page";
  const live = working && working.length > 0 ? "working" : undefined;
  const avatar = (
    <OrchestratorAvatar
      icon={team.icon}
      isLead={team.isLead}
      mark={team.mark}
      name={team.name}
      size={page ? 40 : 36}
      state={live}
    />
  );
  return (
    <header className="flex flex-wrap items-start gap-3">
      {/* The lead wears Handoff's own mark. */}
      <AvatarButton
        avatar={avatar}
        description={team.charter}
        name={team.name}
        onSave={saveMark}
        readOnly={!canManage || team.isLead}
        value={resolveMark({
          icon: specialistIcon(team.icon),
          mark: team.mark,
          name: team.name,
        })}
      />
      <div className="flex min-w-0 flex-1 basis-[220px] flex-col gap-1">
        <InlineText
          ariaLabel="Team name"
          className={cn(
            "font-semibold",
            page
              ? "text-2xl leading-[1.2] tracking-[-0.022em]"
              : "text-xl leading-[1.3] tracking-[-0.018em]"
          )}
          maxLength={64}
          onSave={saveName}
          readOnly={!canManage}
          required
          value={team.name}
        />
        <div className="text-fg-3 flex flex-wrap items-center gap-1.5 text-sm">
          {team.isLead ? <Badge variant="brand">Lead</Badge> : null}
          <span>{teamKind(team)}</span>
          {team.status === "paused" ? (
            <OrchestratorStatusBadge status="paused" />
          ) : (
            <WorkingBadge agents={working} />
          )}
        </div>
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-1.5 max-sm:w-full">
          {actions}
        </div>
      ) : null}
    </header>
  );
};

const AgentRow = ({
  role,
  working,
}: {
  role: AgentRoleView;
  working: readonly WorkingAgent[] | undefined;
}) => {
  const busy = (working?.length ?? 0) > 0;
  return (
    <li>
      <PeekLink
        className="hover:bg-surface-2 -mx-2 flex min-h-11 items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
        peek={{ kind: "role", slug: role.slug }}
      >
        <RoleAvatar
          role={role}
          size={24}
          state={busy ? "working" : undefined}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-base font-[450]">{role.name}</span>
          <span className="text-fg-3 truncate text-sm">
            {role.purpose || "No summary yet"}
          </span>
        </span>
        {busy ? (
          <span className="text-fg-2 flex shrink-0 items-center gap-1.5 text-xs">
            <span
              aria-hidden="true"
              className="bg-st-progress size-1.5 rounded-full motion-safe:animate-pulse"
            />
            {workingSummary(working)}
          </span>
        ) : null}
      </PeekLink>
    </li>
  );
};

export const TeamAgents = ({
  byRole,
  canManage,
  roles,
  team,
}: {
  byRole: ReadonlyMap<string, WorkingAgent[]>;
  canManage: boolean;
  roles: readonly AgentRoleView[];
  team: OrchestratorView;
}) => (
  <ProfileSection
    actions={
      canManage ? (
        <NewAgentButton size="sm" teamSlug={team.slug} variant="ghost">
          <Icon icon={Add01Icon} />
          Add agent
        </NewAgentButton>
      ) : null
    }
    count={roles.length}
    title="Agents"
  >
    {roles.length === 0 ? (
      <p className="text-fg-3 text-sm">
        No agents yet. {team.name} does the work itself until you add one.
      </p>
    ) : (
      <ul className="flex flex-col">
        {roles.map((role) => (
          <AgentRow key={role._id} role={role} working={byRole.get(role._id)} />
        ))}
      </ul>
    )}
  </ProfileSection>
);

const NO_MODELS: readonly { id: string; label: string }[] = [];

const modelLabel = (
  models: readonly { id: string; label: string }[],
  id: string
) => models.find((model) => model.id === id)?.label ?? id;

export const TeamHowItRuns = ({
  canManage,
  team,
}: {
  canManage: boolean;
  team: OrchestratorView;
}) => {
  const { save, status } = useTrackedSave(useSaveTeam(team));
  const { data: models = NO_MODELS } = useQuery(orchestratorModelsQuery);
  const mode = orchestratorDefaultMode(team);
  const setModel = useCallback(
    (modelId: string) => {
      if (modelId !== team.modelId) {
        save({ modelId }).catch(() => undefined);
      }
    },
    [save, team.modelId]
  );
  const setMode = useCallback(
    (defaultPermissionMode: PermissionMode) => {
      if (defaultPermissionMode !== mode) {
        save({ defaultPermissionMode }).catch(() => undefined);
      }
    },
    [mode, save]
  );
  return (
    <SettingsCard
      icon={<Icon icon={Settings02Icon} />}
      status={<SaveState status={status} />}
      summary={`${modelLabel(models, team.modelId)} · ${permissionModeInfo[mode].label}`}
      title="How it runs"
    >
      <div className="flex flex-col gap-4">
        <ModelPicker
          label={`${team.name} model`}
          onChange={setModel}
          readOnly={!canManage}
          value={team.modelId}
        />
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">What its tasks may do</p>
          <DefaultModePicker
            onChange={setMode}
            readOnly={!canManage}
            value={mode}
          />
        </div>
      </div>
    </SettingsCard>
  );
};

const TopicsSection = ({
  canManage,
  team,
}: {
  canManage: boolean;
  team: OrchestratorView;
}) => {
  const { save, status } = useTrackedSave(useSaveTeam(team));
  const change = useCallback(
    (scope: string[]) => {
      save({ scope }).catch(() => undefined);
    },
    [save]
  );
  return (
    <ProfileSection actions={<SaveState status={status} />} title="Topics">
      <ScopeTags
        label="Topics"
        onChange={change}
        readOnly={!canManage}
        value={team.scope}
      />
    </ProfileSection>
  );
};

/** Everything about the team you read and edit, top to bottom. */
export const TeamSections = ({
  byRole,
  canManage,
  roles,
  team,
  work,
}: {
  byRole: ReadonlyMap<string, WorkingAgent[]>;
  canManage: boolean;
  roles: readonly AgentRoleView[];
  team: OrchestratorView;
  /** Who is working now, above "How it runs" (the peek). */
  work?: ReactNode;
}) => {
  const save = useSaveTeam(team);
  const saveCharter = useCallback(
    (charter: string) => save({ charter }),
    [save]
  );
  const { orchestrators } = useOrchestrators();
  const members = useMemo(
    () => teamOf(team, orchestrators, roles),
    [orchestrators, roles, team]
  );
  return (
    <div className="flex flex-col">
      <BrainSlot owner={{ kind: "team", orchestratorId: team._id }}>
        <InstructionsSection
          emptyText={
            canManage
              ? "Nothing written yet. Click to say what this team takes care of."
              : "Nothing written yet."
          }
          hint={
            team.isLead
              ? "Every team reads this when Handoff hands them work."
              : "Handoff reads this when it decides to send work here."
          }
          label="What this team owns"
          onSave={saveCharter}
          placeholder="What kind of work it takes on, what it reports back, and what it must never do."
          readOnly={!canManage}
          value={team.charter}
        />
      </BrainSlot>
      <TopicsSection canManage={canManage} team={team} />
      <TeamAgents
        byRole={byRole}
        canManage={canManage}
        roles={members}
        team={team}
      />
      <SkillChips
        canManage={canManage}
        target={{ kind: "orchestrator", id: team._id }}
      />
      {work}
      <div className="mt-6">
        <TeamHowItRuns canManage={canManage} team={team} />
      </div>
    </div>
  );
};
