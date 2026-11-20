import { integrationToolSummary } from "#/lib/integration-tool-summary.ts";
import type {
  IntegrationCollection,
  IntegrationDefinition,
  IntegrationToolSummary,
} from "#/lib/integration-types.ts";

// Static integration (MCP server) catalog: remote servers that agents reach
// over streamable HTTP with OAuth. Server URLs, auth and tool counts follow the
// vendors' published docs (see integration-tools.data.json, lastVerified
// 2026-11-20); dates and copy are illustrative. The backend keeps its own
// provider config (packages/backend/convex/integrationProviders.ts).

type Entry = Omit<
  IntegrationDefinition,
  | "availability"
  | "official"
  | "privacyUrl"
  | "supportUrl"
  | keyof IntegrationToolSummary
> &
  Partial<
    Pick<
      IntegrationDefinition,
      "availability" | "official" | "privacyUrl" | "supportUrl"
    >
  >;

const UNPUBLISHED: IntegrationToolSummary = {
  toolCount: null,
  readOnlyCount: 0,
  sampleTools: [],
};

const define = (entry: Entry): IntegrationDefinition => ({
  ...(integrationToolSummary[entry.id] ?? UNPUBLISHED),
  availability: "available",
  official: true,
  supportUrl: `${entry.vendorUrl}/support`,
  privacyUrl: `${entry.vendorUrl}/privacy`,
  ...entry,
});

export const integrationDefinitions: readonly IntegrationDefinition[] = [
  define({
    id: "sentry",
    brandColor: "#362D59",
    icon: "sentry",
    name: "Sentry",
    vendor: "Sentry",
    vendorUrl: "https://sentry.io",
    tagline: "Errors, traces and releases, straight into the thread.",
    description:
      "Search issues, read stack traces and ask Seer for a root cause before the agent writes a fix.",
    overview:
      "The Sentry server gives agents read access to the issues, events and releases in your organization. Agents can pull the full stack trace and breadcrumbs for an issue, check which release introduced it, and ask Seer for a root-cause analysis, so a fix starts from evidence instead of a guess.",
    categories: ["observability", "dev-tools"],
    auth: "oauth",
    serverUrl: "https://mcp.sentry.dev/mcp",
    docsUrl: "https://docs.sentry.io/product/sentry-mcp/",
    addedAt: "2025-06-12",
    featured: true,
    prompt: "Why is checkout throwing TypeError since the last release?",
    access: [
      "Read issues, events and stack traces",
      "Read projects, releases and teams",
      "Update issue status and assignee",
      "Start Seer root-cause analysis",
    ],
  }),
  define({
    id: "posthog",
    brandColor: "#F54E00",
    icon: "posthog",
    name: "PostHog",
    vendor: "PostHog",
    vendorUrl: "https://posthog.com",
    tagline: "Product analytics, flags and errors for your agents.",
    description:
      "Run HogQL queries, read insights and manage feature flags without leaving the thread.",
    overview:
      "PostHog's server exposes analytics, feature flags and error tracking. Agents can answer product questions with HogQL, look up how a flag is rolled out before touching the code behind it, and pull error details to reproduce a bug.",
    categories: ["observability", "data"],
    auth: "oauth",
    serverUrl: "https://mcp.posthog.com/mcp",
    docsUrl: "https://posthog.com/docs/model-context-protocol",
    addedAt: "2025-07-02",
    featured: true,
    prompt: "How many people used the new export button last week?",
    access: [
      "Run read-only HogQL queries",
      "Read insights, dashboards and errors",
      "Create and update feature flags",
    ],
  }),
  define({
    id: "github",
    brandColor: "#24292F",
    icon: "github",
    name: "GitHub",
    vendor: "GitHub",
    vendorUrl: "https://github.com",
    tagline: "Repositories, issues and pull requests.",
    description:
      "Read code, triage issues and open pull requests across the repositories you choose.",
    overview:
      "GitHub's official remote server lets agents browse repositories, search code, read and comment on issues, and open pull requests. Access follows the GitHub account you sign in with, so agents only see what you can see.",
    categories: ["dev-tools"],
    auth: "oauth",
    serverUrl: "https://api.githubcopilot.com/mcp/",
    docsUrl: "https://github.com/github/github-mcp-server",
    addedAt: "2025-04-04",
    featured: true,
    prompt: "Summarize open PRs on acme/web that are waiting on review.",
    access: [
      "Read repositories, code and commits",
      "Read and write issues and comments",
      "Open and update pull requests",
      "Read workflow runs and checks",
    ],
  }),
  define({
    id: "linear",
    brandColor: "#5E6AD2",
    icon: "linear",
    name: "Linear",
    vendor: "Linear",
    vendorUrl: "https://linear.app",
    tagline: "Issues, projects and cycles from Linear.",
    description:
      "Find, create and update issues, read project context and leave comments as work progresses.",
    overview:
      "Linear's remote server gives agents the same view of issues, projects and cycles your team has. Agents can pick up the context behind a ticket, file follow-ups they discover and keep status in sync as a thread moves along.",
    categories: ["project-management"],
    auth: "oauth",
    serverUrl: "https://mcp.linear.app/mcp",
    docsUrl: "https://linear.app/docs/mcp",
    addedAt: "2025-05-01",
    featured: true,
    prompt: "What's left in the current cycle for the Web team?",
    access: [
      "Read issues, projects, cycles and teams",
      "Create and update issues",
      "Comment on issues",
    ],
  }),
  define({
    id: "notion",
    brandColor: "#191919",
    icon: "notion",
    name: "Notion",
    vendor: "Notion",
    vendorUrl: "https://www.notion.so",
    tagline: "Docs, wikis and databases from your workspace.",
    description:
      "Search and read pages, update databases and write docs your team actually keeps.",
    overview:
      "Notion's hosted server gives agents search across your workspace plus page and database editing. Agents can read the spec before starting, and write up what they changed in the right place when they finish.",
    categories: ["productivity"],
    auth: "oauth",
    serverUrl: "https://mcp.notion.com/mcp",
    docsUrl: "https://developers.notion.com/docs/mcp",
    addedAt: "2025-07-16",
    featured: true,
    prompt: "Pull the acceptance criteria from the Billing v2 spec.",
    access: [
      "Search pages and databases you share",
      "Create and update pages",
      "Read and add comments",
    ],
  }),
  define({
    id: "clickhouse",
    brandColor: "#FAFF69",
    icon: "clickhouse",
    name: "ClickHouse",
    vendor: "ClickHouse",
    vendorUrl: "https://clickhouse.com",
    tagline: "Query your ClickHouse Cloud services in plain English.",
    description:
      "List databases and tables, inspect schemas and run read-only SQL against ClickHouse Cloud.",
    overview:
      "ClickHouse's remote server (beta) connects agents to the services in your ClickHouse Cloud organization. Agents can explore schemas and run read-only queries to answer data questions or check what a change did to production metrics.",
    categories: ["data"],
    auth: "oauth",
    serverUrl: "https://mcp.clickhouse.cloud/mcp",
    docsUrl: "https://clickhouse.com/docs/use-cases/AI/MCP/remote_mcp",
    addedAt: "2026-11-20",
    prompt: "Which tables grew the most in the analytics service this week?",
    access: [
      "Read organizations, services and databases",
      "Read table schemas",
      "Run read-only SQL queries",
    ],
  }),
];

// Hero palettes are deep, desaturated-rich washes keyed to each collection's
// lead brands. They are data so the hero stays free of per-slide classNames.
export const integrationCollections: readonly IntegrationCollection[] = [
  {
    id: "observability",
    eyebrow: "Observability",
    title: "Ship with fewer bugs",
    subtitle:
      "Give agents your errors, traces and analytics so every fix starts from evidence.",
    theme: {
      base: ["#1F1530", "#3A2150"],
      blobs: ["#7A4FB0", "#B0507E", "#4A3C96"],
      glow: "#C7A6FF",
    },
    integrationIds: ["sentry", "posthog", "github"],
  },
  {
    id: "plan",
    eyebrow: "Plan & track",
    title: "Keep the plan and the work in sync",
    subtitle:
      "Agents pick up context from the ticket and update it as the thread moves.",
    theme: {
      base: ["#161A3C", "#28306A"],
      blobs: ["#6672D6", "#9187E0", "#3550A8"],
      glow: "#B4BCFF",
    },
    integrationIds: ["linear", "notion", "github"],
  },
  {
    id: "data",
    eyebrow: "Data",
    title: "Ask your data in plain English",
    subtitle:
      "Query warehouses and analytics safely, with read-only access by default.",
    theme: {
      base: ["#0C231E", "#123A30"],
      blobs: ["#2C8C6A", "#3BA585", "#1C5A5C"],
      glow: "#8EF0C8",
    },
    integrationIds: ["clickhouse", "posthog", "sentry"],
  },
];

export const getIntegrationDefinition = (id: string) =>
  integrationDefinitions.find((definition) => definition.id === id);
