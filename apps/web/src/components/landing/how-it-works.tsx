import { CheckListIcon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { ROLES } from "#/components/landing/mocks/fixtures.ts";
import { Section, SectionHeader } from "#/components/landing/section.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";

// Four steps from request to pull request, each a DESIGN.md 5.6 card with a
// small static glyph of the thing that step produces.

const PlanChip = () => (
  <span className="text-fg-3 text-2xs flex items-center gap-1.5 tabular-nums">
    <Icon className="size-3 shrink-0" icon={CheckListIcon} />
    2/5
    <span className="bg-surface-3 h-1 w-10 overflow-hidden rounded-full">
      <span className="bg-primary block h-full w-2/5 rounded-full" />
    </span>
  </span>
);

const Team = () => (
  <span className="inline-flex items-center [&>*+*]:-ml-[5px]">
    <OrchestratorAvatar
      className="shadow-[0_0_0_1.5px_var(--card)]"
      isLead
      size={20}
    />
    <RoleAvatar
      badge={false}
      className="shadow-[0_0_0_1.5px_var(--card)]"
      role={ROLES.fixer}
      size={20}
    />
    <RoleAvatar
      badge={false}
      className="shadow-[0_0_0_1.5px_var(--card)]"
      role={ROLES.tester}
      size={20}
    />
  </span>
);

const PullRequest = () => (
  <span className="text-fg-2 flex items-center gap-1.5 font-mono text-[11px]">
    <IntegrationIcon name="github" size={12} />
    acme/web#482
  </span>
);

interface Step {
  body: string;
  title: string;
  visual: ReactNode;
}

const STEPS: Step[] = [
  {
    title: "Write the thread",
    body: "Press C anywhere, or start from Home or the board. Pick the repository and a priority, or park it in Backlog.",
    visual: <Kbd>C</Kbd>,
  },
  {
    title: "The orchestrator plans",
    body: "Handoff, your lead orchestrator, turns the request into a plan and decides which agent role takes each step.",
    visual: <PlanChip />,
  },
  {
    title: "Agents do the work",
    body: "Each role runs its coding CLI in a sandboxed container on its own branch. Watch any session's terminal live.",
    visual: <Team />,
  },
  {
    title: "You review on GitHub",
    body: "Agents open the pull request. Review and merge where you already do; the PR links back to its thread.",
    visual: <PullRequest />,
  },
];

export const HowItWorks = () => (
  <Section id="how-it-works" labelledBy="how-it-works-title">
    <SectionHeader
      eyebrow="How it works"
      id="how-it-works-title"
      lead="You write what you want once. Handoff breaks it down, staffs it and reports back in the same thread."
      title="One thread, from request to pull request."
    />
    <ol className="wide:grid-cols-4 mt-10 grid gap-3 max-sm:mt-8 sm:grid-cols-2">
      {STEPS.map((step, index) => (
        <li
          className="bg-card flex flex-col gap-2 rounded-xl border p-4"
          key={step.title}
        >
          <div className="flex h-5 items-center">
            <span className="text-fg-3 font-mono text-[11px] tabular-nums">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span aria-hidden="true" className="ml-auto flex items-center">
              {step.visual}
            </span>
          </div>
          <h3 className="mt-1 text-base font-semibold">{step.title}</h3>
          <p className="text-fg-2 text-sm leading-[1.5] text-pretty">
            {step.body}
          </p>
        </li>
      ))}
    </ol>
  </Section>
);
