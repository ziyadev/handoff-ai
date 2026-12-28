import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";
import { TEAM_TEMPLATES } from "@handoff/backend/convex/teamTemplateModel";
import {
  AiSearchIcon,
  CheckListIcon,
  CustomerSupportIcon,
  Megaphone01Icon,
  PieChartIcon,
  SourceCodeIcon,
  UserSearch01Icon,
  Video01Icon,
} from "@hugeicons/core-free-icons";
import type { AppIcon } from "#/components/ui/icon.tsx";

// Starter teams per kind of work (backend teamTemplateModel.ts): the cards
// onboarding offers and the Home suggestions that follow the pick.

export const TEMPLATE_ICONS: Readonly<Record<TeamTemplateId, AppIcon>> = {
  support: CustomerSupportIcon,
  marketing: Megaphone01Icon,
  sales: UserSearch01Icon,
  operations: CheckListIcon,
  finance: PieChartIcon,
  research: AiSearchIcon,
  video: Video01Icon,
  software: SourceCodeIcon,
};

/** The default seed's coding agents (teamSeed.ts), the software team's. */
const SOFTWARE_AGENTS = ["Investigator", "Fixer", "Reviewer"] as const;

/** The agents a template sets up, by name. */
export const templateAgentNames = (id: TeamTemplateId): readonly string[] =>
  id === "software"
    ? SOFTWARE_AGENTS
    : TEAM_TEMPLATES[id].roles.map((role) => role.name);

/** "A, B and C". */
export const listNames = (names: readonly string[]): string => {
  if (names.length <= 1) {
    return names.join("");
  }
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};
