import type { IntegrationToolSummary } from "#/lib/integration-types.ts";

// GENERATED from the MCP tool research (lastVerified 2026-11-20); do not
// edit by hand. Small on purpose: it ships with the catalog on the main page.
// The full tool lists live in integration-tools.data.json, loaded lazily.

export const integrationToolSummary: Readonly<
  Record<string, IntegrationToolSummary>
> = {
  github: {
    toolCount: 45,
    readOnlyCount: 27,
    sampleTools: [
      {
        name: "search_issues",
        readOnly: true,
      },
      {
        name: "search_pull_requests",
        readOnly: true,
      },
      {
        name: "search_code",
        readOnly: true,
      },
      {
        name: "add_issue_comment",
        readOnly: false,
      },
    ],
  },
  sentry: {
    toolCount: 75,
    readOnlyCount: 50,
    sampleTools: [
      {
        name: "search_agent_conversations",
        readOnly: true,
      },
      {
        name: "search_attributes",
        readOnly: true,
      },
      {
        name: "search_docs",
        readOnly: true,
      },
      {
        name: "add_issue_note",
        readOnly: false,
      },
    ],
  },
  posthog: {
    toolCount: 2,
    readOnlyCount: 1,
    sampleTools: [
      {
        name: "exec",
        readOnly: false,
      },
      {
        name: "render-ui",
        readOnly: true,
      },
    ],
  },
  linear: {
    toolCount: 84,
    readOnlyCount: 44,
    sampleTools: [
      {
        name: "search_documentation",
        readOnly: true,
      },
      {
        name: "list_agent_skills",
        readOnly: true,
      },
      {
        name: "list_comments",
        readOnly: true,
      },
      {
        name: "create_attachment",
        readOnly: false,
      },
    ],
  },
  notion: {
    toolCount: 71,
    readOnlyCount: 39,
    sampleTools: [
      {
        name: "notion-ai-search",
        readOnly: true,
      },
      {
        name: "notion-connector-search",
        readOnly: true,
      },
      {
        name: "notion-memory-search",
        readOnly: true,
      },
      {
        name: "notion-calendar-cancel-events",
        readOnly: false,
      },
    ],
  },
};
