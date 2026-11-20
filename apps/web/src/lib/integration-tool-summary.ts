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
  gitlab: {
    toolCount: 56,
    readOnlyCount: 39,
    sampleTools: [
      {
        name: "search",
        readOnly: true,
      },
      {
        name: "search_labels",
        readOnly: true,
      },
      {
        name: "semantic_search",
        readOnly: true,
      },
      {
        name: "save_project",
        readOnly: false,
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
  slack: {
    toolCount: 27,
    readOnlyCount: 14,
    sampleTools: [
      {
        name: "slack_search_public",
        readOnly: true,
      },
      {
        name: "slack_search_public_and_private",
        readOnly: true,
      },
      {
        name: "slack_search_channels",
        readOnly: true,
      },
      {
        name: "slack_send_message",
        readOnly: false,
      },
    ],
  },
  jira: {
    toolCount: 58,
    readOnlyCount: 32,
    sampleTools: [
      {
        name: "searchJiraIssuesUsingJql",
        readOnly: true,
      },
      {
        name: "listJiraProjects",
        readOnly: true,
      },
      {
        name: "listJiraProjectIssueTypesMetadata",
        readOnly: true,
      },
      {
        name: "executeWrite",
        readOnly: false,
      },
    ],
  },
  confluence: {
    toolCount: 67,
    readOnlyCount: 27,
    sampleTools: [
      {
        name: "searchConfluence",
        readOnly: true,
      },
      {
        name: "listConfluenceContent",
        readOnly: true,
      },
      {
        name: "listConfluenceSpaces",
        readOnly: true,
      },
      {
        name: "createConfluenceContent",
        readOnly: false,
      },
    ],
  },
  discord: {
    toolCount: null,
    readOnlyCount: 0,
    sampleTools: [],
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
  figma: {
    toolCount: 44,
    readOnlyCount: 25,
    sampleTools: [
      {
        name: "search_design_system",
        readOnly: true,
      },
      {
        name: "list_file_shaders",
        readOnly: true,
      },
      {
        name: "list_generative_plugins",
        readOnly: true,
      },
      {
        name: "add_code_connect_map",
        readOnly: false,
      },
    ],
  },
  vercel: {
    toolCount: 254,
    readOnlyCount: 157,
    sampleTools: [
      {
        name: "search_vercel_documentation",
        readOnly: true,
      },
      {
        name: "search_domains",
        readOnly: true,
      },
      {
        name: "search_repo",
        readOnly: true,
      },
      {
        name: "buy_domain",
        readOnly: false,
      },
    ],
  },
  netlify: {
    toolCount: 31,
    readOnlyCount: 21,
    sampleTools: [
      {
        name: "netlify-user-get-user",
        readOnly: true,
      },
      {
        name: "netlify-project-get-projects",
        readOnly: true,
      },
      {
        name: "netlify-project-get-project",
        readOnly: true,
      },
      {
        name: "netlify-project-create-new-project",
        readOnly: false,
      },
    ],
  },
  supabase: {
    toolCount: 41,
    readOnlyCount: 23,
    sampleTools: [
      {
        name: "search_docs",
        readOnly: true,
      },
      {
        name: "query_logs",
        readOnly: true,
      },
      {
        name: "list_projects",
        readOnly: true,
      },
      {
        name: "create_project",
        readOnly: false,
      },
    ],
  },
  cloudflare: {
    toolCount: 47,
    readOnlyCount: 32,
    sampleTools: [
      {
        name: "search",
        readOnly: true,
      },
      {
        name: "search_cloudflare_documentation",
        readOnly: true,
      },
      {
        name: "query_worker_observability",
        readOnly: true,
      },
      {
        name: "execute",
        readOnly: false,
      },
    ],
  },
  stripe: {
    toolCount: 15,
    readOnlyCount: 8,
    sampleTools: [
      {
        name: "stripe_api_search",
        readOnly: true,
      },
      {
        name: "search_stripe_documentation",
        readOnly: true,
      },
      {
        name: "get_stripe_account_info",
        readOnly: true,
      },
      {
        name: "stripe_api_write",
        readOnly: false,
      },
    ],
  },
  neon: {
    toolCount: 173,
    readOnlyCount: 75,
    sampleTools: [
      {
        name: "search",
        readOnly: true,
      },
      {
        name: "search_docs",
        readOnly: true,
      },
      {
        name: "query_logs",
        readOnly: true,
      },
      {
        name: "create_project",
        readOnly: false,
      },
    ],
  },
  datadog: {
    toolCount: 425,
    readOnlyCount: 290,
    sampleTools: [
      {
        name: "search_datadog_events",
        readOnly: true,
      },
      {
        name: "search_datadog_monitors",
        readOnly: true,
      },
      {
        name: "search_datadog_dashboards",
        readOnly: true,
      },
      {
        name: "delete_datadog_notebook",
        readOnly: false,
      },
    ],
  },
  grafana: {
    toolCount: 128,
    readOnlyCount: 102,
    sampleTools: [
      {
        name: "search_dashboards",
        readOnly: true,
      },
      {
        name: "search_folders",
        readOnly: true,
      },
      {
        name: "search_xray_traces",
        readOnly: true,
      },
      {
        name: "update_dashboard",
        readOnly: false,
      },
    ],
  },
  pagerduty: {
    toolCount: 103,
    readOnlyCount: 63,
    sampleTools: [
      {
        name: "list_alert_grouping_settings",
        readOnly: true,
      },
      {
        name: "list_alerts_from_incident",
        readOnly: true,
      },
      {
        name: "list_change_events",
        readOnly: true,
      },
      {
        name: "create_alert_grouping_setting",
        readOnly: false,
      },
    ],
  },
  "google-drive": {
    toolCount: 8,
    readOnlyCount: 6,
    sampleTools: [
      {
        name: "search_files",
        readOnly: true,
      },
      {
        name: "list_recent_files",
        readOnly: true,
      },
      {
        name: "get_file_metadata",
        readOnly: true,
      },
      {
        name: "copy_file",
        readOnly: false,
      },
    ],
  },
  gmail: {
    toolCount: 10,
    readOnlyCount: 5,
    sampleTools: [
      {
        name: "search_threads",
        readOnly: true,
      },
      {
        name: "list_drafts",
        readOnly: true,
      },
      {
        name: "list_labels",
        readOnly: true,
      },
      {
        name: "create_draft",
        readOnly: false,
      },
    ],
  },
  "google-calendar": {
    toolCount: 9,
    readOnlyCount: 5,
    sampleTools: [
      {
        name: "search_events",
        readOnly: true,
      },
      {
        name: "list_calendars",
        readOnly: true,
      },
      {
        name: "list_events",
        readOnly: true,
      },
      {
        name: "create_event",
        readOnly: false,
      },
    ],
  },
  asana: {
    toolCount: 44,
    readOnlyCount: 26,
    sampleTools: [
      {
        name: "search_objects",
        readOnly: true,
      },
      {
        name: "search_tasks",
        readOnly: true,
      },
      {
        name: "search_records",
        readOnly: true,
      },
      {
        name: "create_tasks",
        readOnly: false,
      },
    ],
  },
  hubspot: {
    toolCount: 36,
    readOnlyCount: 22,
    sampleTools: [
      {
        name: "search_crm_objects",
        readOnly: true,
      },
      {
        name: "search_properties",
        readOnly: true,
      },
      {
        name: "search_owners",
        readOnly: true,
      },
      {
        name: "manage_crm_objects",
        readOnly: false,
      },
    ],
  },
  intercom: {
    toolCount: 21,
    readOnlyCount: 14,
    sampleTools: [
      {
        name: "search",
        readOnly: true,
      },
      {
        name: "search_conversations",
        readOnly: true,
      },
      {
        name: "search_contacts",
        readOnly: true,
      },
      {
        name: "create_article",
        readOnly: false,
      },
    ],
  },
  zendesk: {
    toolCount: null,
    readOnlyCount: 0,
    sampleTools: [],
  },
  airtable: {
    toolCount: null,
    readOnlyCount: 0,
    sampleTools: [],
  },
  postgres: {
    toolCount: 1,
    readOnlyCount: 1,
    sampleTools: [
      {
        name: "query",
        readOnly: true,
      },
    ],
  },
  mongodb: {
    toolCount: 53,
    readOnlyCount: 31,
    sampleTools: [
      {
        name: "search-knowledge",
        readOnly: true,
      },
      {
        name: "list-collections",
        readOnly: true,
      },
      {
        name: "list-connections",
        readOnly: true,
      },
      {
        name: "create-collection",
        readOnly: false,
      },
    ],
  },
  redis: {
    toolCount: 53,
    readOnlyCount: 24,
    sampleTools: [
      {
        name: "vector_search_hash",
        readOnly: true,
      },
      {
        name: "hybrid_search",
        readOnly: true,
      },
      {
        name: "search_redis_documents",
        readOnly: true,
      },
      {
        name: "set",
        readOnly: false,
      },
    ],
  },
  aws: {
    toolCount: 3,
    readOnlyCount: 2,
    sampleTools: [
      {
        name: "get_execution_plan",
        readOnly: true,
      },
      {
        name: "call_aws",
        readOnly: false,
      },
      {
        name: "suggest_aws_commands",
        readOnly: true,
      },
    ],
  },
  docker: {
    toolCount: 11,
    readOnlyCount: 9,
    sampleTools: [
      {
        name: "search",
        readOnly: true,
      },
      {
        name: "list_repositories_by_namespace",
        readOnly: true,
      },
      {
        name: "list_repository_tags",
        readOnly: true,
      },
      {
        name: "create_repository",
        readOnly: false,
      },
    ],
  },
  playwright: {
    toolCount: 25,
    readOnlyCount: 6,
    sampleTools: [
      {
        name: "browser_find",
        readOnly: true,
      },
      {
        name: "browser_snapshot",
        readOnly: true,
      },
      {
        name: "browser_click",
        readOnly: false,
      },
      {
        name: "browser_close",
        readOnly: false,
      },
    ],
  },
  context7: {
    toolCount: 2,
    readOnlyCount: 2,
    sampleTools: [
      {
        name: "query-docs",
        readOnly: true,
      },
      {
        name: "resolve-library-id",
        readOnly: true,
      },
    ],
  },
  fetch: {
    toolCount: 1,
    readOnlyCount: 1,
    sampleTools: [
      {
        name: "fetch",
        readOnly: true,
      },
    ],
  },
};
