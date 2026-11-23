import type { LucideIcon } from "lucide-react";
import {
  CommandIcon,
  CpuIcon,
  GitPullRequestIcon,
  PlugIcon,
  SquareTerminalIcon,
  UsersIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { harnessList } from "#/components/landing/landing-data.ts";
import { Section, SectionHeader } from "#/components/landing/section.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";

interface Detail {
  body: ReactNode;
  icon: LucideIcon;
  title: string;
}

const DETAILS: Detail[] = [
  {
    icon: GitPullRequestIcon,
    title: "Review on GitHub",
    body: "No second diff viewer to learn. Pull requests open on GitHub and link back to their thread.",
  },
  {
    icon: SquareTerminalIcon,
    title: "Sandboxed sessions",
    body: "Every agent runs in its own container. Open any session to watch its terminal live.",
  },
  {
    icon: CpuIcon,
    title: "Your harnesses",
    body: `Connect ${harnessList("or")} once. Each agent role picks the one it runs on.`,
  },
  {
    icon: PlugIcon,
    title: "Scoped MCPs",
    body: "Grant MCP servers to the roles that need them, not to every agent.",
  },
  {
    icon: UsersIcon,
    title: "Your team, too",
    body: "Invite people to the workspace with roles and permissions. Threads show who asked and who is working.",
  },
  {
    icon: CommandIcon,
    title: "Keyboard first",
    body: (
      <>
        <Kbd>⌘K</Kbd> for everything, <Kbd>C</Kbd> for a new thread,{" "}
        <Kbd>G</Kbd> then a key to jump anywhere.
      </>
    ),
  },
];

export const DetailsSection = () => (
  <Section id="details" labelledBy="details-title">
    <SectionHeader
      eyebrow="Details"
      id="details-title"
      title="The rest of the workspace."
    />
    <ul className="wide:grid-cols-3 mt-10 grid gap-3 max-sm:mt-8 sm:grid-cols-2">
      {DETAILS.map((detail) => (
        <li
          className="bg-card flex flex-col gap-1.5 rounded-xl border p-4"
          key={detail.title}
        >
          <detail.icon
            aria-hidden="true"
            className="text-fg-3 size-4"
            strokeWidth={1.8}
          />
          <h3 className="mt-1.5 text-base font-semibold">{detail.title}</h3>
          <p className="text-fg-2 text-sm leading-[1.5] text-pretty">
            {detail.body}
          </p>
        </li>
      ))}
    </ul>
  </Section>
);
