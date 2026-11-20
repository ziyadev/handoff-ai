import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  EllipsisIcon,
  PauseCircleIcon,
  PauseIcon,
  PlayIcon,
  Trash2Icon,
  WorkflowIcon,
} from "lucide-react";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { FormField } from "#/components/agent-roles/edit-sheet.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { AutonomyPicker } from "#/components/orchestrator/autonomy-picker.tsx";
import { BudgetSettings } from "#/components/orchestrator/budget-settings.tsx";
import { ConfigSection } from "#/components/orchestrator/config-section.tsx";
import { DecisionLog } from "#/components/orchestrator/decision-log.tsx";
import { EscalationSettings } from "#/components/orchestrator/escalation-settings.tsx";
import { ModelPicker } from "#/components/orchestrator/model-picker.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  LeadBadge,
  OrchestratorStatusBadge,
} from "#/components/orchestrator/orchestrator-parts.tsx";
import { ScopeTags } from "#/components/orchestrator/scope-tags.tsx";
import { SpecialistsSettings } from "#/components/orchestrator/specialists-settings.tsx";
import { TeamSettings } from "#/components/orchestrator/team-settings.tsx";
import { TriageRules } from "#/components/orchestrator/triage-rules.tsx";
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
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { recentDecisions } from "#/lib/mock-orchestrator.ts";
import {
  removeOrchestrator,
  saveOrchestrator,
  useAgentRoles,
  useOrchestratorBySlug,
  useOrchestrators,
} from "#/lib/mock-orchestrator-store.ts";
import type { Orchestrator } from "#/lib/mock-orchestrators.ts";
import { orchestratorBySlug } from "#/lib/mock-orchestrators.ts";
import { seo } from "#/lib/seo.ts";

// MOCK: the param is the orchestrator's slug ("handoff", "security"). Edits
// stay in a local draft until saved into the shared orchestrator store.
export const Route = createFileRoute("/_app/orchestrators/$orchestratorId")({
  head: ({ params }) => ({
    meta: seo({
      title: orchestratorBySlug(params.orchestratorId)?.name ?? "Orchestrator",
    }),
  }),
  component: OrchestratorDetailPage,
});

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

const DecisionsAside = ({ orchestrator }: { orchestrator: Orchestrator }) => {
  const decisions = recentDecisions.filter(
    (decision) => decision.orchestratorId === orchestrator.id
  );
  return (
    <aside
      aria-labelledby="decisions"
      className="wide:sticky wide:top-4 bg-card rounded-xl border"
    >
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-1">
        <h2 className="text-base font-semibold" id="decisions">
          Recent decisions
        </h2>
        <span className="text-fg-3 ml-auto text-xs">Last 24 hours</span>
      </div>
      <div className="px-3.5 pb-2">
        {decisions.length > 0 ? (
          <DecisionLog decisions={decisions} />
        ) : (
          <p className="text-fg-3 py-3 text-sm">
            Nothing yet. Decisions show up here once Handoff hands{" "}
            {orchestrator.name} its first piece of work.
          </p>
        )}
      </div>
    </aside>
  );
};

const DeleteDialog = ({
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
        <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
        <AlertDialogDescription>
          Handoff stops handing work to it, and its hand-off rules are removed.
          Its roles move to Handoff's team. Threads it worked on keep their
          history.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction onClick={onConfirm}>Delete {name}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

const SpecialistMenu = ({
  orchestrator,
  onTogglePause,
  onDelete,
}: {
  onDelete: () => void;
  onTogglePause: () => void;
  orchestrator: Orchestrator;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button
        aria-label={`More actions for ${orchestrator.name}`}
        size="icon"
        variant="ghost"
      >
        <EllipsisIcon />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem onSelect={onTogglePause}>
        {orchestrator.status === "paused" ? <PlayIcon /> : <PauseIcon />}
        {orchestrator.status === "paused" ? "Resume" : "Pause"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onDelete} variant="destructive">
        <Trash2Icon />
        Delete orchestrator
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
);

const CharterFields = ({
  draft,
  set,
}: {
  draft: Orchestrator;
  set: <K extends keyof Orchestrator>(
    key: K
  ) => (value: Orchestrator[K]) => void;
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
          onChange={onName}
          value={draft.name}
        />
      </FormField>
      <FormField
        hint="Handoff reads this when it decides whether to hand work here."
        htmlFor={`${id}-charter`}
        label="What it owns"
      >
        <Textarea
          className="min-h-[96px] text-base leading-[1.55]"
          id={`${id}-charter`}
          onChange={onCharter}
          placeholder="What kind of work this orchestrator takes on, what it reports back and what it must never do."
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
          value={draft.scope}
        />
      </FormField>
    </div>
  );
};

const LeadSections = ({
  draft,
  set,
}: {
  draft: Orchestrator;
  set: <K extends keyof Orchestrator>(
    key: K
  ) => (value: Orchestrator[K]) => void;
}) => {
  const orchestrators = useOrchestrators();
  const roles = useAgentRoles();
  const specialists = orchestrators.filter((item) => !item.isLead);
  const team = roles.filter((role) => role.orchestratorId === draft.id);
  return (
    <>
      <ConfigSection
        description="How far Handoff goes before a person steps in. Approval gates on roles apply at every level."
        id="autonomy"
        title="Autonomy"
      >
        <AutonomyPicker onChange={set("autonomy")} value={draft.autonomy} />
      </ConfigSection>

      <ConfigSection
        description="Checked top to bottom for every incoming signal. The first match wins; signals with no match are logged and skipped."
        id="triage"
        title="Triage rules"
      >
        <TriageRules
          onChange={set("rules")}
          roles={team}
          rules={draft.rules}
          specialists={specialists}
        />
      </ConfigSection>

      <ConfigSection
        description="Specialists Handoff can hand a sub-task to. It stays on the thread, reviews their report and owns the merge."
        id="specialists"
        title="Specialists"
      >
        <SpecialistsSettings
          delegatesTo={draft.delegatesTo ?? []}
          onDelegatesTo={set("delegatesTo")}
          onRecallPolicy={set("recallPolicy")}
          recallPolicy={draft.recallPolicy ?? "over-budget"}
          specialists={specialists}
        />
      </ConfigSection>

      <ConfigSection
        description="Hard limits on what agents can spend. Sessions stop and report back when they hit a cap."
        id="budgets"
        title="Budgets"
      >
        <BudgetSettings
          monthlyCap={draft.monthlyCap}
          monthSpend={draft.monthSpend}
          onMonthlyCap={set("monthlyCap")}
          onPerThreadCap={set("perThreadCap")}
          onWarnAt={set("warnAtPercent")}
          perThreadCap={draft.perThreadCap}
          warnAtPercent={draft.warnAtPercent}
        />
      </ConfigSection>

      <ConfigSection
        description="When Handoff stops and asks a person instead of deciding on its own."
        id="escalation"
        title="Escalation"
      >
        <EscalationSettings
          onCall={draft.onCallId}
          onOnCall={set("onCallId")}
          onTriggers={set("escalations")}
          triggers={draft.escalations}
        />
      </ConfigSection>

      <ConfigSection id="model" title="Model">
        <ModelPicker onChange={set("modelId")} value={draft.modelId} />
      </ConfigSection>
    </>
  );
};

const SpecialistSections = ({
  draft,
  set,
}: {
  draft: Orchestrator;
  set: <K extends keyof Orchestrator>(
    key: K
  ) => (value: Orchestrator[K]) => void;
}) => {
  const roles = useAgentRoles();
  const team = roles.filter((role) => role.orchestratorId === draft.id);
  return (
    <>
      <ConfigSection
        description="What this orchestrator owns. Specialists never own a thread; they work the part Handoff hands them and report back."
        id="charter"
        title="Charter"
      >
        <CharterFields draft={draft} set={set} />
      </ConfigSection>

      <ConfigSection
        description={`Handoff hands work to ${draft.name || "this orchestrator"} when one of these matches. The first match wins.`}
        id="routing"
        title="Routing"
      >
        <TriageRules
          mode="routing"
          onChange={set("rules")}
          roles={team}
          rules={draft.rules}
        />
      </ConfigSection>

      <ConfigSection
        description="Worker roles this orchestrator delegates to. Each role sets its own harness, model, tools and guardrails."
        id="team"
        title="Team"
      >
        <TeamSettings orchestratorId={draft.id} roles={team} />
      </ConfigSection>

      <ConfigSection
        description="How far it goes on a hand-off before someone steps in. Approval gates on roles apply at every level."
        id="autonomy"
        title="Autonomy"
      >
        <AutonomyPicker onChange={set("autonomy")} value={draft.autonomy} />
      </ConfigSection>

      <ConfigSection
        description="When it stops and asks instead of deciding on its own."
        id="escalation"
        title="Escalation"
      >
        <EscalationSettings
          escalateTo={draft.escalateTo}
          onCall={draft.onCallId}
          onEscalateTo={set("escalateTo")}
          onOnCall={set("onCallId")}
          onTriggers={set("escalations")}
          triggers={draft.escalations}
        />
      </ConfigSection>

      <ConfigSection
        description="Hand-offs stop and report back to Handoff when they hit a cap."
        id="budget"
        title="Budget"
      >
        <BudgetSettings
          monthlyCap={draft.monthlyCap}
          monthSpend={draft.monthSpend}
          onMonthlyCap={set("monthlyCap")}
          onPerThreadCap={set("perThreadCap")}
          onWarnAt={set("warnAtPercent")}
          perThreadCap={draft.perThreadCap}
          unit="hand-off"
          warnAtPercent={draft.warnAtPercent}
        />
      </ConfigSection>

      <ConfigSection id="model" title="Model">
        <ModelPicker
          label={`${draft.name || "Orchestrator"} model`}
          onChange={set("modelId")}
          value={draft.modelId}
        />
      </ConfigSection>
    </>
  );
};

const subtitleFor = (orchestrator: Orchestrator) =>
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

function OrchestratorEditor({ saved }: { saved: Orchestrator }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Orchestrator>(saved);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(saved),
    [draft, saved]
  );
  const set = useCallback(
    <K extends keyof Orchestrator>(key: K) =>
      (value: Orchestrator[K]) =>
        setDraft((current) => ({ ...current, [key]: value })),
    []
  );
  const save = useCallback(() => {
    const name = draft.name.trim();
    if (!name) {
      toast.error("Give the orchestrator a name");
      return;
    }
    const next = { ...draft, name };
    saveOrchestrator(next);
    setDraft(next);
    toast.success(`${name} saved`, {
      description: saved.isLead
        ? "New signals use these settings right away."
        : "The next hand-off uses these settings.",
    });
  }, [draft, saved.isLead]);
  const discard = useCallback(() => setDraft(saved), [saved]);
  const togglePause = useCallback(() => {
    const status = saved.status === "paused" ? "online" : "paused";
    saveOrchestrator({ ...saved, status });
    setDraft((current) => ({ ...current, status }));
    toast.success(
      status === "paused" ? `Paused ${saved.name}` : `Resumed ${saved.name}`,
      {
        description:
          status === "paused"
            ? "Handoff keeps this work on its own team until you resume."
            : "Handoff can hand work to it again.",
      }
    );
  }, [saved]);
  const askDelete = useCallback(() => setConfirmDelete(true), []);
  const confirmDeletion = useCallback(() => {
    navigate({ to: "/orchestrators" });
    removeOrchestrator(saved.id);
    toast.success(`Deleted ${saved.name}`, {
      description: "Its roles moved to Handoff's team.",
    });
  }, [navigate, saved.id, saved.name]);

  const header = (
    <div className="mb-5 flex flex-wrap items-start gap-3">
      <OrchestratorAvatar
        className="mt-0.5"
        corner
        orchestratorId={saved.id}
        size={36}
      />
      <div className="min-w-0 flex-1 basis-[280px]">
        <h1 className="flex flex-wrap items-center gap-2 text-2xl leading-[1.2] font-semibold tracking-[-0.022em] text-balance max-sm:text-xl">
          {saved.name}
          {saved.isLead ? <LeadBadge /> : null}
          <OrchestratorStatusBadge status={saved.status} />
        </h1>
        <p className="text-fg-2 mt-1 text-base">{subtitleFor(saved)}</p>
      </div>
      <div className="ml-auto flex gap-1.5 max-sm:w-full">
        {dirty ? (
          <Button onClick={discard} variant="ghost">
            Discard
          </Button>
        ) : null}
        <Button disabled={!dirty} onClick={save}>
          Save changes
        </Button>
        {saved.isLead ? null : (
          <SpecialistMenu
            onDelete={askDelete}
            onTogglePause={togglePause}
            orchestrator={saved}
          />
        )}
      </div>
    </div>
  );

  return (
    <DetailPage header={header}>
      {saved.status === "paused" ? (
        <Alert className="mb-5" variant="warn">
          <PauseCircleIcon />
          <AlertDescription className="text-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1">
              {saved.name} is paused. Handoff keeps this work on its own team
              until you resume it.
            </span>
            <Button onClick={togglePause} size="sm" variant="secondary">
              <PlayIcon />
              Resume
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="wide:grid-cols-[minmax(0,1fr)_320px] grid grid-cols-1 items-start gap-x-8 gap-y-10">
        <div className="min-w-0">
          {saved.isLead ? (
            <LeadSections draft={draft} set={set} />
          ) : (
            <SpecialistSections draft={draft} set={set} />
          )}
        </div>
        <DecisionsAside orchestrator={saved} />
      </div>
      {saved.isLead ? null : (
        <DeleteDialog
          name={saved.name}
          onConfirm={confirmDeletion}
          onOpenChange={setConfirmDelete}
          open={confirmDelete}
        />
      )}
    </DetailPage>
  );
}

function OrchestratorDetailPage() {
  const { orchestratorId } = Route.useParams();
  const orchestrator = useOrchestratorBySlug(orchestratorId);

  if (!orchestrator) {
    return (
      <EmptyState
        description="It may have been deleted, or the link is from another workspace."
        icon={WorkflowIcon}
        title="Orchestrator not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/orchestrators">Back to orchestrators</Link>
        </Button>
      </EmptyState>
    );
  }

  return <OrchestratorEditor key={orchestrator.id} saved={orchestrator} />;
}
