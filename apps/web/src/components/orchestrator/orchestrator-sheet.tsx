import { PauseIcon, PlayIcon, ViewIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { EditSheet, FormField } from "#/components/agent-roles/edit-sheet.tsx";
import { BudgetSettings } from "#/components/orchestrator/budget-settings.tsx";
import { DefaultModePicker } from "#/components/orchestrator/default-mode-picker.tsx";
import type { OnCallOption } from "#/components/orchestrator/escalation-settings.tsx";
import { EscalationSettings } from "#/components/orchestrator/escalation-settings.tsx";
import { McpGrantsSettings } from "#/components/orchestrator/mcp-grants-settings.tsx";
import { MemorySettings } from "#/components/orchestrator/memory-settings.tsx";
import { ModelPicker } from "#/components/orchestrator/model-picker.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { TeamRoleAvatar } from "#/components/orchestrator/orchestrator-parts.tsx";
import type { OrchestratorTemplate } from "#/components/orchestrator/orchestrator-templates.ts";
import {
  orchestratorTemplateIds,
  orchestratorTemplates,
} from "#/components/orchestrator/orchestrator-templates.ts";
import { ScopeTags } from "#/components/orchestrator/scope-tags.tsx";
import { SpecialistsSettings } from "#/components/orchestrator/specialists-settings.tsx";
import { TeamSettings } from "#/components/orchestrator/team-settings.tsx";
import { TriageRules } from "#/components/orchestrator/triage-rules.tsx";
import type { OrchestratorDraft } from "#/components/orchestrator/use-orchestrator-draft.ts";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import {
  isConflict,
  toastTeamError,
  useAgentRoles,
  useCreateOrchestrator,
  useOrchestrators,
  useUpdateOrchestrator,
} from "#/lib/team.ts";
import type {
  AgentRoleId,
  AgentRoleView,
  OrchestratorDetail,
  OrchestratorView,
  SpecialistIcon,
} from "#/lib/team-types.ts";
import { specialistIcons } from "#/lib/team-types.ts";
import { membersQuery } from "#/lib/workspace.ts";

// The orchestrator's edit drawer: the same right-side sheet the agent-role
// page opens from "Edit role" (agent-roles/edit-sheet.tsx). Edits stay in the
// page's draft (use-orchestrator-draft.ts) until Save; rule and specialist
// switches, Pause and Archive apply right away, as before.

type SetField = <K extends keyof OrchestratorDraft>(
  key: K
) => (value: OrchestratorDraft[K]) => void;

/** Ids of the editor's sections; `#<id>` on the page URL opens the editor there. */
export const ORCHESTRATOR_SECTION_IDS: ReadonlySet<string> = new Set([
  "icon",
  "charter",
  "model",
  "autonomy",
  "triage",
  "routing",
  "specialists",
  "team",
  "tools",
  "memory",
  "budgets",
  "budget",
  "escalation",
]);

/** `SheetSection` (harness-ui.tsx) with an anchor id and a one-line lead. */
const EditorSection = ({
  id,
  title,
  description,
  children,
}: {
  children: ReactNode;
  description?: ReactNode;
  id: string;
  title: string;
}) => (
  <section aria-labelledby={id} className="mt-[26px]">
    <h3 className="mb-1 scroll-mt-5 text-base font-semibold" id={id}>
      {title}
    </h3>
    {description ? (
      <p className="text-fg-2 mb-2.5 text-sm">{description}</p>
    ) : (
      <div className="mb-1" />
    )}
    {children}
  </section>
);

/** Avatar beside the big name input, then a one-line kind ("Specialist…"). */
const NAME_REQUIRED = "Give the orchestrator a name";

/**
 * Inline "name is required" state for the name field: `flag()` shows the
 * error and focuses the input; typing clears it.
 */
const useNameError = () => {
  const [error, setError] = useState<string | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const flag = useCallback(() => {
    setError(NAME_REQUIRED);
    inputRef.current?.focus();
  }, []);
  const clear = useCallback(() => setError(undefined), []);
  return { error, inputRef, flag, clear };
};

type NameError = ReturnType<typeof useNameError>;

/** Avatar beside the big name input, then a one-line kind ("Specialist…"). */
const NameHeader = ({
  avatar,
  autoFocus = false,
  name,
  nameError,
  onName,
  readOnly,
  subtitle,
}: {
  autoFocus?: boolean;
  avatar: ReactNode;
  name: string;
  nameError: NameError;
  onName: (name: string) => void;
  readOnly: boolean;
  subtitle: string;
}) => {
  const errorId = useId();
  const { error, inputRef, clear } = nameError;
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      clear();
      onName(event.target.value);
    },
    [clear, onName]
  );
  return (
    <header className="flex items-center gap-3.5">
      {avatar}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Input
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          aria-label="Orchestrator name"
          autoFocus={autoFocus}
          className="h-9 text-lg font-semibold"
          maxLength={64}
          onChange={change}
          placeholder="Name, e.g. Security"
          readOnly={readOnly}
          ref={inputRef}
          value={name}
        />
        {error ? (
          <p className="text-red text-xs" id={errorId} role="alert">
            {error}
          </p>
        ) : (
          <p className="text-fg-3 text-xs">{subtitle}</p>
        )}
      </div>
    </header>
  );
};

const CharterFields = ({
  charter,
  scope,
  onCharter,
  onScope,
  readOnly,
  isLead,
}: {
  charter: string;
  isLead: boolean;
  onCharter: (charter: string) => void;
  onScope: (scope: string[]) => void;
  readOnly: boolean;
  scope: string[];
}) => {
  const id = useId();
  const change = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => onCharter(event.target.value),
    [onCharter]
  );
  return (
    <div className="flex flex-col gap-4">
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
          className="min-h-[132px] text-base leading-[1.55]"
          id={`${id}-charter`}
          onChange={change}
          placeholder="What kind of work this orchestrator takes on, what it reports back and what it must never do."
          readOnly={readOnly}
          value={charter}
        />
      </FormField>
      <FormField
        hint="Short tags shown on its card and in hand-offs. Enter adds one."
        htmlFor={`${id}-scope`}
        label="Scope"
      >
        <ScopeTags
          id={`${id}-scope`}
          onChange={onScope}
          readOnly={readOnly}
          value={scope}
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

const useTeamContext = (orchestrator: OrchestratorDetail) => {
  const { orchestrators } = useOrchestrators();
  const { roles } = useAgentRoles();
  const members = useMembers();
  return useMemo(
    () => ({
      specialists: orchestrators.filter((item) => !item.isLead),
      targets: orchestrators.filter(
        (item) => !item.isLead && item._id !== orchestrator._id
      ),
      team: roles.filter((role) => role.orchestratorId === orchestrator._id),
      members: onCallOptionsOf(members),
    }),
    [members, orchestrator._id, orchestrators, roles]
  );
};

/** A specialist's "takes hand-offs" switch, saved right away. */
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

interface SectionProps {
  draft: OrchestratorDraft;
  orchestrator: OrchestratorDetail;
  readOnly: boolean;
  set: SetField;
  toggleRule: (key: string, enabled: boolean) => void;
}

const LeadSections = ({
  draft,
  orchestrator,
  readOnly,
  set,
  toggleRule,
}: SectionProps) => {
  const { specialists, targets, team, members } = useTeamContext(orchestrator);
  const toggleHandoffs = useToggleHandoffs();
  return (
    <>
      <EditorSection
        description="What Handoff owns and how it works with people."
        id="charter"
        title="Charter"
      >
        <CharterFields
          charter={draft.charter}
          isLead
          onCharter={set("charter")}
          onScope={set("scope")}
          readOnly={readOnly}
          scope={draft.scope}
        />
      </EditorSection>

      <EditorSection id="model" title="Model">
        <ModelPicker
          onChange={set("modelId")}
          readOnly={readOnly}
          value={draft.modelId}
        />
      </EditorSection>

      <EditorSection
        description="Every thread follows this mode, specialists included, unless someone overrides it for that thread from the composer."
        id="autonomy"
        title="Default permission mode"
      >
        <DefaultModePicker
          onChange={set("defaultPermissionMode")}
          readOnly={readOnly}
          value={draft.defaultPermissionMode}
        />
      </EditorSection>

      <EditorSection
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
        />
      </EditorSection>

      <EditorSection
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
      </EditorSection>

      <EditorSection
        description="Worker roles Handoff delegates to. Each role sets its own harness, model, tools and guardrails."
        id="team"
        title="Team"
      >
        <TeamSettings
          canManage={!readOnly}
          orchestratorSlug={orchestrator.slug}
          roles={team}
        />
      </EditorSection>

      <EditorSection
        description="MCP tools Handoff can call itself to look things up or act, per workspace connection."
        id="tools"
        title="Tools and MCP servers"
      >
        <McpGrantsSettings
          grants={draft.mcpGrants}
          isLead
          onChange={set("mcpGrants")}
          readOnly={readOnly}
        />
      </EditorSection>

      <EditorSection
        description="Facts, lessons and skills Handoff keeps from its work and reads before it plans."
        id="memory"
        title="Memory and skills"
      >
        <MemorySettings
          onChange={set("learnFromThreads")}
          readOnly={readOnly}
          slug={orchestrator.slug}
          value={draft.learnFromThreads}
        />
      </EditorSection>

      <EditorSection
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
      </EditorSection>

      <EditorSection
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
      </EditorSection>
    </>
  );
};

const SpecialistSections = ({
  draft,
  orchestrator,
  readOnly,
  set,
  toggleRule,
}: SectionProps) => {
  const { targets, team, members } = useTeamContext(orchestrator);
  const name = draft.name || "this orchestrator";
  return (
    <>
      <EditorSection id="icon" title="Icon">
        <IconPicker
          onChange={set("icon")}
          readOnly={readOnly}
          value={draft.icon}
        />
      </EditorSection>

      <EditorSection
        description="What this orchestrator owns. Specialists never own a thread; they work the part Handoff hands them and report back."
        id="charter"
        title="Charter"
      >
        <CharterFields
          charter={draft.charter}
          isLead={false}
          onCharter={set("charter")}
          onScope={set("scope")}
          readOnly={readOnly}
          scope={draft.scope}
        />
      </EditorSection>

      <EditorSection id="model" title="Model">
        <ModelPicker
          label={`${draft.name || "Orchestrator"} model`}
          onChange={set("modelId")}
          readOnly={readOnly}
          value={draft.modelId}
        />
      </EditorSection>

      <EditorSection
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
          />
        </div>
      </EditorSection>

      <EditorSection
        description="Worker roles this orchestrator delegates to. Each role sets its own harness, model, tools and guardrails."
        id="team"
        title="Team"
      >
        <TeamSettings
          canManage={!readOnly}
          orchestratorSlug={orchestrator.slug}
          roles={team}
        />
      </EditorSection>

      <EditorSection
        description="MCP tools this orchestrator can call itself during a hand-off, per workspace connection."
        id="tools"
        title="Tools and MCP servers"
      >
        <McpGrantsSettings
          grants={draft.mcpGrants}
          isLead={false}
          onChange={set("mcpGrants")}
          readOnly={readOnly}
        />
      </EditorSection>

      <EditorSection
        description="Facts, lessons and skills it keeps from its work and reads before it plans."
        id="memory"
        title="Memory and skills"
      >
        <MemorySettings
          onChange={set("learnFromThreads")}
          readOnly={readOnly}
          slug={orchestrator.slug}
          value={draft.learnFromThreads}
        />
      </EditorSection>

      <EditorSection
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
      </EditorSection>

      <EditorSection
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
      </EditorSection>
    </>
  );
};

/** Pause / Resume and Archive, left of Cancel / Save in the sheet footer. */
const FooterActions = ({
  orchestrator,
  onTogglePause,
  onArchive,
}: {
  onArchive: () => Promise<boolean>;
  onTogglePause: () => void;
  orchestrator: OrchestratorDetail;
}) => {
  const paused = orchestrator.status === "paused";
  return (
    <div className="flex items-center gap-2">
      <Button
        aria-label={paused ? "Resume" : "Pause"}
        onClick={onTogglePause}
        type="button"
        variant="ghost"
      >
        {paused ? <Icon icon={PlayIcon} /> : <Icon icon={PauseIcon} />}
        <span className="max-sm:hidden">{paused ? "Resume" : "Pause"}</span>
      </Button>
      {orchestrator.isLead ? null : (
        <ConfirmAction
          confirmLabel={`Archive ${orchestrator.name}`}
          description="Handoff stops handing work to it. Its routing rules and any rules handing off to it are removed, and its roles move to Handoff's team. Threads it worked on keep their history."
          onConfirm={onArchive}
          title={`Archive ${orchestrator.name}?`}
          triggerLabel="Archive"
        />
      )}
    </div>
  );
};

interface OrchestratorSheetProps {
  canManage: boolean;
  /** Whether the draft differs from the saved copy; Save is off when not. */
  dirty: boolean;
  draft: OrchestratorDraft;
  /** Section to scroll to once open (a `#hash` deep link). */
  focusSection?: string;
  onArchive: () => Promise<boolean>;
  onClose: () => void;
  onSave: () => void;
  onTogglePause: () => void;
  open: boolean;
  orchestrator: OrchestratorDetail;
  saving: boolean;
  set: SetField;
  toggleRule: (key: string, enabled: boolean) => void;
}

/** "Edit orchestrator" drawer: every setting the orchestrator has. */
export const OrchestratorSheet = ({
  canManage,
  dirty,
  draft,
  focusSection,
  onArchive,
  onClose,
  onSave,
  onTogglePause,
  open,
  orchestrator,
  saving,
  set,
  toggleRule,
}: OrchestratorSheetProps) => {
  const formId = useId();
  const readOnly = !canManage;
  // The footer's Save submits an empty form, so no button or Enter key inside
  // the sections (rule editors, escalation lists, …) can ever save the draft.
  const nameError = useNameError();
  const { clear: clearNameError } = nameError;
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!draft.name.trim()) {
        nameError.flag();
        return;
      }
      onSave();
    },
    [draft.name, nameError, onSave]
  );
  // A reopened sheet starts from the saved name, so drop a stale error.
  useEffect(() => {
    if (!open) {
      clearNameError();
    }
  }, [clearNameError, open]);

  useEffect(() => {
    if (!(open && focusSection)) {
      return;
    }
    // Wait a frame for the sheet's content to mount.
    const frame = requestAnimationFrame(() => {
      document
        .querySelector(`#${CSS.escape(focusSection)}`)
        ?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusSection, open]);

  const sectionProps: SectionProps = {
    draft,
    orchestrator,
    readOnly,
    set,
    toggleRule,
  };

  return (
    <EditSheet
      crumb="Orchestrators"
      description={
        readOnly
          ? "How this orchestrator works: charter, model, routing, team, tools, budgets and escalation."
          : "Edit how this orchestrator works: charter, model, routing, team, tools, budgets and escalation."
      }
      footerStart={
        canManage ? (
          <FooterActions
            onArchive={onArchive}
            onTogglePause={onTogglePause}
            orchestrator={orchestrator}
          />
        ) : null
      }
      formId={formId}
      icon={
        <OrchestratorAvatar
          icon={orchestrator.icon}
          isLead={orchestrator.isLead}
          size={16}
        />
      }
      onClose={onClose}
      open={open}
      readOnly={readOnly}
      submitLabel={saving ? "Saving…" : "Save changes"}
      submitting={saving || !dirty}
      title={orchestrator.name}
    >
      <form hidden id={formId} onSubmit={submit} />
      <fieldset
        className="flex min-w-0 flex-col border-0 p-0"
        disabled={readOnly}
      >
        {readOnly ? (
          <Alert className="mb-5" variant="info">
            <Icon icon={ViewIcon} />
            <AlertDescription className="text-foreground">
              You can view this orchestrator. Changing it needs the “Manage
              agents and orchestrators” permission.
            </AlertDescription>
          </Alert>
        ) : null}
        <NameHeader
          avatar={
            <OrchestratorAvatar
              corner
              icon={draft.icon}
              isLead={orchestrator.isLead}
              size={48}
            />
          }
          name={draft.name}
          nameError={nameError}
          onName={set("name")}
          readOnly={readOnly}
          subtitle={
            orchestrator.isLead
              ? "Lead orchestrator. Always on every thread."
              : "Specialist orchestrator. Reports to Handoff."
          }
        />
        {orchestrator.isLead ? (
          <LeadSections {...sectionProps} />
        ) : (
          <SpecialistSections {...sectionProps} />
        )}
      </fieldset>
    </EditSheet>
  );
};

// Create mode: the same sheet, header and sections, starting from a template.
// `orchestrators.create` takes the name, icon, charter, scope and a starting
// team; everything else starts on Handoff's defaults and is edited from the
// orchestrator's page once it exists.

interface CreateDraft {
  charter: string;
  icon: SpecialistIcon;
  name: string;
  roleIds: AgentRoleId[];
  scope: string[];
  template: OrchestratorTemplate;
}

const createDraftFrom = (
  template: OrchestratorTemplate,
  roles: readonly AgentRoleView[]
): CreateDraft => {
  const defaults = orchestratorTemplates[template];
  return {
    template,
    name: defaults.name,
    icon: defaults.icon,
    charter: defaults.charter,
    scope: defaults.scope,
    roleIds: roles
      .filter((role) => defaults.roleSlugs.includes(role.slug))
      .map((role) => role._id),
  };
};

const isTemplate = (value: string): value is OrchestratorTemplate =>
  orchestratorTemplateIds.some((template) => template === value);

const IconOption = ({
  icon,
  checked,
  name,
  onSelect,
}: {
  checked: boolean;
  icon: SpecialistIcon;
  name: string;
  onSelect: (icon: SpecialistIcon) => void;
}) => {
  const select = useCallback(() => onSelect(icon), [icon, onSelect]);
  return (
    <label
      className={cn(
        "grid size-10 cursor-pointer place-items-center rounded-lg border transition-colors",
        "has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:bg-surface-2 hover:border-border-strong border-transparent"
      )}
      title={icon}
    >
      <input
        aria-label={icon}
        checked={checked}
        className="sr-only"
        name={name}
        onChange={select}
        type="radio"
        value={icon}
      />
      <OrchestratorAvatar icon={icon} isLead={false} size={26} />
    </label>
  );
};

/** The specialist icon grid, in create and edit mode alike. */
const IconPicker = ({
  value,
  onChange,
  readOnly = false,
}: {
  onChange: (icon: SpecialistIcon) => void;
  readOnly?: boolean;
  value: OrchestratorDetail["icon"];
}) => {
  const id = useId();
  return (
    <fieldset className="flex flex-wrap gap-1 border-0 p-0" disabled={readOnly}>
      <legend className="sr-only">Icon</legend>
      {specialistIcons.map((icon) => (
        <IconOption
          checked={value === icon}
          icon={icon}
          key={icon}
          name={`${id}-icon`}
          onSelect={onChange}
        />
      ))}
    </fieldset>
  );
};

const TeamOption = ({
  role,
  owner,
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle: (id: AgentRoleId, on: boolean) => void;
  owner: string | undefined;
  role: AgentRoleView;
}) => {
  const id = useId();
  const toggle = useCallback(
    (state: boolean | "indeterminate") => onToggle(role._id, state === true),
    [onToggle, role._id]
  );
  return (
    <li className="border-divider flex items-center gap-3 border-t px-3.5 py-2.5 first:border-t-0">
      <Checkbox checked={checked} id={id} onCheckedChange={toggle} />
      <TeamRoleAvatar role={role} size={26} />
      <div className="min-w-0 flex-1">
        <label className="text-sm font-medium" htmlFor={id}>
          {role.name}
        </label>
        <p className="text-fg-2 truncate text-xs">{role.purpose}</p>
      </div>
      {owner ? (
        <span className="text-fg-3 shrink-0 text-xs max-sm:hidden">
          from {owner}
        </span>
      ) : null}
    </li>
  );
};

const CreateSections = ({
  draft,
  nameError,
  onTemplate,
  update,
}: {
  draft: CreateDraft;
  nameError: NameError;
  onTemplate: (value: string) => void;
  update: (patch: Partial<CreateDraft>) => void;
}) => {
  const { roles } = useAgentRoles();
  const { orchestrators } = useOrchestrators();
  const onName = useCallback((name: string) => update({ name }), [update]);
  const onCharter = useCallback(
    (charter: string) => update({ charter }),
    [update]
  );
  const onScope = useCallback((scope: string[]) => update({ scope }), [update]);
  const onIcon = useCallback(
    (icon: SpecialistIcon) => update({ icon }),
    [update]
  );
  const onToggleRole = useCallback(
    (roleId: AgentRoleId, on: boolean) =>
      update({
        roleIds: on
          ? [...draft.roleIds, roleId]
          : draft.roleIds.filter((item) => item !== roleId),
      }),
    [draft.roleIds, update]
  );
  const ownerName = (orchestratorId: string) =>
    orchestrators.find((item) => item._id === orchestratorId)?.name;

  return (
    <>
      <NameHeader
        autoFocus
        avatar={
          <OrchestratorAvatar
            corner
            icon={draft.icon}
            isLead={false}
            size={48}
          />
        }
        name={draft.name}
        nameError={nameError}
        onName={onName}
        readOnly={false}
        subtitle="Specialist orchestrator. Reports to Handoff."
      />

      <EditorSection
        description="Fills in the name, icon, charter, scope and team. Change any of it below."
        id="template"
        title="Start from"
      >
        <ToggleGroup
          aria-labelledby="template"
          className="flex-wrap"
          onValueChange={onTemplate}
          type="single"
          value={draft.template}
        >
          {orchestratorTemplateIds.map((template) => (
            <ToggleGroupItem key={template} value={template}>
              {orchestratorTemplates[template].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </EditorSection>

      <EditorSection id="icon" title="Icon">
        <IconPicker onChange={onIcon} value={draft.icon} />
      </EditorSection>

      <EditorSection
        description="What this orchestrator owns. Specialists never own a thread; they work the part Handoff hands them and report back."
        id="charter"
        title="Charter"
      >
        <CharterFields
          charter={draft.charter}
          isLead={false}
          onCharter={onCharter}
          onScope={onScope}
          readOnly={false}
          scope={draft.scope}
        />
      </EditorSection>

      <EditorSection
        description={`Worker roles copied onto the new team (${draft.roleIds.length} selected). Copies, so edits here never change the original.`}
        id="team"
        title="Team"
      >
        <ul className="overflow-hidden rounded-xl border">
          {roles.length === 0 ? (
            <li className="text-fg-3 px-3.5 py-3 text-sm">
              No roles in this workspace yet.
            </li>
          ) : null}
          {roles.map((role) => (
            <TeamOption
              checked={draft.roleIds.includes(role._id)}
              key={role._id}
              onToggle={onToggleRole}
              owner={ownerName(role.orchestratorId)}
              role={role}
            />
          ))}
        </ul>
      </EditorSection>

      <p className="text-fg-3 mt-[26px] text-xs">
        Model, routing, tools, escalation and budget start on Handoff's
        defaults. Change them from Edit orchestrator once it's created.
      </p>
    </>
  );
};

const CreateForm = ({
  formId,
  setSubmitting,
  submitting,
}: {
  formId: string;
  setSubmitting: (submitting: boolean) => void;
  submitting: boolean;
}) => {
  const navigate = useNavigate();
  const { roles } = useAgentRoles();
  const create = useCreateOrchestrator();
  const nameError = useNameError();
  const { clear: clearNameError } = nameError;
  const [draft, setDraft] = useState<CreateDraft>(() =>
    createDraftFrom("security", roles)
  );
  const update = useCallback(
    (patch: Partial<CreateDraft>) =>
      setDraft((current) => ({ ...current, ...patch })),
    []
  );
  const onTemplate = useCallback(
    (value: string) => {
      if (isTemplate(value)) {
        clearNameError();
        setDraft(createDraftFrom(value, roles));
      }
    },
    [clearNameError, roles]
  );

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const name = draft.name.trim();
      if (!name) {
        nameError.flag();
        return;
      }
      if (submitting) {
        return;
      }
      setSubmitting(true);
      try {
        const { slug } = await create({
          name,
          icon: draft.icon,
          charter: draft.charter.trim(),
          scope: draft.scope,
          copyRoleIds: roles
            .filter((role) => draft.roleIds.includes(role._id))
            .map((role) => role._id),
        });
        toast.success(`Created ${name}`, {
          description:
            "Handoff can hand work to it once you add routing rules.",
        });
        await navigate({
          to: "/orchestrators/$orchestratorId",
          params: { orchestratorId: slug },
        });
      } catch (error) {
        toastTeamError(error, "Couldn't create the orchestrator. Try again.");
      } finally {
        setSubmitting(false);
      }
    },
    [create, draft, nameError, navigate, roles, setSubmitting, submitting]
  );

  return (
    <>
      <form hidden id={formId} onSubmit={submit} />
      <div className="flex min-w-0 flex-col">
        <CreateSections
          draft={draft}
          nameError={nameError}
          onTemplate={onTemplate}
          update={update}
        />
      </div>
    </>
  );
};

/**
 * `?new=true` on /settings/orchestrators: the orchestrator sheet in create
 * mode. A specialist starts from a template; Create opens its page.
 */
export const NewOrchestratorSheet = ({
  open,
  onClose,
}: {
  onClose: () => void;
  open: boolean;
}) => {
  const formId = useId();
  const [submitting, setSubmitting] = useState(false);
  // A fresh form (template defaults) every time the sheet opens; the last
  // one stays rendered while the sheet animates closed.
  const [formKey, setFormKey] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setFormKey((key) => key + 1);
    }
  }
  return (
    <EditSheet
      crumb="Orchestrators"
      description="Create a specialist orchestrator: name, icon, charter, scope and starting team."
      formId={formId}
      icon={<OrchestratorAvatar isLead={false} size={16} />}
      onClose={onClose}
      open={open}
      submitLabel={submitting ? "Creating…" : "Create orchestrator"}
      submitting={submitting}
      title="New orchestrator"
    >
      <CreateForm
        formId={formId}
        key={formKey}
        setSubmitting={setSubmitting}
        submitting={submitting}
      />
    </EditSheet>
  );
};
