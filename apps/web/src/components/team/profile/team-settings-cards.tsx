import {
  Alert02Icon,
  Brain02Icon,
  PauseIcon,
  PlayIcon,
  Plug01Icon,
  Route01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import type { OnCallOption } from "#/components/orchestrator/escalation-settings.tsx";
import { EscalationSettings } from "#/components/orchestrator/escalation-settings.tsx";
import { McpGrantsSettings } from "#/components/orchestrator/mcp-grants-settings.tsx";
import { MemorySettings } from "#/components/orchestrator/memory-settings.tsx";
import { SpecialistsSettings } from "#/components/orchestrator/specialists-settings.tsx";
import { TriageRules } from "#/components/orchestrator/triage-rules.tsx";
import { useOrchestratorDraft } from "#/components/orchestrator/use-orchestrator-draft.ts";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
import { SaveState } from "#/components/team/peek/inline-text.tsx";
import { SettingsCard } from "#/components/team/profile/profile-section.tsx";
import { TeamHowItRuns } from "#/components/team/profile/team-profile.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { SaveStatus } from "#/lib/autosave.ts";
import { AUTOSAVE_DELAY_MS, SAVED_VISIBLE_MS } from "#/lib/autosave.ts";
import {
  isConflict,
  toastTeamError,
  useAgentRoles,
  useArchiveOrchestrator,
  useOrchestrators,
  useUpdateOrchestrator,
} from "#/lib/team.ts";
import type { OrchestratorDetail, OrchestratorView } from "#/lib/team-types.ts";
import { membersQuery } from "#/lib/workspace.ts";

// A team's Settings tab: one short card per concern, each with a one-line
// summary while closed. Changes save themselves a moment after the last
// edit (the draft in use-orchestrator-draft.ts, saved by `useAutosaveDraft`).
// "How it runs" is the only place that names a model.

/** Saves the draft a beat after the last change; reports the save state. */
const useAutosaveDraft = (saved: OrchestratorDetail) => {
  const draft = useOrchestratorDraft(saved);
  const { dirty, saving, save } = draft;
  const [status, setStatus] = useState<SaveStatus>("idle");
  useEffect(() => {
    if (!dirty || saving) {
      return;
    }
    const timer = setTimeout(() => {
      setStatus("saving");
      save()
        .then((ok) => setStatus(ok ? "saved" : "error"))
        .catch(() => setStatus("error"));
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [dirty, save, saving]);
  useEffect(() => {
    if (status !== "saved") {
      return;
    }
    const timer = setTimeout(() => setStatus("idle"), SAVED_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [status]);
  const shown: SaveStatus = dirty && status !== "error" ? "saving" : status;
  return { ...draft, status: shown };
};

interface MemberRow {
  image: string | null;
  isViewer: boolean;
  name: string;
  userId: string;
}

const onCallOptions = (
  data: { members: readonly MemberRow[] } | null | undefined
): OnCallOption[] =>
  (data?.members ?? []).map((member) => ({
    userId: member.userId,
    name: member.isViewer ? `${member.name} (you)` : member.name,
    image: member.image,
  }));

const HandoffsSwitch = ({
  name,
  onChange,
  readOnly,
  value,
}: {
  name: string;
  onChange: (value: boolean) => void;
  readOnly: boolean;
  value: boolean;
}) => {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3.5 py-3">
      <div className="min-w-0 flex-1 basis-[220px]">
        <label className="text-sm font-medium" htmlFor={id}>
          Handoff can send work here
        </label>
        <p className="text-fg-2 text-xs">
          When off, Handoff keeps this kind of work on its own team and {name}{" "}
          only works when someone asks it directly.
        </p>
      </div>
      <Switch
        checked={value}
        disabled={readOnly}
        id={id}
        onCheckedChange={onChange}
      />
    </div>
  );
};

/** The lead's switch for another team's hand-offs, saved right away. */
const useToggleHandoffs = () => {
  const update = useUpdateOrchestrator();
  return useCallback(
    async (team: OrchestratorView, enabled: boolean) => {
      try {
        await update({
          id: team._id,
          expectedRevision: team.revision,
          patch: { acceptsHandoffs: enabled },
        });
      } catch (error) {
        toastTeamError(
          error,
          isConflict(error)
            ? `${team.name} changed in the meantime. Try again.`
            : "Couldn't update the team. Try again."
        );
      }
    },
    [update]
  );
};

const countLabel = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

const toolsSummary = (grants: number | undefined, isLead: boolean) => {
  if (grants !== undefined) {
    return countLabel(grants, "connection", "connections");
  }
  return isLead
    ? "Can look things up in every connection"
    : "No connected tools";
};

const PauseArchive = ({
  onTogglePause,
  team,
}: {
  onTogglePause: () => void;
  team: OrchestratorDetail;
}) => {
  const navigate = useNavigate();
  const archive = useArchiveOrchestrator();
  const paused = team.status === "paused";
  const onArchive = useCallback(async () => {
    const { _id: id, name } = team;
    try {
      await archive({ id });
    } catch (error) {
      toastTeamError(error, `Couldn't archive ${name}. Try again.`);
      return false;
    }
    toast.success(`Archived ${name}`, {
      description: "Its agents moved to Handoff's team.",
    });
    await navigate({ to: "/teams" });
    return true;
  }, [archive, navigate, team]);
  return (
    <div className="border-divider mt-4 flex flex-wrap items-center gap-3 border-t pt-5">
      <p className="text-fg-3 min-w-0 flex-1 basis-[240px] text-sm">
        {paused
          ? `${team.name} is paused. Nothing new starts until you resume it.`
          : `Pause ${team.name} to stop it taking new work for a while.`}
      </p>
      <Button onClick={onTogglePause} variant="secondary">
        <Icon icon={paused ? PlayIcon : PauseIcon} />
        {paused ? "Resume" : "Pause"}
      </Button>
      {team.isLead ? null : (
        <ConfirmAction
          confirmLabel={`Archive ${team.name}`}
          description="Handoff stops sending it work. Its hand-off rules are removed and its agents move to Handoff's team. Tasks it worked on keep their history."
          onConfirm={onArchive}
          title={`Archive ${team.name}?`}
          triggerLabel="Archive team"
        />
      )}
    </div>
  );
};

export const TeamSettingsCards = ({
  canManage,
  team,
}: {
  canManage: boolean;
  team: OrchestratorDetail;
}) => {
  const readOnly = !canManage;
  const { draft, set, status, toggleRule, toggleStatus } =
    useAutosaveDraft(team);
  const { orchestrators } = useOrchestrators();
  const { roles } = useAgentRoles();
  const { data: members } = useQuery(membersQuery);
  const toggleHandoffs = useToggleHandoffs();
  const teamRoles = useMemo(
    () => roles.filter((role) => role.orchestratorId === team._id),
    [roles, team._id]
  );
  const otherTeams = useMemo(
    () => orchestrators.filter((item) => !item.isLead && item._id !== team._id),
    [orchestrators, team._id]
  );
  const specialists = useMemo(
    () => orchestrators.filter((item) => !item.isLead),
    [orchestrators]
  );
  const memberOptions = useMemo(() => onCallOptions(members), [members]);
  const saveState = <SaveState status={status} />;
  const enabledRules = draft.rules.filter((rule) => rule.enabled).length;
  const askOn = draft.escalations.filter((item) => item.enabled).length;
  const grants = draft.mcpGrants?.length;

  const routingSummary = team.isLead
    ? `${countLabel(enabledRules, "rule", "rules")} · ${countLabel(specialists.length, "team", "teams")} to call in`
    : `${draft.acceptsHandoffs ? "Takes hand-offs" : "Only when asked"} · ${countLabel(enabledRules, "rule", "rules")}`;

  return (
    <div className="flex max-w-[760px] flex-col gap-3">
      <TeamHowItRuns canManage={canManage} team={team} />
      <SettingsCard
        icon={<Icon icon={Route01Icon} />}
        status={saveState}
        summary={routingSummary}
        title={
          team.isLead
            ? "How Handoff sorts new work"
            : "When Handoff sends work here"
        }
      >
        <div className="flex flex-col gap-4">
          {team.isLead ? null : (
            <HandoffsSwitch
              name={team.name}
              onChange={set("acceptsHandoffs")}
              readOnly={readOnly}
              value={draft.acceptsHandoffs}
            />
          )}
          <p className="text-fg-2 text-sm">
            {team.isLead
              ? "Checked top to bottom for each new request. The first match wins; anything else Handoff sorts out itself."
              : `Handoff sends work to ${team.name} when one of these matches. The first match wins.`}
          </p>
          <TriageRules
            mode={team.isLead ? "triage" : "routing"}
            onChange={set("rules")}
            onToggle={toggleRule}
            readOnly={readOnly}
            roles={teamRoles}
            rules={draft.rules}
            targets={otherTeams}
          />
          {team.isLead ? (
            <SpecialistsSettings
              onRecallPolicy={set("recallPolicy")}
              onToggleHandoffs={toggleHandoffs}
              readOnly={readOnly}
              recallPolicy={draft.recallPolicy ?? "manual"}
              specialists={specialists}
            />
          ) : null}
        </div>
      </SettingsCard>
      <SettingsCard
        icon={<Icon icon={Alert02Icon} />}
        status={saveState}
        summary={
          askOn > 0
            ? `Stops and asks in ${countLabel(askOn, "case", "cases")}`
            : "Decides on its own"
        }
        title="When to pull in a person"
      >
        <EscalationSettings
          escalateTo={team.isLead ? undefined : draft.escalateTo}
          members={memberOptions}
          onCall={draft.onCallUserId}
          onEscalateTo={team.isLead ? undefined : set("escalateTo")}
          onOnCall={set("onCallUserId")}
          onTriggers={set("escalations")}
          readOnly={readOnly}
          triggers={draft.escalations}
        />
      </SettingsCard>
      <SettingsCard
        icon={<Icon icon={Plug01Icon} />}
        status={saveState}
        summary={toolsSummary(grants, team.isLead)}
        title="Tools"
      >
        <McpGrantsSettings
          grants={draft.mcpGrants}
          isLead={team.isLead}
          onChange={set("mcpGrants")}
          readOnly={readOnly}
        />
      </SettingsCard>
      <SettingsCard
        icon={<Icon icon={Brain02Icon} />}
        status={saveState}
        summary={
          draft.learnFromThreads
            ? "Learns from finished tasks"
            : "Doesn't learn on its own"
        }
        title="What it learns"
      >
        <MemorySettings
          onChange={set("learnFromThreads")}
          readOnly={readOnly}
          slug={team.slug}
          value={draft.learnFromThreads}
        />
      </SettingsCard>
      {canManage ? (
        <PauseArchive onTogglePause={toggleStatus} team={team} />
      ) : null}
    </div>
  );
};
