import type { ReactNode } from "react";
import { InlineMarkdown } from "#/components/team/peek/inline-markdown.tsx";
import { ProfileSection } from "#/components/team/profile/profile-section.tsx";
import type { AgentRoleId, OrchestratorId } from "#/lib/team-types.ts";

// THE BRAIN SLOT. Who an agent is and how it works, in the peek and on the
// profile pages, right under "What it does".
//
// Today it is the one `instructions` field (a team's: what it owns), edited
// in place. The agent "Brain" (per-agent AGENT.md / MEMORY.md / USER.md and
// skill files kept in the database, branch claude/self-improve) plugs in
// here: render `<BrainFiles roleId={…} />` or `<BrainFiles orchestratorId={…} />`
// in place of `children` below, and nothing else on these surfaces changes.
// AGENT is the instructions; MEMORY and USER become two folded rows under it
// ("What it has learned", "What it knows about you").

export type BrainOwner =
  | { kind: "role"; roleId: AgentRoleId }
  | { kind: "team"; orchestratorId: OrchestratorId };

export const BrainSlot = ({
  children,
  owner,
}: {
  /** What renders until the Brain lands: the instructions field. */
  children: ReactNode;
  owner: BrainOwner;
}) => (
  <div
    data-brain-owner={
      owner.kind === "role"
        ? `role:${owner.roleId}`
        : `team:${owner.orchestratorId}`
    }
    data-slot="brain"
  >
    {children}
  </div>
);

/** The instructions field as the slot shows it before the Brain. */
export const InstructionsSection = ({
  emptyText,
  hint,
  label = "Instructions",
  onSave,
  placeholder,
  readOnly,
  value,
}: {
  emptyText: string;
  hint?: ReactNode;
  label?: string;
  onSave: (next: string) => Promise<void>;
  placeholder: string;
  readOnly: boolean;
  value: string;
}) => (
  <ProfileSection hint={hint} title={label}>
    <InlineMarkdown
      emptyText={emptyText}
      label={label}
      onSave={onSave}
      placeholder={placeholder}
      readOnly={readOnly}
      value={value}
    />
  </ProfileSection>
);
