// MOCK: GitHub repositories connected to the Acme workspace. Each repo has a
// sandbox image that worker sessions boot from, a setup script and secrets.
// Nothing here talks to Convex; the page keeps edits in local state.

export type SetupStatus = "ready" | "building" | "needs-setup";
export type SandboxSize = "small" | "medium" | "large";

export interface RepoSecret {
  /** Last four characters, shown after the mask. */
  hint: string;
  name: string;
  updated: string;
}

export interface AgentPullRequest {
  author: string;
  number: number;
  state: "open" | "merged" | "draft";
  title: string;
  when: string;
}

export interface Repository {
  activeSessions: number;
  /** Agent role ids allowed to run sessions here. */
  allowedRoles: string[];
  defaultBranch: string;
  description: string;
  id: string;
  imageBuilt: string | null;
  installCommand: string;
  language: string;
  lastAgentPr: AgentPullRequest | null;
  name: string;
  openThreads: number;
  sandboxSize: SandboxSize;
  secrets: RepoSecret[];
  setupStatus: SetupStatus;
  testCommand: string;
}

export const setupStatusInfo: Record<
  SetupStatus,
  { label: string; variant: "green" | "amber" | "red" }
> = {
  ready: { label: "Sandbox ready", variant: "green" },
  building: { label: "Building image", variant: "amber" },
  "needs-setup": { label: "Needs setup", variant: "red" },
};

export const sandboxSizeInfo: Record<
  SandboxSize,
  { label: string; spec: string }
> = {
  small: { label: "Small", spec: "2 vCPU · 4 GB" },
  medium: { label: "Medium", spec: "4 vCPU · 16 GB" },
  large: { label: "Large", spec: "8 vCPU · 32 GB" },
};

export const sandboxSizes = Object.keys(sandboxSizeInfo) as SandboxSize[];

export const repositories: Repository[] = [
  {
    id: "storefront",
    name: "acme/storefront",
    description: "Next.js storefront, checkout and account pages.",
    defaultBranch: "main",
    language: "TypeScript",
    openThreads: 6,
    activeSessions: 2,
    setupStatus: "ready",
    imageBuilt: "2h ago",
    sandboxSize: "medium",
    installCommand: "pnpm install --frozen-lockfile",
    testCommand: "pnpm test && pnpm typecheck",
    lastAgentPr: {
      number: 1482,
      title: "Guard null cart total in checkout handler",
      author: "Fixer",
      state: "open",
      when: "14m ago",
    },
    secrets: [
      { name: "STRIPE_TEST_KEY", hint: "9f2a", updated: "Oct 28" },
      { name: "NEXT_PUBLIC_POSTHOG_KEY", hint: "c41d", updated: "Sep 3" },
      { name: "DATABASE_URL", hint: "5432", updated: "Nov 2" },
    ],
    allowedRoles: ["investigator", "fixer", "reviewer", "test-writer"],
  },
  {
    id: "api",
    name: "acme/api",
    description: "Go services behind api.acme.dev: orders, payments, auth.",
    defaultBranch: "main",
    language: "Go",
    openThreads: 3,
    activeSessions: 1,
    setupStatus: "building",
    imageBuilt: null,
    sandboxSize: "large",
    installCommand: "go mod download",
    testCommand: "go test ./... -race",
    lastAgentPr: {
      number: 905,
      title: "Retry idempotent payment captures on 502",
      author: "Fixer",
      state: "merged",
      when: "yesterday",
    },
    secrets: [
      { name: "POSTGRES_DSN", hint: "e7b0", updated: "Nov 11" },
      { name: "REDIS_URL", hint: "6379", updated: "Aug 19" },
    ],
    allowedRoles: ["investigator", "fixer", "reviewer"],
  },
  {
    id: "data-pipeline",
    name: "acme/data-pipeline",
    description: "Python ETL jobs that load events into ClickHouse.",
    defaultBranch: "develop",
    language: "Python",
    openThreads: 2,
    activeSessions: 0,
    setupStatus: "ready",
    imageBuilt: "3d ago",
    sandboxSize: "medium",
    installCommand: "uv sync",
    testCommand: "uv run pytest -q",
    lastAgentPr: {
      number: 211,
      title: "Backfill missing checkout_started events for Nov 18",
      author: "Analyst",
      state: "draft",
      when: "3d ago",
    },
    secrets: [
      { name: "CLICKHOUSE_PASSWORD", hint: "a19c", updated: "Oct 2" },
      { name: "S3_ACCESS_KEY", hint: "QX7M", updated: "Jul 30" },
    ],
    allowedRoles: ["investigator", "analyst", "reviewer"],
  },
  {
    id: "edge-worker",
    name: "acme/edge-worker",
    description: "Rust worker that handles image resizing at the edge.",
    defaultBranch: "main",
    language: "Rust",
    openThreads: 0,
    activeSessions: 0,
    setupStatus: "needs-setup",
    imageBuilt: null,
    sandboxSize: "small",
    installCommand: "",
    testCommand: "",
    lastAgentPr: null,
    secrets: [],
    allowedRoles: [],
  },
];

export interface GithubRepo {
  language: string;
  name: string;
  updated: string;
}

/** Repos on GitHub that are not connected yet (connect dialog). */
export const availableGithubRepos: GithubRepo[] = [
  { name: "acme/mobile-app", language: "TypeScript", updated: "2h ago" },
  { name: "acme/infra", language: "HCL", updated: "1d ago" },
  { name: "acme/design-tokens", language: "TypeScript", updated: "5d ago" },
  { name: "acme/ml-ranking", language: "Python", updated: "2w ago" },
];
