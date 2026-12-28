import {
  ChromeIcon,
  MessageMultiple01Icon,
  SentIcon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { AskFirstField } from "#/components/agent-roles/ask-first-field.tsx";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { TeamAvatar } from "#/components/agent-roles/role-parts.tsx";
import { InlineText, SaveState } from "#/components/team/peek/inline-text.tsx";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import {
  useSaveRole,
  useTrackedSave,
} from "#/components/team/peek/use-save.ts";
import { AvatarButton } from "#/components/team/profile/avatar-button.tsx";
import {
  BrainSlot,
  InstructionsSection,
} from "#/components/team/profile/brain-slot.tsx";
import { ProfileSection } from "#/components/team/profile/profile-section.tsx";
import { RoleHowItRuns } from "#/components/team/profile/role-how-it-runs.tsx";
import { SkillChips } from "#/components/team/profile/skill-chips.tsx";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { WorkingBadge } from "#/components/teammates/teammate-header.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { StoredMark } from "#/lib/agent-marks.ts";
import { resolveMark } from "#/lib/agent-marks.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";
import { useCan } from "#/lib/workspace.ts";

// An agent's profile, shared by its peek (one column, 560px) and its page
// (the same sections at full width): who it is, what it does, its
// instructions (the Brain slot), skills, what it asks first, how it runs.
// Every field edits where it is shown and saves itself.

/** Chat and Give work: the two things you do with an agent. */
export const RoleActions = ({
  role,
  size = "default",
}: {
  role: AgentRoleView;
  size?: "default" | "sm";
}) => {
  const canCreate = useCan("thread:create");
  if (!canCreate) {
    return null;
  }
  return (
    <>
      <Button asChild size={size} variant="secondary">
        <Link search={{ with: `role:${role.slug}` }} to="/dashboard">
          <Icon icon={MessageMultiple01Icon} />
          Chat
        </Link>
      </Button>
      <Button asChild size={size} variant="secondary">
        <Link
          search={{ compose: 1, role: role.slug }}
          title={`Give ${role.name} a task; its team lead hands it over`}
          to="/dashboard"
        >
          <Icon icon={SentIcon} />
          Give work
        </Link>
      </Button>
    </>
  );
};

/** The team an agent is on, as a chip that peeks the team. */
export const TeamChip = ({ team }: { team: OrchestratorView | undefined }) => {
  if (!team) {
    return null;
  }
  return (
    <PeekLink
      className="text-fg-2 hover:text-foreground hover:bg-surface-2 rounded-pill inline-flex h-6 items-center gap-1.5 border px-2 text-xs font-medium transition-colors"
      peek={{ kind: "team", slug: team.slug }}
    >
      <TeamAvatar orchestrator={team} size={14} />
      {team.name}
    </PeekLink>
  );
};

export const RoleHeader = ({
  actions,
  canManage,
  role,
  team,
  variant,
  working,
}: {
  actions?: ReactNode;
  canManage: boolean;
  role: AgentRoleView;
  team: OrchestratorView | undefined;
  variant: "page" | "peek";
  working: readonly WorkingAgent[] | undefined;
}) => {
  const save = useSaveRole(role);
  const saveName = useCallback((name: string) => save({ name }), [save]);
  const saveMark = useCallback((mark: StoredMark) => save({ mark }), [save]);
  const page = variant === "page";
  return (
    <header className="flex flex-wrap items-start gap-3">
      <AvatarButton
        avatar={
          <RoleAvatar
            role={role}
            size={page ? 40 : 36}
            state={working && working.length > 0 ? "working" : undefined}
          />
        }
        description={`${role.purpose}\n${role.instructions}`}
        name={role.name}
        onSave={saveMark}
        readOnly={!canManage}
        value={resolveMark(role)}
      />
      <div className="flex min-w-0 flex-1 basis-[220px] flex-col gap-1">
        <InlineText
          ariaLabel="Agent name"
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
          value={role.name}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <TeamChip team={team} />
          <WorkingBadge agents={working} />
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

const AskFirstSection = ({
  canManage,
  role,
}: {
  canManage: boolean;
  role: AgentRoleView;
}) => {
  const { save, status } = useTrackedSave(useSaveRole(role));
  const change = useCallback(
    (askFirst: string[]) => {
      save({ askFirst }).catch(() => undefined);
    },
    [save]
  );
  const list = role.askFirst ?? [];
  return (
    <ProfileSection
      actions={<SaveState status={status} />}
      count={list.length > 0 ? list.length : undefined}
      title="Ask me first before…"
    >
      {canManage ? (
        <AskFirstField onChange={change} value={list} />
      ) : (
        <ul className="text-fg-2 list-disc pl-5 text-sm">
          {list.length === 0 ? <li>Nothing: it goes ahead.</li> : null}
          {list.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </ProfileSection>
  );
};

/**
 * "Can use the web browser" (desktop app): its agents get the Handoff
 * browser (docs/browser.md). Saves as it flips.
 */
const BrowserAccessSection = ({
  canManage,
  role,
}: {
  canManage: boolean;
  role: AgentRoleView;
}) => {
  const { save, status } = useTrackedSave(useSaveRole(role));
  const toggle = useCallback(
    (browser: boolean) => {
      save({ browser }).catch(() => undefined);
    },
    [save]
  );
  const enabled = role.browser === true;
  return (
    <ProfileSection actions={<SaveState status={status} />} title="Web browser">
      <div className="bg-card flex items-start gap-3 rounded-xl border px-3.5 py-3">
        <span className="bg-surface-2 text-fg-2 mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border">
          <Icon icon={ChromeIcon} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <label
            className="text-base font-medium"
            htmlFor={`browser-${role._id}`}
          >
            Can use the web browser
          </label>
          <span className="text-fg-3 text-sm">
            {enabled
              ? "Opens sites, reads pages, fills in forms and takes screenshots in the Handoff browser, which you can watch. It asks you first before sending, posting or buying."
              : "Off: it works without a browser. Turn on for research, social media or any work on websites."}{" "}
            <Link
              className="text-brand underline-offset-3 hover:underline"
              hash="browser"
              to="/settings/connections"
            >
              Browser settings
            </Link>
          </span>
        </span>
        <Switch
          checked={enabled}
          disabled={!canManage}
          id={`browser-${role._id}`}
          onCheckedChange={toggle}
        />
      </div>
    </ProfileSection>
  );
};

/** Everything about the agent you read and edit, top to bottom. */
export const RoleSections = ({
  canManage,
  role,
  teams,
  work,
}: {
  canManage: boolean;
  role: AgentRoleView;
  teams: readonly OrchestratorView[];
  /** Now / Recent, above "How it runs" (the peek). */
  work?: ReactNode;
}) => {
  const save = useSaveRole(role);
  const savePurpose = useCallback(
    (purpose: string) => save({ purpose }),
    [save]
  );
  const saveInstructions = useCallback(
    (instructions: string) => save({ instructions }),
    [save]
  );
  return (
    <div className="flex flex-col">
      <ProfileSection title="What it does">
        <InlineText
          ariaLabel="What it does"
          className="text-fg-2 text-base leading-[1.5]"
          maxLength={500}
          multiline
          onSave={savePurpose}
          placeholder="One line: when to pick this agent"
          readOnly={!canManage}
          value={role.purpose}
        />
      </ProfileSection>
      <BrainSlot owner={{ kind: "role", roleId: role._id }}>
        <InstructionsSection
          emptyText={
            canManage
              ? "No instructions yet. Click to write how it should work."
              : "No instructions yet."
          }
          hint="Every task it takes starts from these."
          onSave={saveInstructions}
          placeholder="How it should approach a task, what to report back, and what it must never do."
          readOnly={!canManage}
          value={role.instructions}
        />
      </BrainSlot>
      <SkillChips
        canManage={canManage}
        target={{ kind: "role", id: role._id }}
      />
      {IS_DESKTOP ? (
        <BrowserAccessSection canManage={canManage} role={role} />
      ) : null}
      <AskFirstSection canManage={canManage} role={role} />
      {work}
      <div className="mt-6">
        <RoleHowItRuns canManage={canManage} role={role} teams={teams} />
      </div>
    </div>
  );
};
