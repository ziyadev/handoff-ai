import { IS_DESKTOP } from "#/lib/desktop.ts";
import type {
  HarnessAuthMethod,
  HarnessDefinition,
  HarnessFeatureId,
  HarnessPermission,
} from "#/lib/harness-types.ts";
import { DESKTOP_ONLY_HARNESS_IDS } from "#/lib/harness-types.ts";
import type { ModelOption } from "#/lib/models.ts";
import { getModelsForHarness } from "#/lib/models.ts";

// Static harness catalog. Auth methods and packages were checked on
// 2026-11-20 against the AI SDK docs: https://ai-sdk.dev/v7/providers/ai-sdk-harnesses
// (harness adapters) and https://ai-sdk.dev/providers/community-providers
// (Claude Code, OpenCode providers). This file can move to the backend as-is;
// the UI reads it through harnesses.ts.
//
// Single-token model (docs/harness-auth-plan.md): Claude, GitHub Copilot and
// Cursor connect once with one static token each (stored encrypted, injected
// into every task container). Only those three are listed as available, plus
// OpenCode as coming soon; Codex, Antigravity and Gemini CLI run only in the
// desktop app (on the computer's logins) and aren't listed elsewhere. UI copy says "Claude" / "Claude Agent", not "Claude Code".

const claude = getModelsForHarness("claude-code");
const openai = getModelsForHarness("codex");
const gemini = getModelsForHarness("gemini-cli");
const antigravity = getModelsForHarness("antigravity");

export const featureInfo: Record<
  HarnessFeatureId,
  { description: string; label: string }
> = {
  sandbox: {
    label: "Isolated sandbox",
    description: "Each run gets a fresh VM with your repo checked out.",
  },
  "pull-requests": {
    label: "Pull requests",
    description: "Pushes a branch and opens a PR when the run finishes.",
  },
  "streaming-logs": {
    label: "Streaming logs",
    description: "Tool calls and output stream into the thread live.",
  },
  "local-files": IS_DESKTOP
    ? {
        label: "Runs on this computer",
        description:
          "Works in its own copy of your folder. Changes come back as a branch.",
      }
    : {
        label: "Runs on your machine",
        description: "Works in your checkout through the Handoff runner.",
      },
  mcp: {
    label: "MCP servers",
    description: "Uses the MCP servers configured for the workspace.",
  },
  "web-search": {
    label: "Web search",
    description: "Can search the web and fetch docs while it works.",
  },
  reasoning: {
    label: "Reasoning effort",
    description: "Low, medium or high effort per thread.",
  },
};

const localPermissions: readonly HarnessPermission[] = [
  {
    label: "Read and write files",
    description: "Only inside the checkout the runner hands it.",
  },
  {
    label: "Run shell commands",
    description:
      "Tests, builds and package installs, with your approval rules.",
  },
];

const cloudPermissions: readonly HarnessPermission[] = [
  {
    label: "Read repository contents",
    description: "Only the repositories you select.",
  },
  {
    label: "Push branches and open pull requests",
    description: "Never pushes to the default branch.",
  },
  {
    label: "Read checks and statuses",
    description: "To report CI results back to the thread.",
  },
];

/** Every run uses the workspace's one connected account for the harness. */
const billing = (plan: string, description: string): HarnessPermission => ({
  label: `Use the workspace's ${plan}`,
  description,
});

const runnerRequirement =
  "Handoff runner on a Mac, Linux or WSL machine (Node.js 22+)";

const allDefinitions: readonly HarnessDefinition[] = [
  {
    id: "claude-code",
    name: "Claude Agent",
    vendor: "Anthropic",
    icon: "claude-code",
    description:
      "Anthropic's agentic coder. Runs on your machine or in a sandbox.",
    overview:
      "Claude reads the thread, plans, edits files and runs commands until the task is done. Run it through the Handoff runner on your own machine, or in a cloud sandbox that opens a pull request when it finishes.",
    runtimes: ["local", "cloud"],
    availability: "available",
    models: claude,
    features: [
      "local-files",
      "sandbox",
      "pull-requests",
      "streaming-logs",
      "mcp",
      "web-search",
    ],
    authMethods: [
      {
        kind: "claude-paste",
        label: "Sign in with Claude",
        provider: "Claude",
        description:
          "Sign in with the claude.ai account (Pro, Max, Team or Enterprise) this workspace runs on. One sign-in runs every agent in the workspace and powers Continue in Claude.",
        recommended: true,
      },
      {
        kind: "token",
        label: "Paste a token",
        provider: "Claude",
        envVar: "CLAUDE_CODE_OAUTH_TOKEN",
        keyPrefix: "sk-ant-oat01-",
        keyUrl: "https://docs.claude.com/en/docs/claude-code/setup",
        keyUrlLabel: "Install the Claude CLI",
        description:
          "Create a 1-year token on your own computer with claude setup-token and paste it here.",
        steps: [
          "On your computer, run `claude setup-token` in a terminal.",
          "Sign in to Claude in the browser window it opens.",
          "Copy the token it prints (it starts with sk-ant-oat) and paste it below.",
        ],
      },
    ],
    requirements: [
      "A Claude Pro, Max, Team or Enterprise plan",
      "Cloud runs: a GitHub repository",
    ],
    permissions: [
      ...localPermissions,
      ...cloudPermissions,
      billing(
        "Claude subscription",
        "Runs count toward the connected plan's usage limits. Handoff doesn't charge for model usage."
      ),
    ],
    // Phase 1 connects the account only; repository access comes later.
    repoAccess: false,
    docsUrl: "https://docs.claude.com/en/docs/claude-code/overview",
    packageName: "@ai-sdk/harness-claude-code",
    sourceUrl: "https://ai-sdk.dev/v7/providers/ai-sdk-harnesses/claude-code",
    previews: ["thread", "terminal", "diff", "pull-request"],
  },
  {
    id: "cursor",
    name: "Cursor",
    vendor: "Anysphere",
    icon: "cursor",
    description: "Cursor's agent via Cursor CLI, run in a cloud sandbox.",
    overview:
      "Runs the Cursor CLI agent in a sandbox with your repository checked out. Model access follows the connected Cursor account's settings, so threads can use any model its plan includes.",
    runtimes: ["cloud"],
    availability: "available",
    models: getModelsForHarness("cursor"),
    features: ["sandbox", "pull-requests", "streaming-logs", "mcp"],
    authMethods: [
      {
        kind: "token",
        label: "Cursor API key",
        provider: "Cursor",
        envVar: "CURSOR_API_KEY",
        keyUrl: "https://cursor.com/dashboard/api",
        keyUrlLabel: "Open Cursor API keys",
        description:
          "A user API key from your Cursor dashboard. Runs use that Cursor plan for the whole workspace.",
        steps: [
          "Open API Keys in your Cursor dashboard.",
          "Create a new user API key and copy it.",
          "Paste it below. Handoff checks it with a tiny test prompt.",
        ],
        recommended: true,
      },
    ],
    requirements: [
      "A Cursor plan with CLI access",
      "A Cursor user API key",
      "Cloud runs: a GitHub repository",
    ],
    permissions: [
      ...cloudPermissions,
      billing(
        "Cursor plan",
        "Model usage is billed to the connected Cursor account, not by Handoff."
      ),
    ],
    // Connects the account only; repository access comes later.
    repoAccess: false,
    docsUrl: "https://cursor.com/docs/cli/overview",
    packageName: "@ai-sdk/harness-cursor",
    sourceUrl: "https://ai-sdk.dev/v7/providers/ai-sdk-harnesses/cursor",
    previews: ["thread", "diff", "pull-request"],
  },
  {
    id: "github-copilot",
    name: "GitHub Copilot",
    vendor: "GitHub",
    icon: "copilot",
    description: "GitHub Copilot CLI, run in a cloud sandbox on your seat.",
    overview:
      "Runs the GitHub Copilot CLI in a sandbox using the connected Copilot plan. Connect it with a fine-grained GitHub token that can make Copilot requests; premium requests count against that plan.",
    runtimes: ["cloud"],
    availability: "available",
    models: [claude[1], openai[0], antigravity[0]].filter(
      (model): model is ModelOption => model !== undefined
    ),
    features: ["sandbox", "pull-requests", "streaming-logs", "reasoning"],
    authMethods: [
      {
        kind: "token",
        label: "Fine-grained token",
        provider: "GitHub",
        envVar: "COPILOT_GITHUB_TOKEN",
        keyPrefix: "github_pat_",
        // Prefills the name, a 1-year lifetime and the Copilot Requests permission.
        keyUrl:
          "https://github.com/settings/personal-access-tokens/new?name=Handoff%20Copilot&description=Copilot%20CLI%20for%20Handoff%20agents&expires_in=366&copilot_requests=write",
        keyUrlLabel: "Create the token on GitHub",
        description:
          "A fine-grained personal access token with the Copilot Requests permission. Classic tokens don't work.",
        steps: [
          "Open GitHub's new fine-grained token page (the link fills in the details).",
          "Keep your personal account as the resource owner. Under Permissions → Account, check that Copilot Requests is added.",
          "Generate the token, copy it (it starts with github_pat_) and paste it below.",
        ],
        recommended: true,
      },
    ],
    requirements: [
      "A Copilot Free, Pro, Pro+, Business or Enterprise plan",
      "Organisation policy allowing Copilot CLI",
    ],
    permissions: [
      ...cloudPermissions,
      billing(
        "Copilot plan",
        "Premium requests count against the connected GitHub account's plan, not Handoff."
      ),
    ],
    // Connects the account only; repository access comes later.
    repoAccess: false,
    docsUrl: "https://docs.github.com/en/copilot",
    packageName: "@ai-sdk/harness-github-copilot",
    sourceUrl:
      "https://ai-sdk.dev/v7/providers/ai-sdk-harnesses/github-copilot",
    previews: ["thread", "pull-request", "diff"],
  },
  {
    id: "codex",
    name: "Codex",
    vendor: "OpenAI",
    icon: "codex",
    description: "OpenAI's coding agent, on the Codex login on your computer.",
    overview:
      "Runs the Codex CLI on your computer with your repository checked out, signed in with your ChatGPT plan. Available in the Handoff desktop app.",
    runtimes: ["local"],
    availability: "available",
    models: openai,
    features: ["local-files", "pull-requests", "streaming-logs", "mcp"],
    authMethods: [
      {
        kind: "cli",
        label: "ChatGPT sign-in in Handoff",
        provider: "ChatGPT",
        description:
          "Sign in once in Settings > AI accounts; your agents and Handoff use it.",
        recommended: true,
      },
    ],
    requirements: ["A ChatGPT Plus, Pro, Business or Enterprise plan"],
    permissions: [
      ...localPermissions,
      billing(
        "ChatGPT plan",
        "Runs count toward the signed-in plan's usage limits. Handoff doesn't charge for model usage."
      ),
    ],
    repoAccess: false,
    docsUrl: "https://developers.openai.com/codex/cli",
    sourceUrl: "https://developers.openai.com/codex/cli",
    previews: ["thread", "terminal", "diff"],
  },
  {
    id: "antigravity",
    name: "Google Antigravity",
    vendor: "Google",
    icon: "gemini-cli",
    description:
      "Google's agent (Antigravity CLI), on your Google AI plan on this computer.",
    overview:
      "Runs the Antigravity CLI (`agy`) on your computer with your repository checked out, signed in with your Google AI Pro or Ultra plan: Gemini Neon, Hydrogen and Helium. Available in the Handoff desktop app.",
    runtimes: ["local"],
    availability: "available",
    models: antigravity,
    features: ["local-files", "streaming-logs", "mcp", "web-search"],
    authMethods: [
      {
        kind: "cli",
        label: "Antigravity login on this computer",
        provider: "Google",
        description:
          "Install it and sign in with Google from its page here or Settings; Handoff uses that sign-in.",
        recommended: true,
      },
    ],
    requirements: [
      "A Google AI Pro or Ultra plan",
      "The Antigravity CLI (Handoff installs it from antigravity.google)",
    ],
    permissions: [
      ...localPermissions,
      billing(
        "Google AI plan",
        "Runs count toward the signed-in plan's usage limits. Handoff doesn't charge for model usage."
      ),
    ],
    repoAccess: false,
    docsUrl: "https://antigravity.google/docs/cli",
    sourceUrl: "https://antigravity.google/docs/cli/headless",
    previews: ["thread", "terminal", "diff"],
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    vendor: "Google",
    icon: "gemini-cli",
    description:
      "Google's open-source Gemini CLI, on the Gemini login on this computer.",
    overview:
      "Runs Gemini CLI on your computer with your repository checked out, signed in with Gemini Code Assist or a Gemini API key. Available in the Handoff desktop app.",
    runtimes: ["local"],
    availability: "available",
    models: gemini,
    features: ["local-files", "streaming-logs", "mcp", "web-search"],
    authMethods: [
      {
        kind: "cli",
        label: "Gemini CLI login on this computer",
        provider: "Google",
        description:
          "Sign in with Google or save a Gemini API key from its page here or Settings; Handoff uses that.",
        recommended: true,
      },
    ],
    requirements: [
      "Gemini Code Assist Standard or Enterprise, or a Gemini API key",
    ],
    permissions: [
      ...localPermissions,
      billing(
        "Google plan",
        "Runs count toward the signed-in plan or key. Handoff doesn't charge for model usage."
      ),
    ],
    repoAccess: false,
    docsUrl: "https://geminicli.com/docs",
    packageName: "@google/gemini-cli",
    sourceUrl: "https://github.com/google-gemini/gemini-cli",
    previews: ["thread", "terminal", "diff"],
  },
  {
    id: "opencode",
    name: "OpenCode",
    vendor: "SST",
    icon: "opencode",
    description: "Open-source terminal agent that works with any model.",
    overview:
      "OpenCode is a provider-agnostic agent. Point it at Anthropic, OpenAI or the Vercel AI Gateway and pick the model per thread. Runs locally or in a sandbox.",
    runtimes: ["local", "cloud"],
    availability: "coming-soon",
    models: [
      ...claude.slice(0, 2),
      ...openai.slice(0, 2),
      ...gemini.slice(0, 1),
    ],
    features: ["local-files", "sandbox", "streaming-logs", "mcp"],
    authMethods: [
      {
        kind: "api-key",
        label: "AI Gateway key",
        envVar: "AI_GATEWAY_API_KEY",
        keyUrl: "https://vercel.com/docs/ai-gateway",
        description:
          "One key for every model. Anthropic or OpenAI keys work too.",
        recommended: true,
      },
      {
        kind: "cli",
        label: "Link the OpenCode CLI",
        description: "Reuse a machine where `opencode auth` is set up.",
      },
    ],
    requirements: [
      `Local runs: ${runnerRequirement} and OpenCode`,
      "An AI Gateway, Anthropic or OpenAI key",
    ],
    permissions: [...localPermissions, ...cloudPermissions],
    repoAccess: true,
    docsUrl: "https://opencode.ai/docs",
    packageName: "@ai-sdk/harness-opencode",
    sourceUrl: "https://ai-sdk.dev/v7/providers/ai-sdk-harnesses/opencode",
    previews: ["terminal", "thread", "diff"],
  },
];

/** Features with no meaning on this computer (desktop app). */
const DESKTOP_HIDDEN_FEATURES: ReadonlySet<HarnessFeatureId> = new Set([
  "local-files",
  "sandbox",
  "pull-requests",
]);

/** What an agent may do on this computer (desktop app). */
const DESKTOP_PERMISSIONS: readonly HarnessPermission[] = [
  {
    label: "Read and write files",
    description: "Only inside its own copy of your folder.",
  },
  {
    label: "Run commands on this computer",
    description:
      "Tests, builds and package installs, with your approval rules.",
  },
];

/** Desktop: one sign-in method, the one sign-in made in Settings > AI accounts. */
const HOST_LOGIN_METHODS: Readonly<Record<string, HarnessAuthMethod>> = {
  "claude-code": {
    kind: "cli",
    label: "Claude sign-in in Handoff",
    provider: "Claude",
    description:
      "Sign in once in Settings > AI accounts; your agents and Handoff use it.",
    recommended: true,
  },
  codex: {
    kind: "cli",
    label: "ChatGPT sign-in in Handoff",
    provider: "ChatGPT",
    description:
      "Sign in once in Settings > AI accounts; your agents and Handoff use it.",
    recommended: true,
  },
  "github-copilot": {
    kind: "cli",
    label: "GitHub Copilot sign-in in Handoff",
    provider: "GitHub",
    description:
      "Sign in once in Settings > AI accounts; your agents and Handoff use it.",
    recommended: true,
  },
  antigravity: {
    kind: "cli",
    label: "Antigravity login on this computer",
    provider: "Google",
    description:
      "Install it and sign in with Google from its page here or Settings; Handoff uses that sign-in.",
    recommended: true,
  },
  "gemini-cli": {
    kind: "cli",
    label: "Gemini CLI login on this computer",
    provider: "Google",
    description:
      "Sign in with Google or save a Gemini API key from its page here or Settings; Handoff uses that.",
    recommended: true,
  },
};

/**
 * The desktop app runs every agent on this computer with the logins already
 * on it: Claude Code, Codex, GitHub Copilot, Antigravity and Gemini CLI;
 * the rest is coming soon.
 */
const onThisComputer = (definition: HarnessDefinition): HarnessDefinition => {
  const method = HOST_LOGIN_METHODS[definition.id];
  if (!method) {
    return { ...definition, availability: "coming-soon" };
  }
  return {
    ...definition,
    description: `${definition.vendor}'s coding agent, on the login on this computer.`,
    overview: `Runs ${definition.name} on this computer with the ${method.provider} login already on it. Each task gets its own copy of your folder, so your files don't change; the agent's work comes back as a branch you can review and merge.`,
    runtimes: ["local"],
    authMethods: [method],
    // No cloud sandbox or pull requests on this computer.
    features: [
      "local-files",
      ...definition.features.filter(
        (feature) => !DESKTOP_HIDDEN_FEATURES.has(feature)
      ),
    ],
    requirements: definition.requirements.filter(
      (requirement) => !requirement.startsWith("Cloud runs")
    ),
    permissions: [
      ...DESKTOP_PERMISSIONS,
      ...definition.permissions
        .filter(
          (permission) =>
            !(
              cloudPermissions.includes(permission) ||
              localPermissions.includes(permission)
            )
        )
        .map((permission) => ({
          ...permission,
          label: permission.label.replace("the workspace's", "your"),
        })),
    ],
    previews: definition.previews.filter(
      (preview) => preview !== "pull-request"
    ),
  };
};

/** The catalog this build shows (Codex and Google only in the desktop app). */
export const harnessDefinitions: readonly HarnessDefinition[] = IS_DESKTOP
  ? allDefinitions.map(onThisComputer)
  : allDefinitions.filter(
      (definition) => !DESKTOP_ONLY_HARNESS_IDS.has(definition.id)
    );

const definitionsById = new Map(
  harnessDefinitions.map((definition) => [definition.id, definition])
);

export const getHarnessDefinitionFromCatalog = (
  id: string
): HarnessDefinition | undefined => definitionsById.get(id);
