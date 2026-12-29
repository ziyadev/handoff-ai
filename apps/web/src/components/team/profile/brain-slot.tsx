import type { ReactNode } from "react";
import { BrainFiles } from "#/components/brain/brain-files.tsx";
import { ChangesFeed } from "#/components/brain/changes-feed.tsx";
import { MemorySection } from "#/components/brain/memory-section.tsx";
import { InlineMarkdown } from "#/components/team/peek/inline-markdown.tsx";
import { ProfileSection } from "#/components/team/profile/profile-section.tsx";
import type { AgentRoleId, OrchestratorId } from "#/lib/team-types.ts";

// THE BRAIN SLOT. Who an agent is and how it works, in the peek and on the
// profile pages, right under "What it does". Its files live in Handoff
// (agentFiles.ts): AGENT.md is the instructions field (`children`, edited in
// place); under it, what it remembers (agentMemories.ts), what it has learned (MEMORY.md) and what it knows about
// you (USER.md), then "What changed" with Undo. Agents update these
// themselves when given feedback; people can too.

export type BrainOwner =
  | { kind: "role"; roleId: AgentRoleId }
  | { kind: "team"; orchestratorId: OrchestratorId };

const NOTE_PATHS = ["MEMORY.md", "USER.md"] as const;
const CHANGES_SHOWN = 5;

export const BrainSlot = ({
  children,
  owner,
}: {
  /** The instructions field (AGENT.md). */
  children: ReactNode;
  owner: BrainOwner;
}) => {
  const ids =
    owner.kind === "role"
      ? { roleId: owner.roleId }
      : { orchestratorId: owner.orchestratorId };
  return (
    <div
      data-brain-owner={
        owner.kind === "role"
          ? `role:${owner.roleId}`
          : `team:${owner.orchestratorId}`
      }
      data-slot="brain"
    >
      {children}
      <MemorySection
        owner={
          owner.kind === "role"
            ? { kind: "role", id: owner.roleId }
            : { kind: "orchestrator", id: owner.orchestratorId }
        }
      />
      <ProfileSection
        hint="It keeps these up to date when you give it feedback."
        title="What it has learned"
      >
        <BrainFiles {...ids} paths={NOTE_PATHS} skillActions={false} />
      </ProfileSection>
      <ProfileSection title="What changed">
        <ChangesFeed {...ids} limit={CHANGES_SHOWN} />
      </ProfileSection>
    </div>
  );
};

/** The instructions field (AGENT.md) as the slot shows it. */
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
