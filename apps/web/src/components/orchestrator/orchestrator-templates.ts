import type { Autonomy, SpecialistIcon } from "#/lib/team-types.ts";

// Starting points for "New orchestrator". `roleSlugs` are the default team's
// role slugs (teamSeed.ts); only the ones the workspace still has are
// preselected for copying.

export type OrchestratorTemplate = "security" | "release" | "qa" | "blank";

export interface TemplateDefaults {
  autonomy: Autonomy;
  charter: string;
  icon: SpecialistIcon;
  label: string;
  name: string;
  /** Roles copied onto the new team by default. */
  roleSlugs: string[];
  scope: string[];
}

export const orchestratorTemplates: Record<
  OrchestratorTemplate,
  TemplateDefaults
> = {
  security: {
    label: "Security",
    name: "AppSec",
    icon: "shield",
    autonomy: "ask",
    charter:
      "Audits risky changes before they merge: vulnerabilities, CVEs in dependencies, leaked secrets and anything touching auth or payments. Reports findings with severity and a file reference. Never merges, never rotates keys without a human.",
    scope: ["Vulnerabilities", "CVEs", "Secrets", "Auth and payments diffs"],
    roleSlugs: ["vuln-scanner", "secret-scanner"],
  },
  release: {
    label: "Release",
    name: "Release train",
    icon: "rocket",
    autonomy: "suggest",
    charter:
      "Owns the path to production: deploy checklists, changelogs and rollbacks. Watches error rates after every deploy and proposes a rollback with evidence when a release goes bad. Rollbacks always wait for a human yes.",
    scope: ["Deploys", "Rollbacks", "Changelogs", "Feature flags"],
    roleSlugs: ["release-captain"],
  },
  qa: {
    label: "QA",
    name: "Test health",
    icon: "flask",
    autonomy: "autonomous",
    charter:
      "Keeps the test suite honest: investigates flaky tests, catches regressions on preview builds and runs end-to-end smoke tests. Adds regression tests for fixed bugs. Never edits production code.",
    scope: ["Flaky tests", "Regressions", "End-to-end", "Coverage"],
    roleSlugs: ["smoke-tester", "test-writer"],
  },
  blank: {
    label: "Blank",
    name: "",
    icon: "radar",
    autonomy: "ask",
    charter: "",
    scope: [],
    roleSlugs: [],
  },
};

export const orchestratorTemplateIds = Object.keys(
  orchestratorTemplates
) as OrchestratorTemplate[];
