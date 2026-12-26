import type { MarkId } from "@handoff/backend/convex/marks/stored";
import { cn } from "cn";
import type { ReactNode } from "react";
import { PublicShell } from "#/components/public/public-shell.tsx";
import type { Tone } from "#/components/site/band.tsx";
import { Band, PageIntro } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";
import { Closing } from "#/components/site/closing.tsx";
import { MockFrame } from "#/components/site/mock-frame.tsx";
import { BoardShellMock } from "#/components/site/mocks/board-shell-mock.tsx";
import { CostMock } from "#/components/site/mocks/cost-mock.tsx";
import { SignalsFlowMock } from "#/components/site/mocks/signals-mock.tsx";
import { TeammatePageMock } from "#/components/site/mocks/teammate-mock.tsx";

interface Feature {
  id: string;
  lead: string;
  points: readonly { body: string; title: string }[];
  title: string;
  tone: Tone;
  visual: ReactNode;
}

/** A sheet of app paper under drawings that have no frame of their own. */
const Sheet = ({ children }: { children: ReactNode }) => (
  <div className="site-app bg-app-bg max-nav:p-6 overflow-hidden rounded-2xl border p-10 max-sm:p-4">
    {children}
  </div>
);

const FEATURES: readonly Feature[] = [
  {
    id: "board",
    tone: "orange",
    title: "A board that moves itself.",
    lead: "Every job is a thread, and every thread is a card. Agents move it from Todo to In review while you do something else.",
    points: [
      {
        title: "Live, everywhere",
        body: "Progress, cost and status change on screen as they happen, in every open window.",
      },
      {
        title: "Needs you",
        body: "Questions, approvals and finished work come to one list, so you never go looking.",
      },
      {
        title: "Talk to any agent",
        body: "Open an agent's session and message it. It reads you when its current step ends, never mid-thought.",
      },
    ],
    visual: (
      <MockFrame
        elevated
        innerClassName="h-[560px] max-sm:h-[440px] text-foreground"
        label="The board with threads in four columns."
      >
        <BoardShellMock />
      </MockFrame>
    ),
  },
  {
    id: "agents",
    tone: "paper",
    title: "Agents with a job, not a chat.",
    lead: "Give each role a character, a coding agent, a model, tools and limits. It keeps its own history, success rate and cost.",
    points: [
      {
        title: "Any coding agent",
        body: "Claude, Cursor or GitHub Copilot, picked per role.",
      },
      {
        title: "Only what it needs",
        body: "A role can be read-only, edit code, or open pull requests.",
      },
      {
        title: "A record you can judge",
        body: "See what it finished, what failed and what it charged you.",
      },
    ],
    visual: (
      <Sheet>
        <TeammatePageMock />
      </Sheet>
    ),
  },
  {
    id: "signals",
    tone: "ink",
    title: "Trouble opens its own thread.",
    lead: "Errors, failed deploys and alerts come in as signals. Your rules decide which ones deserve an agent, and which are just noise.",
    points: [
      {
        title: "Connect a source",
        body: "Sentry, PostHog, or anything that can send a webhook.",
      },
      {
        title: "Write the rule once",
        body: "Match on the source, the severity or the words, and say who takes it.",
      },
      {
        title: "No duplicates",
        body: "The same problem a hundred times is still one thread.",
      },
    ],
    visual: (
      <Sheet>
        <SignalsFlowMock />
      </Sheet>
    ),
  },
  {
    id: "cost",
    tone: "paper",
    title: "A price on everything.",
    lead: "Each thread counts its own cost while it runs, split by agent, so a surprise bill has nowhere to hide.",
    points: [
      {
        title: "This month at a glance",
        body: "See what every orchestrator spent this month.",
      },
      {
        title: "Your own subscriptions",
        body: "Runs on the Claude, Codex or Google plan you already pay for.",
      },
      {
        title: "Per agent",
        body: "Find the role that costs more than it's worth.",
      },
    ],
    visual: (
      <Sheet>
        <CostMock />
      </Sheet>
    ),
  },
];

const FeatureBand = ({ feature }: { feature: Feature }) => (
  <Band id={feature.id} labelledBy={`${feature.id}-title`} tone={feature.tone}>
    <div className="nav:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] grid items-end gap-x-14 gap-y-6">
      <h2 className="site-title text-balance" id={`${feature.id}-title`}>
        {feature.title}
      </h2>
      <p className="site-lead font-[450] text-pretty text-[var(--site-soft)]">
        {feature.lead}
      </p>
    </div>
    <div className="text-foreground mt-14 max-sm:mt-9">{feature.visual}</div>
    <ul className="mt-12 grid gap-x-10 gap-y-7 sm:grid-cols-3">
      {feature.points.map(({ body, title }) => (
        <li
          className="border-t-[1.5px] border-[var(--site-text)] pt-4"
          key={title}
        >
          <h3 className="text-xl font-semibold tracking-[-0.022em]">{title}</h3>
          <p className="mt-1.5 text-[17px] leading-[1.5] text-[var(--site-soft)]">
            {body}
          </p>
        </li>
      ))}
    </ul>
  </Band>
);

const MORE: readonly { body: string; id: MarkId; title: string }[] = [
  {
    id: "handoff",
    title: "Plans you can read",
    body: "Each thread starts with a checklist, and you watch the steps get ticked off.",
  },
  {
    id: "research",
    title: "Memory",
    body: "It keeps notes about your code and lessons from threads that went wrong. Read, edit or delete any of them.",
  },
  {
    id: "docs",
    title: "Skills it writes itself",
    body: "When a routine works, the orchestrator saves the steps and uses them next time.",
  },
  {
    id: "scheduler",
    title: "Routines",
    body: "Weekly dependency updates, Monday reports. Pick a time and the thread starts by itself.",
  },
  {
    id: "security",
    title: "Four levels of trust",
    body: "Plan only, Ask first, Edit freely, Never ask. Set it per thread and change it any time.",
  },
  {
    id: "support",
    title: "Inbox",
    body: "Approvals, mentions, review requests and failures, for you and nobody else.",
  },
  {
    id: "infra",
    title: "Tools",
    body: "Connect Linear, Sentry, Notion and more, so agents can look things up instead of guessing.",
  },
  {
    id: "architect",
    title: "Handoff over MCP",
    body: "Your own agents can open threads and read results with the same tools the orchestrator uses.",
  },
  {
    id: "triage",
    title: "Workspaces",
    body: "Invite people and decide who can hand off work, approve changes and edit settings.",
  },
];

export const FeaturesPage = () => (
  <PublicShell>
    <PageIntro
      figure={<Character id="fixer" state="working" />}
      lead="Handoff is a board for work you give to coding agents. Here is what it does once you press Enter."
      title="Everything a good crew needs."
    />
    {FEATURES.map((feature) => (
      <FeatureBand feature={feature} key={feature.id} />
    ))}
    <Band labelledBy="more-title" tone="ink">
      <h2 className="site-title text-balance" id="more-title">
        And the small things.
      </h2>
      <ul className="nav:grid-cols-3 mt-14 grid gap-x-10 gap-y-14 max-sm:mt-10 sm:grid-cols-2">
        {MORE.map(({ body, id, title }) => (
          <li key={title}>
            <div className={cn("w-24 max-sm:w-20")}>
              <Character id={id} />
            </div>
            <h3 className="site-heading mt-6 text-balance">{title}</h3>
            <p className="mt-2.5 text-[17px] leading-[1.5] text-[var(--site-soft)]">
              {body}
            </p>
          </li>
        ))}
      </ul>
    </Band>
    <Closing />
  </PublicShell>
);
