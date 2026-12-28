import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";
import { TEAM_TEMPLATES } from "@handoff/backend/convex/teamTemplateModel";
import type { SpecialistIcon } from "#/lib/team-types.ts";

// Starting points for "New orchestrator": the job-based starter teams
// (backend teamTemplateModel.ts) plus Blank. `roleSlugs` are the starter
// team's agents; only the ones the workspace already has are preselected
// for copying. ("New team" in components/team-create/ creates the agents
// too.)

type JobTemplate = Exclude<TeamTemplateId, "software">;
export type OrchestratorTemplate = JobTemplate | "blank";

export interface TemplateDefaults {
  charter: string;
  icon: SpecialistIcon;
  label: string;
  name: string;
  /** Roles copied onto the new team by default. */
  roleSlugs: string[];
  scope: string[];
}

/** Short labels for the "Start from" toggle. */
const SHORT_LABELS: Readonly<Record<JobTemplate, string>> = {
  support: "Support",
  marketing: "Marketing",
  sales: "Sales",
  operations: "Operations",
  finance: "Finance",
  research: "Research",
  video: "Video",
};

const ICONS: Readonly<Record<JobTemplate, SpecialistIcon>> = {
  support: "radar",
  marketing: "rocket",
  sales: "radar",
  operations: "wrench",
  finance: "database",
  research: "flask",
  video: "rocket",
};

const JOB_TEMPLATES = Object.keys(SHORT_LABELS) as JobTemplate[];

const fromStarter = (id: JobTemplate): TemplateDefaults => {
  const template = TEAM_TEMPLATES[id];
  return {
    label: SHORT_LABELS[id],
    name: template.label,
    icon: ICONS[id],
    charter: template.lead.charter,
    scope: template.lead.scope,
    roleSlugs: template.roles.map((role) => role.slug),
  };
};

export const orchestratorTemplates: Record<
  OrchestratorTemplate,
  TemplateDefaults
> = {
  ...(Object.fromEntries(
    JOB_TEMPLATES.map((id) => [id, fromStarter(id)])
  ) as Record<JobTemplate, TemplateDefaults>),
  blank: {
    label: "Blank",
    name: "",
    icon: "radar",
    charter: "",
    scope: [],
    roleSlugs: [],
  },
};

export const orchestratorTemplateIds: OrchestratorTemplate[] = [
  ...JOB_TEMPLATES,
  "blank",
];
