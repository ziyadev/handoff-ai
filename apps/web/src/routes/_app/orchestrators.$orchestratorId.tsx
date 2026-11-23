import {
  AlertCircleIcon,
  ArchiveIcon,
  Clock02Icon,
  MoreHorizontalIcon,
  PauseCircleIcon,
  PauseIcon,
  PlayIcon,
  Pulse01Icon,
  Settings01Icon,
  ViewIcon,
  WorkflowCircle03Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { FormField } from "#/components/agent-roles/edit-sheet.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { BudgetSettings } from "#/components/orchestrator/budget-settings.tsx";
import { ConfigSection } from "#/components/orchestrator/config-section.tsx";
import { DecisionLog } from "#/components/orchestrator/decision-log.tsx";
import { DefaultModePicker } from "#/components/orchestrator/default-mode-picker.tsx";
import type { OnCallOption } from "#/components/orchestrator/escalation-settings.tsx";
import { EscalationSettings } from "#/components/orchestrator/escalation-settings.tsx";
import { McpGrantsSettings } from "#/components/orchestrator/mcp-grants-settings.tsx";
import { ModelPicker } from "#/components/orchestrator/model-picker.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  LeadBadge,
  ListSkeleton,
  OrchestratorStatusBadge,
} from "#/components/orchestrator/orchestrator-parts.tsx";
import { ScopeTags } from "#/components/orchestrator/scope-tags.tsx";
import { SpecialistsSettings } from "#/components/orchestrator/specialists-settings.tsx";
import { TeamSettings } from "#/components/orchestrator/team-settings.tsx";
import type { UnsavedBar } from "#/components/orchestrator/triage-rules.tsx";
import { TriageRules } from "#/components/orchestrator/triage-rules.tsx";
import type { OrchestratorDraft } from "#/components/orchestrator/use-orchestrator-draft.ts";
import { useOrchestratorDraft } from "#/components/orchestrator/use-orchestrator-draft.ts";
import { OrchestratorActivity } from "#/components/teammates/orchestrator-activity.tsx";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import {
  HandOffButton,
  TeammateHeader,
  WorkingBadge,
} from "#/components/teammates/teammate-header.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "#/components/ui/tabs.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { recentDecisionsQuery } from "#/lib/orchestrator-decisions.ts";
import { seo } from "#/lib/seo.ts";
import { useNow } from "#/lib/signals.ts";
import {
  agentRolesQuery,
  isConflict,
  orchestratorBySlugQuery,
  orchestratorsQuery,
  toastTeamError,
  useAgentRoles,
  useArchiveOrchestrator,
  useCanManageTeam,
  useOrchestratorBySlug,
  useOrchestrators,
  useUpdateOrchestrator,
} from "#/lib/team.ts";
import type {
  OrchestratorDetail,
  OrchestratorId,
  OrchestratorView,
} from "#/lib/team-types.ts";
import { orchestratorModelsQuery } from "#/lib/threads.ts";
import { activeWorkspaceQuery, membersQuery } from "#/lib/workspace.ts";

// The param is the orchestrator's slug ("handoff" is the lead). Edits stay in
// a local draft (use-orchestrator-draft.ts) until saved to Convex.
export const Route = createFileRoute("/_app/orchestrators/$orchestratorId")({
  // `?tab=settings` opens the configuration; the default tab is Activity.
  validateSearch: z.object({
    tab: z.enum(["activity", "settings"]).optional().catch(undefined),
  }),
  loader: async ({ context, params }) => {
    const [orchestrator] = await Promise.all([
      context.queryClient.ensureQueryData(
        orchestratorBySlugQuery(params.orchestratorId)
      ),
      context.queryClient.ensureQueryData(orchestratorsQuery),
      context.queryClient.ensureQueryData(agentRolesQuery),
      context.queryClient.ensureQueryData(activeWorkspaceQuery),
    ]);
    return { name: orchestrator?.name ?? null };
  },
  head: ({ loaderData }) => ({
    meta: seo({ title: loaderData?.name ?? "Orchestrator" }),
  }),
  component: OrchestratorDetailPage,
});

type SetField = <K extends keyof OrchestratorDraft>(
  key: K
) => (value: OrchestratorDraft[K]) => void;

/** DESIGN.md 4.1 `.page`, with a header that carries the avatar. */
const DetailPage = ({
  header,
  children,
}: {
  children: ReactNode;
  header: ReactNode;
}) => (
  <div className="animate-rise-in max-nav:px-4 max-nav:pt-5 max-nav:pb-24 mx-auto max-w-[1160px] px-6 pt-7 pb-18">
    {header}
    {children}
  </div>
);

const DECISION_SKELETON_ROWS = 4;

const DecisionsSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col px-3.5 pb-3">
    {Array.from({ length: DECISION_SKELETON_ROWS }, (_, index) => (
      <div
        className="flex gap-2.5 py-2.5"
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        key={index}
      >
        <Skeleton className="size-[22px] shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-1.5 pt-1">
          <Skeleton className="rounded-pill h-3 w-3/5" />
          <Skeleton className="rounded-pill h-2.5 w-4/5" />
          <Skeleton className="rounded-pill h-2.5 w-1/4" />
        </div>
      </div>
    ))}
  </div>
);

const DecisionsBody = ({
  orchestratorId,
}: {
  orchestratorId: OrchestratorId;
}) => {
  const { data, isError } = useQuery(recentDecisionsQuery(orchestratorId));
  const now = useNow();
  if (isError) {
    return (
      <div className="flex flex-col items-center gap-1.5 px-4 py-7 text-center">
        <Icon
          aria-hidden="true"
          className="text-red size-[22px]"
          icon={AlertCircleIcon}
        />
        <h3 className="text-md font-semibold">Couldn't load decisions</h3>
        <p className="text-fg-2 max-w-[340px] text-sm">
          Something went wrong reading this orchestrator's activity. Reload the
          page to try again.
        </p>
      </div>
    );
  }
  if (data === undefined) {
    return <DecisionsSkeleton />;
  }
  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1.5 px-4 py-7 text-center">
        <Icon
          aria-hidden="true"
          className="text-fg-4 size-[22px]"
          icon={Clock02Icon}
        />
        <h3 className="text-md font-semibold">No decisions yet</h3>
        <p className="text-fg-2 max-w-[340px] text-sm">
          Routing, delegations, hand-offs and approvals show up here once this
          orchestrator starts working.
        </p>
      </div>
    );
  }
  return (
    <div className="px-3.5 pb-1.5">
      <DecisionLog decisions={data} now={now} />
    </div>
  );
};

const ActivityAside = ({
  orchestratorId,
}: {
  orchestratorId: OrchestratorId;
}) => (
  <section
    aria-labelledby="recent-decisions"
    className="bg-card rounded-xl border"
  >
    <div className="flex items-center gap-2 px-3.5 pt-3 pb-1">
      <h2 className="text-base font-semibold" id="recent-decisions">
        Recent decisions
      </h2>
    </div>
    <DecisionsBody orchestratorId={orchestratorId} />
  </section>
);

const ArchiveDialog = ({
  name,
  open,
  onOpenChange,
  onConfirm,
}: {
  name: string;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => (
  <AlertDialog onOpenChange={onOpenChange} open={open}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Archive {name}?</AlertDialogTitle>
        <AlertDialogDescription>
          Handoff stops handing work to it. Its routing rules and any rules
          handing off to it are removed, and its roles move to Handoff's team.
          Threads it worked on keep their history.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction onClick={onConfirm}>
          Archive {name}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

const SpecialistMenu = ({
  orchestrator,
  onTogglePause,
  onArchive,
}: {
  onArchive: () => void;
  onTogglePause: () => void;
  orchestrator: OrchestratorDetail;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button
        aria-label={`More actions for ${orchestrator.name}`}
        size="icon"
        variant="ghost"
      >
        <Icon icon={MoreHorizontalIcon} />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={onTogglePause}>
          {orchestrator.status === "paused" ? (
            <Icon icon={PlayIcon} />
          ) : (
            <Icon icon={PauseIcon} />
          )}
          {orchestrator.status === "paused" ? "Resume" : "Pause"}
        </DropdownMenuItem>
      </DropdownMenuGroup>
      {orchestrator.isLead ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={onArchive} variant="destructive">
              <Icon icon={ArchiveIcon} />
              Archive orchestrator
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </>
      )}
    </DropdownMenuContent>
  </DropdownMenu>
);

const CharterFields = ({
  draft,
  set,
  readOnly,
  isLead = false,
}: {
  draft: OrchestratorDraft;
  isLead?: boolean;
  readOnly: boolean;
  set: SetField;
}) => {
  const id = useId();
  const setName = set("name");
  const setCharter = set("charter");
  const onName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
    [setName]
  );
  const onCharter = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setCharter(event.target.value),
    [setCharter]
  );
  return (
    <div className="flex flex-col gap-4">
      <FormField htmlFor={`${id}-name`} label="Name">
        <Input
          className="max-w-[320px]"
          id={`${id}-name`}
          maxLength={64}
          onChange={onName}
          readOnly={readOnly}
          value={draft.name}
        />
      </FormField>
      <FormField
        hint={
          isLead
            ? "Specialists read this when Handoff hands them work."
            : "Handoff reads this when it decides whether to hand work here."
        }
        htmlFor={`${id}-charter`}
        label="What it owns"
      >
        <Textarea
          className="min-h-[96px] text-base leading-[1.55]"
          id={`${id}-charter`}
          onChange={onCharter}
          placeholder="What kind of work this orchestrator takes on, what it reports back and what it must never do."
          readOnly={readOnly}
          value={draft.charter}
        />
      </FormField>
      <FormField
        hint="Short tags shown on its card and in hand-offs. Enter adds one."
        htmlFor={`${id}-scope`}
        label="Scope"
      >
        <ScopeTags
          id={`${id}-scope`}
          onChange={set("scope")}
          readOnly={readOnly}
          value={draft.scope}
        />
      </FormField>
    </div>
  );
};

const DelegationToggle = ({
  name,
  value,
  onChange,
  readOnly,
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
          Takes hand-offs from Handoff
        </label>
        <p className="text-fg-2 text-xs">
          When off, Handoff keeps this kind of work on its own team and {name}{" "}
          only runs when someone asks.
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

const useMembers = () => useQuery(membersQuery).data;

const onCallOptionsOf = (data: ReturnType<typeof useMembers>): OnCallOption[] =>
  (data?.members ?? []).map((member) => ({
    userId: member.userId,
    name: member.isViewer ? `${member.name} (you)` : member.name,
    image: member.image,
  }));

interface SectionProps {
  draft: OrchestratorDraft;
  /** Page-level draft state, mirrored next to the rules. */
  draftBar: UnsavedBar;
  orchestrator: OrchestratorDetail;
  readOnly: boolean;
  set: SetField;
  toggleRule: (key: string, enabled: boolean) => void;
}

const useTeamContext = (orchestrator: OrchestratorDetail) => {
  const { orchestrators } = useOrchestrators();
  const { roles, isPending: rolesPending } = useAgentRoles();
  const members = useMembers();
  return useMemo(
    () => ({
      specialists: orchestrators.filter((item) => !item.isLead),
      targets: orchestrators.filter(
        (item) => !item.isLead && item._id !== orchestrator._id
      ),
      team: roles.filter((role) => role.orchestratorId === orchestrator._id),
      rolesPending,
      members: onCallOptionsOf(members),
    }),
    [members, orchestrator._id, orchestrators, roles, rolesPending]
  );
};

const useToggleHandoffs = () => {
  const update = useUpdateOrchestrator();
  return useCallback(
    async (specialist: OrchestratorView, enabled: boolean) => {
      try {
        await update({
          id: specialist._id,
          expectedRevision: specialist.revision,
          patch: { acceptsHandoffs: enabled },
        });
      } catch (error) {
        toastTeamError(
          error,
          isConflict(error)
            ? `${specialist.name} changed in the meantime. Try again.`
            : "Couldn't update the specialist. Try again."
        );
      }
    },
    [update]
  );
};

const LeadSections = ({
  draft,
  draftBar,
  orchestrator,
  readOnly,
  set,
  toggleRule,
}: SectionProps) => {
  const { specialists, targets, team, members } = useTeamContext(orchestrator);
  const toggleHandoffs = useToggleHandoffs();
  return (
    <>
      <ConfigSection
        description="What Handoff owns and how it works with people."
        id="charter"
        title="Charter"
      >
        <CharterFields draft={draft} isLead readOnly={readOnly} set={set} />
      </ConfigSection>

      <ConfigSection
        description="Every thread follows this mode, specialists included, unless someone overrides it for that thread from the composer."
        id="autonomy"
        title="Default permission mode"
      >
        <DefaultModePicker
          onChange={set("defaultPermissionMode")}
          readOnly={readOnly}
          value={draft.defaultPermissionMode}
        />
      </ConfigSection>

      <ConfigSection
        description="Checked top to bottom for every incoming signal. The first match wins; signals with no match are logged and skipped."
        id="triage"
        title="Triage rules"
      >
        <TriageRules
          onChange={set("rules")}
          onToggle={toggleRule}
          readOnly={readOnly}
          roles={team}
          rules={draft.rules}
          targets={targets}
          unsaved={draftBar}
        />
      </ConfigSection>

      <ConfigSection
        description="Specialists Handoff can hand a sub-task to. It stays on the thread, reviews their report and owns the merge."
        id="specialists"
        title="Specialists"
      >
        <SpecialistsSettings
          onRecallPolicy={set("recallPolicy")}
          onToggleHandoffs={toggleHandoffs}
          readOnly={readOnly}
          recallPolicy={draft.recallPolicy ?? "manual"}
          specialists={specialists}
        />
      </ConfigSection>

      <ConfigSection
        description="Worker roles Handoff delegates to. Each role sets its own harness, model, tools and guardrails."
        id="team"
        title="Team"
      >
        <TeamSettings
          canManage={!readOnly}
          orchestratorSlug={orchestrator.slug}
          roles={team}
        />
      </ConfigSection>

      <ConfigSection
        description="MCP tools Handoff can call itself to look things up or act, per workspace connection."
        id="tools"
        title="Tools & MCPs"
      >
        <McpGrantsSettings
          grants={draft.mcpGrants}
          isLead
          onChange={set("mcpGrants")}
          readOnly={readOnly}
        />
      </ConfigSection>

      <ConfigSection
        description="Hard limits on what agents can spend. Sessions stop and report back when they hit a cap."
        id="budgets"
        title="Budgets"
      >
        <BudgetSettings
          monthlyCap={draft.monthlyCapUsd}
          onMonthlyCap={set("monthlyCapUsd")}
          onPerThreadCap={set("perThreadCapUsd")}
          onWarnAt={set("warnAtPercent")}
          perThreadCap={draft.perThreadCapUsd}
          readOnly={readOnly}
          warnAtPercent={draft.warnAtPercent}
        />
      </ConfigSection>

      <ConfigSection
        description="When Handoff stops and asks a person instead of deciding on its own."
        id="escalation"
        title="Escalation"
      >
        <EscalationSettings
          members={members}
          onCall={draft.onCallUserId}
          onOnCall={set("onCallUserId")}
          onTriggers={set("escalations")}
          readOnly={readOnly}
          triggers={draft.escalations}
        />
      </ConfigSection>

      <ConfigSection id="model" title="Model">
        <ModelPicker
          onChange={set("modelId")}
          readOnly={readOnly}
          value={draft.modelId}
        />
      </ConfigSection>
    </>
  );
};

const SpecialistSections = ({
  draft,
  draftBar,
  orchestrator,
  readOnly,
  set,
  toggleRule,
}: SectionProps) => {
  const { targets, team, members } = useTeamContext(orchestrator);
  const name = draft.name || "this orchestrator";
  return (
    <>
      <ConfigSection
        description="What this orchestrator owns. Specialists never own a thread; they work the part Handoff hands them and report back."
        id="charter"
        title="Charter"
      >
        <CharterFields draft={draft} readOnly={readOnly} set={set} />
      </ConfigSection>

      <ConfigSection
        description={`Handoff hands work to ${name} when one of these matches. The first match wins.`}
        id="routing"
        title="Routing"
      >
        <div className="flex flex-col gap-4">
          <DelegationToggle
            name={name}
            onChange={set("acceptsHandoffs")}
            readOnly={readOnly}
            value={draft.acceptsHandoffs}
          />
          <TriageRules
            mode="routing"
            onChange={set("rules")}
            onToggle={toggleRule}
            readOnly={readOnly}
            roles={team}
            rules={draft.rules}
            targets={targets}
            unsaved={draftBar}
          />
        </div>
      </ConfigSection>

      <ConfigSection
        description="Worker roles this orchestrator delegates to. Each role sets its own harness, model, tools and guardrails."
        id="team"
        title="Team"
      >
        <TeamSettings
          canManage={!readOnly}
          orchestratorSlug={orchestrator.slug}
          roles={team}
        />
      </ConfigSection>

      <ConfigSection
        description="MCP tools this orchestrator can call itself during a hand-off, per workspace connection."
        id="tools"
        title="Tools & MCPs"
      >
        <McpGrantsSettings
          grants={draft.mcpGrants}
          isLead={false}
          onChange={set("mcpGrants")}
          readOnly={readOnly}
        />
      </ConfigSection>

      <ConfigSection
        description="When it stops and asks instead of deciding on its own."
        id="escalation"
        title="Escalation"
      >
        <EscalationSettings
          escalateTo={draft.escalateTo}
          members={members}
          onCall={draft.onCallUserId}
          onEscalateTo={set("escalateTo")}
          onOnCall={set("onCallUserId")}
          onTriggers={set("escalations")}
          readOnly={readOnly}
          triggers={draft.escalations}
        />
      </ConfigSection>

      <ConfigSection
        description="Hand-offs stop and report back to Handoff when they hit a cap."
        id="budget"
        title="Budget"
      >
        <BudgetSettings
          monthlyCap={draft.monthlyCapUsd}
          onMonthlyCap={set("monthlyCapUsd")}
          onPerThreadCap={set("perThreadCapUsd")}
          onWarnAt={set("warnAtPercent")}
          perThreadCap={draft.perThreadCapUsd}
          readOnly={readOnly}
          unit="hand-off"
          warnAtPercent={draft.warnAtPercent}
        />
      </ConfigSection>

      <ConfigSection id="model" title="Model">
        <ModelPicker
          label={`${draft.name || "Orchestrator"} model`}
          onChange={set("modelId")}
          readOnly={readOnly}
          value={draft.modelId}
        />
      </ConfigSection>
    </>
  );
};

const subtitleFor = (orchestrator: OrchestratorDetail) =>
  orchestrator.isLead ? (
    "Always on every thread. Triages signals, plans the work, hands off to specialists and owns the final merge."
  ) : (
    <>
      Specialist orchestrator. Reports to{" "}
      <Link
        className="text-foreground font-medium underline-offset-3 hover:underline"
        params={{ orchestratorId: "handoff" }}
        to="/orchestrators/$orchestratorId"
      >
        Handoff
      </Link>
      , which reviews its work and owns the merge.
    </>
  );

const HeaderActions = ({
  orchestrator,
  canManage,
  dirty,
  saving,
  showSave,
  onDiscard,
  onSave,
  onTogglePause,
  onArchive,
}: {
  canManage: boolean;
  dirty: boolean;
  onArchive: () => void;
  onDiscard: () => void;
  onSave: () => void;
  onTogglePause: () => void;
  orchestrator: OrchestratorDetail;
  saving: boolean;
  /** Save / Discard: on the Settings tab, or while edits are unsaved. */
  showSave: boolean;
}) => (
  <>
    <HandOffButton label={`Hand work to ${orchestrator.name} from Home`} />
    {canManage && showSave && dirty ? (
      <Button disabled={saving} onClick={onDiscard} variant="ghost">
        Discard
      </Button>
    ) : null}
    {canManage && showSave ? (
      <Button disabled={!dirty || saving} onClick={onSave}>
        {saving ? "Saving…" : "Save changes"}
      </Button>
    ) : null}
    {canManage ? (
      <SpecialistMenu
        onArchive={onArchive}
        onTogglePause={onTogglePause}
        orchestrator={orchestrator}
      />
    ) : null}
  </>
);

type DetailTab = "activity" | "settings";

const isDetailTab = (value: string): value is DetailTab =>
  value === "activity" || value === "settings";

const TAB_TRIGGER =
  "text-fg-2 hover:text-foreground data-[state=active]:text-foreground h-9 flex-none rounded-none px-2.5 text-sm font-medium group-data-[orientation=horizontal]/tabs:after:-bottom-px group-data-[orientation=horizontal]/tabs:after:inset-x-2 after:rounded-full";

/** The orchestrator's model as the catalog names it. */
const useModelLabel = (modelId: string) => {
  const { data: models } = useQuery(orchestratorModelsQuery);
  return models?.find((model) => model.id === modelId)?.label ?? modelId;
};

function OrchestratorEditor({ saved }: { saved: OrchestratorDetail }) {
  const navigate = useNavigate();
  const { tab: tabParam } = Route.useSearch();
  const tab: DetailTab = tabParam ?? "activity";
  const { byOrchestrator } = useWorkingNow();
  const modelLabel = useModelLabel(saved.modelId);
  const onTab = useCallback(
    (value: string) => {
      if (!isDetailTab(value)) {
        return;
      }
      navigate({
        to: ".",
        search: (prev) => ({
          ...prev,
          tab: value === "activity" ? undefined : value,
        }),
        replace: true,
        resetScroll: false,
      });
    },
    [navigate]
  );
  const canManage = useCanManageTeam();
  const readOnly = !canManage;
  const archive = useArchiveOrchestrator();
  const { draft, dirty, saving, set, save, discard, toggleRule, toggleStatus } =
    useOrchestratorDraft(saved);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const onSave = useCallback(async () => {
    if (await save()) {
      toast.success(`${draft.name.trim()} saved`, {
        description: saved.isLead
          ? "New signals use these settings right away."
          : "The next hand-off uses these settings.",
      });
    }
  }, [draft.name, save, saved.isLead]);
  const askArchive = useCallback(() => setConfirmArchive(true), []);
  const confirmArchival = useCallback(async () => {
    const { _id: id, name } = saved;
    await navigate({ to: "/orchestrators" });
    try {
      await archive({ id });
      toast.success(`Archived ${name}`, {
        description: "Its roles moved to Handoff's team.",
      });
    } catch (error) {
      toastTeamError(error, `Couldn't archive ${name}. Try again.`);
    }
  }, [archive, navigate, saved]);

  const header = (
    <TeammateHeader
      actions={
        <HeaderActions
          canManage={canManage}
          dirty={dirty}
          onArchive={askArchive}
          onDiscard={discard}
          onSave={onSave}
          onTogglePause={toggleStatus}
          orchestrator={saved}
          saving={saving}
          showSave={tab === "settings" || dirty}
        />
      }
      avatar={
        <OrchestratorAvatar
          corner
          icon={saved.icon}
          isLead={saved.isLead}
          size={36}
        />
      }
      badges={
        <>
          {saved.isLead ? <LeadBadge /> : null}
          <OrchestratorStatusBadge status={saved.status} />
          <WorkingBadge agents={byOrchestrator.get(saved._id)} />
        </>
      }
      meta={[
        saved.isLead ? "Lead orchestrator" : "Specialist orchestrator",
        modelLabel,
        `${saved.roleCount} ${saved.roleCount === 1 ? "role" : "roles"} on its team`,
      ]}
      name={saved.name}
      subtitle={subtitleFor(saved)}
    />
  );
  const sectionProps: SectionProps = {
    draft,
    draftBar: { dirty, saving, onSave, onDiscard: discard },
    orchestrator: saved,
    readOnly,
    set,
    toggleRule,
  };

  return (
    <DetailPage header={header}>
      {saved.status === "paused" ? (
        <Alert className="mb-5" variant="warn">
          <Icon icon={PauseCircleIcon} />
          <AlertDescription className="text-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1">
              {saved.name} is paused.{" "}
              {saved.isLead
                ? "New signals are logged but nothing is triaged until you resume it."
                : "Handoff keeps this work on its own team until you resume it."}
            </span>
            {readOnly ? null : (
              <Button onClick={toggleStatus} size="sm" variant="secondary">
                <Icon icon={PlayIcon} />
                Resume
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      <Tabs className="gap-5" onValueChange={onTab} value={tab}>
        <TabsList
          aria-label={`${saved.name} views`}
          className="h-auto w-full scrollbar-none justify-start gap-0.5 overflow-x-auto rounded-none border-b p-0 group-data-[orientation=horizontal]/tabs:h-auto"
          variant="line"
        >
          <TabsTrigger className={TAB_TRIGGER} value="activity">
            <Icon icon={Pulse01Icon} />
            Activity
          </TabsTrigger>
          <TabsTrigger className={TAB_TRIGGER} value="settings">
            <Icon icon={Settings01Icon} />
            Settings
          </TabsTrigger>
        </TabsList>
        <TabsContent value="activity">
          <OrchestratorActivity
            aside={<ActivityAside orchestratorId={saved._id} />}
            orchestratorId={saved._id}
          />
        </TabsContent>
        <TabsContent className="max-w-[808px] min-w-0" value="settings">
          {readOnly ? (
            <Alert className="mb-5" variant="info">
              <Icon icon={ViewIcon} />
              <AlertDescription className="text-foreground">
                You can view this orchestrator. Changing it needs the “Manage
                agents and orchestrators” permission.
              </AlertDescription>
            </Alert>
          ) : null}
          {saved.isLead ? (
            <LeadSections {...sectionProps} />
          ) : (
            <SpecialistSections {...sectionProps} />
          )}
        </TabsContent>
      </Tabs>
      {saved.isLead ? null : (
        <ArchiveDialog
          name={saved.name}
          onConfirm={confirmArchival}
          onOpenChange={setConfirmArchive}
          open={confirmArchive}
        />
      )}
    </DetailPage>
  );
}

const DetailSkeleton = () => (
  <DetailPage
    header={
      <div aria-hidden="true" className="mb-5 flex items-start gap-3">
        <Skeleton className="size-9 rounded-xl" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="rounded-pill h-5 w-48" />
          <Skeleton className="rounded-pill h-3 w-80 max-w-full" />
        </div>
      </div>
    }
  >
    <div className="wide:grid-cols-[minmax(0,1fr)_320px] grid grid-cols-1 items-start gap-x-8 gap-y-10">
      <div className="flex flex-col gap-8">
        <ListSkeleton rows={3} />
        <ListSkeleton rows={4} />
      </div>
      <Skeleton className="h-[120px] rounded-xl" />
    </div>
  </DetailPage>
);

function OrchestratorDetailPage() {
  const { orchestratorId } = Route.useParams();
  const { orchestrator } = useOrchestratorBySlug(orchestratorId);
  // Seeds an empty workspace, so /orchestrators/handoff works on day one.
  const { isPending: teamPending } = useOrchestrators();

  if (orchestrator === undefined || (orchestrator === null && teamPending)) {
    return <DetailSkeleton />;
  }

  if (!orchestrator) {
    return (
      <EmptyState
        description="It may have been archived, or the link is from another workspace."
        icon={WorkflowCircle03Icon}
        title="Orchestrator not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/orchestrators">Back to orchestrators</Link>
        </Button>
      </EmptyState>
    );
  }

  return <OrchestratorEditor key={orchestrator._id} saved={orchestrator} />;
}
