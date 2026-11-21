import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import {
  EditSheet,
  FormField,
  SheetForm,
} from "#/components/agent-roles/edit-sheet.tsx";
import { SheetSection } from "#/components/harnesses/harness-ui.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { TeamRoleAvatar } from "#/components/orchestrator/orchestrator-parts.tsx";
import type { OrchestratorTemplate } from "#/components/orchestrator/orchestrator-templates.ts";
import {
  orchestratorTemplateIds,
  orchestratorTemplates,
} from "#/components/orchestrator/orchestrator-templates.ts";
import { ScopeTags } from "#/components/orchestrator/scope-tags.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import {
  toastTeamError,
  useAgentRoles,
  useCreateOrchestrator,
  useOrchestrators,
} from "#/lib/team.ts";
import type {
  AgentRoleId,
  AgentRoleView,
  SpecialistIcon,
} from "#/lib/team-types.ts";
import { specialistIcons } from "#/lib/team-types.ts";

interface Draft {
  charter: string;
  icon: SpecialistIcon;
  name: string;
  roleIds: AgentRoleId[];
  scope: string[];
  template: OrchestratorTemplate;
}

const draftFrom = (
  template: OrchestratorTemplate,
  roles: AgentRoleView[]
): Draft => {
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

const NewOrchestratorForm = ({ formId }: { formId: string }) => {
  const id = useId();
  const navigate = useNavigate();
  const { roles } = useAgentRoles();
  const { orchestrators } = useOrchestrators();
  const create = useCreateOrchestrator();
  const [submitting, setSubmitting] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => draftFrom("security", roles));
  const update = useCallback(
    (patch: Partial<Draft>) =>
      setDraft((current) => ({ ...current, ...patch })),
    []
  );
  const onTemplate = useCallback(
    (value: string) => {
      if (isTemplate(value)) {
        setDraft(draftFrom(value, roles));
      }
    },
    [roles]
  );
  const onName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      update({ name: event.target.value }),
    [update]
  );
  const onCharter = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      update({ charter: event.target.value }),
    [update]
  );
  const onIcon = useCallback(
    (icon: SpecialistIcon) => update({ icon }),
    [update]
  );
  const onScope = useCallback((scope: string[]) => update({ scope }), [update]);
  const onToggleRole = useCallback(
    (roleId: AgentRoleId, on: boolean) =>
      setDraft((current) => ({
        ...current,
        roleIds: on
          ? [...current.roleIds, roleId]
          : current.roleIds.filter((item) => item !== roleId),
      })),
    []
  );
  const ownerName = (orchestratorId: string) =>
    orchestrators.find((item) => item._id === orchestratorId)?.name;

  const submit = useCallback(async () => {
    const name = draft.name.trim();
    if (!name) {
      toast.error("Give the orchestrator a name");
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
        autonomy: orchestratorTemplates[draft.template].autonomy,
        copyRoleIds: roles
          .filter((role) => draft.roleIds.includes(role._id))
          .map((role) => role._id),
      });
      toast.success(`Created ${name}`, {
        description: "Handoff can hand work to it once you add routing rules.",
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
  }, [create, draft, navigate, roles, submitting]);

  return (
    <SheetForm id={formId} onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium" id={`${id}-template`}>
          Start from
        </p>
        <ToggleGroup
          aria-labelledby={`${id}-template`}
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
      </div>

      <header className="mt-5 flex items-center gap-3.5">
        <OrchestratorAvatar corner icon={draft.icon} isLead={false} size={48} />
        <div className="min-w-0 flex-1">
          <Input
            aria-label="Name"
            autoFocus
            className="h-9 text-lg font-semibold"
            onChange={onName}
            placeholder="Name, e.g. Security"
            value={draft.name}
          />
        </div>
      </header>

      <SheetSection title="Icon">
        <fieldset className="flex flex-wrap gap-1 border-0 p-0">
          <legend className="sr-only">Icon</legend>
          {specialistIcons.map((icon) => (
            <IconOption
              checked={draft.icon === icon}
              icon={icon}
              key={icon}
              name={`${id}-icon`}
              onSelect={onIcon}
            />
          ))}
        </fieldset>
      </SheetSection>

      <SheetSection title="Charter">
        <div className="flex flex-col gap-3">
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
          <FormField htmlFor={`${id}-scope`} label="Scope">
            <ScopeTags
              id={`${id}-scope`}
              onChange={onScope}
              value={draft.scope}
            />
          </FormField>
        </div>
      </SheetSection>

      <SheetSection
        meta={`${draft.roleIds.length} selected`}
        title="Starting team"
      >
        <p className="text-fg-2 mb-2 text-xs">
          Each role is copied onto the new team, so edits here never change the
          original.
        </p>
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
      </SheetSection>
    </SheetForm>
  );
};

/** `?new=true` on /orchestrators: create a specialist from a template. */
export const NewOrchestratorSheet = ({
  open,
  onClose,
}: {
  onClose: () => void;
  open: boolean;
}) => {
  const formId = useId();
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
      description="Create a specialist orchestrator with its own charter, routing, budget and team."
      formId={formId}
      onClose={onClose}
      open={open}
      submitLabel="Create orchestrator"
      title="New orchestrator"
    >
      <NewOrchestratorForm formId={formId} key={formKey} />
    </EditSheet>
  );
};
