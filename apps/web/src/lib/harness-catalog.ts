import type {
  HarnessDefinition,
  HarnessFeatureId,
  HarnessPermission,
} from "#/lib/harness-types.ts";
import type { ModelOption } from "#/lib/models.ts";
import { getModelsForHarness } from "#/lib/models.ts";

// Static harness catalog. Auth methods and packages were checked on
// 2026-11-20 against the AI SDK docs: https://ai-sdk.dev/v7/providers/ai-sdk-harnesses
// (harness adapters) and https://ai-sdk.dev/providers/community-providers
// (Claude Code, Codex CLI, Gemini CLI, OpenCode providers). Codex Cloud is
// OpenAI's hosted agent (https://developers.openai.com/codex/cloud). This file
// can move to the backend as-is; the UI reads it through harnesses.ts.
//
// Single-token model (docs/harness-auth-plan.md): Claude, GitHub Copilot and
// Cursor connect once with one static token each (stored encrypted, injected
// into every task container). Codex is parked (coming soon) and so is
// everything else. UI copy says "Claude" / "Claude Agent", not "Claude Code".

const claude = getModelsForHarness("claude-code");
const openai = getModelsForHarness("codex");
const gemini = getModelsForHarness("gemini-cli");
const grok: readonly ModelOption[] = [
  { provider: "xai", id: "grok-4.7", name: "Grok 4.7" },
];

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
  "local-files": {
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

const billing = (who: string): HarnessPermission => ({
  label: "Use your plan or key",
  description: `Model usage is billed by ${who}, not by Handoff.`,
});

const runnerRequirement =
  "Handoff runner on a Mac, Linux or WSL machine (Node.js 22+)";

export const harnessDefinitions: readonly HarnessDefinition[] = [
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
          "Use your Claude Pro or Max plan. Sign in on claude.ai and Handoff creates a long-lived Claude token for your agents.",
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
      "A Claude Pro or Max plan",
      "Cloud runs: a GitHub repository",
    ],
    permissions: [
      ...localPermissions,
      ...cloudPermissions,
      billing("Anthropic"),
    ],
    // Phase 1 connects the account only; repository access comes later.
    repoAccess: false,
    docsUrl: "https://docs.claude.com/en/docs/claude-code/overview",
    packageName: "@ai-sdk/harness-claude-code",
    sourceUrl: "https://ai-sdk.dev/v7/providers/ai-sdk-harnesses/claude-code",
    previews: ["thread", "terminal", "diff", "pull-request"],
  },
  {
    id: "codex",
    name: "Codex CLI",
    vendor: "OpenAI",
    icon: "codex",
    description: "OpenAI's open-source coding agent, running in your terminal.",
    overview:
      "Codex CLI runs locally through the Handoff runner, working in your checkout with the sandbox and approval mode you choose. Sign in with ChatGPT to use your plan.",
    runtimes: ["local"],
    availability: "coming-soon",
    models: openai,
    features: [
      "local-files",
      "streaming-logs",
      "reasoning",
      "mcp",
      "web-search",
    ],
    authMethods: [
      {
        kind: "device-code",
        label: "Sign in with ChatGPT",
        provider: "ChatGPT",
        description:
          "Use your ChatGPT Plus, Pro, Business or Enterprise plan with a one-time device code.",
        recommended: true,
      },
    ],
    requirements: [
      "A ChatGPT Plus, Pro, Business or Enterprise plan",
      "Device code login turned on in your ChatGPT security settings",
    ],
    permissions: [...localPermissions, billing("OpenAI")],
    repoAccess: false,
    docsUrl: "https://developers.openai.com/codex/cli",
    packageName: "ai-sdk-provider-codex-cli",
    sourceUrl: "https://ai-sdk.dev/providers/community-providers/codex-cli",
    previews: ["terminal", "thread", "diff"],
  },
  {
    id: "codex-cloud",
    name: "Codex Cloud",
    vendor: "OpenAI",
    icon: "codex",
    description: "Codex in OpenAI's cloud. Works in parallel and opens PRs.",
    overview:
      "Codex Cloud runs each thread in its own OpenAI-hosted container with your repository preloaded, then proposes a pull request. Good for many small tasks at once; nothing runs on your machine.",
    runtimes: ["cloud"],
    availability: "coming-soon",
    models: openai,
    features: ["sandbox", "pull-requests", "streaming-logs", "reasoning"],
    authMethods: [
      {
        kind: "oauth",
        label: "Sign in with ChatGPT",
        provider: "ChatGPT",
        plan: "ChatGPT Business",
        description: "Codex Cloud is included in ChatGPT paid plans.",
        recommended: true,
      },
    ],
    requirements: [
      "ChatGPT Plus, Pro, Business or Enterprise",
      "GitHub repositories connected to Codex",
    ],
    permissions: [...cloudPermissions, billing("OpenAI")],
    repoAccess: true,
    docsUrl: "https://developers.openai.com/codex/cloud",
    sourceUrl: "https://developers.openai.com/codex/cloud",
    previews: ["thread", "pull-request", "diff"],
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    vendor: "Google",
    icon: "gemini-cli",
    description: "Google's open-source agent with a large context window.",
    overview:
      "Gemini CLI brings Gemini models to your terminal. Sign in with a Google account for the free tier, or use a Gemini API key for higher limits.",
    runtimes: ["local"],
    availability: "coming-soon",
    models: gemini,
    features: ["local-files", "streaming-logs", "mcp", "web-search"],
    authMethods: [
      {
        kind: "oauth",
        label: "Sign in with Google",
        provider: "Google",
        plan: "Gemini Code Assist",
        description: "Use your Google account (free tier or Code Assist).",
        recommended: true,
      },
      {
        kind: "api-key",
        label: "Gemini API key",
        envVar: "GEMINI_API_KEY",
        keyPrefix: "AIza",
        keyUrl: "https://aistudio.google.com/apikey",
        description: "Create a key in Google AI Studio.",
      },
      {
        kind: "cli",
        label: "Link the Gemini CLI",
        description: "Reuse a machine where `gemini` is already signed in.",
      },
    ],
    requirements: [
      runnerRequirement,
      "Gemini CLI (npm i -g @google/gemini-cli)",
      "A Google account or a Gemini API key",
    ],
    permissions: [...localPermissions, billing("Google")],
    repoAccess: false,
    docsUrl: "https://github.com/google-gemini/gemini-cli",
    packageName: "ai-sdk-provider-gemini-cli",
    sourceUrl: "https://ai-sdk.dev/providers/community-providers/gemini-cli",
    previews: ["terminal", "thread", "diff"],
  },
  {
    id: "cursor",
    name: "Cursor",
    vendor: "Anysphere",
    icon: "cursor",
    description: "Cursor's agent via Cursor CLI, run in a cloud sandbox.",
    overview:
      "Runs the Cursor CLI agent in a sandbox with your repository checked out. Model access follows your Cursor account settings, so threads can use any model your plan includes.",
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
          "A user API key from your Cursor dashboard. Runs use your Cursor plan.",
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
    permissions: [...cloudPermissions, billing("Cursor")],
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
      "Runs the GitHub Copilot CLI in a sandbox using your Copilot plan. Connect it with a fine-grained GitHub token that can make Copilot requests; premium requests count against your plan.",
    runtimes: ["cloud"],
    availability: "available",
    models: [claude[1], openai[0], gemini[0]].filter(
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
    permissions: [...cloudPermissions, billing("GitHub")],
    // Connects the account only; repository access comes later.
    repoAccess: false,
    docsUrl: "https://docs.github.com/en/copilot",
    packageName: "@ai-sdk/harness-github-copilot",
    sourceUrl:
      "https://ai-sdk.dev/v7/providers/ai-sdk-harnesses/github-copilot",
    previews: ["thread", "pull-request", "diff"],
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
  {
    id: "grok-build",
    name: "Grok Build",
    vendor: "xAI",
    icon: "provider:xai",
    description: "xAI's coding agent, run in a sandbox over ACP.",
    overview:
      "Grok Build runs inside a sandbox and talks to Handoff over the Agent Client Protocol. Bring an xAI API key.",
    runtimes: ["cloud"],
    availability: "coming-soon",
    models: grok,
    features: ["sandbox", "pull-requests", "streaming-logs"],
    authMethods: [
      {
        kind: "api-key",
        label: "xAI API key",
        envVar: "XAI_API_KEY",
        keyPrefix: "xai-",
        keyUrl: "https://console.x.ai",
        description: "Create a key in the xAI console.",
      },
    ],
    requirements: ["An xAI API key", "GitHub repositories to work in"],
    permissions: [...cloudPermissions, billing("xAI")],
    repoAccess: true,
    docsUrl: "https://docs.x.ai",
    packageName: "@ai-sdk/harness-grok-build",
    sourceUrl: "https://ai-sdk.dev/v7/providers/ai-sdk-harnesses/grok-build",
    previews: ["thread", "diff", "pull-request"],
  },
  {
    id: "cline",
    name: "Cline",
    vendor: "Cline",
    icon: "cline",
    description: "Open-source agent from the Cline SDK, on your machine.",
    overview:
      "Runs the Cline agent through the Handoff runner with the model provider of your choice.",
    runtimes: ["local"],
    availability: "coming-soon",
    models: [...claude.slice(0, 2), ...openai.slice(0, 1)],
    features: ["local-files", "streaming-logs", "mcp"],
    authMethods: [
      {
        kind: "api-key",
        label: "Provider API key",
        envVar: "ANTHROPIC_API_KEY",
        keyPrefix: "sk-",
        description: "An Anthropic or OpenAI key for the models Cline uses.",
      },
      {
        kind: "cli",
        label: "Link the Cline CLI",
        description: "Reuse a machine where Cline is already set up.",
      },
    ],
    requirements: [runnerRequirement, "A model provider API key"],
    permissions: [...localPermissions],
    repoAccess: false,
    docsUrl: "https://docs.cline.bot",
    packageName: "@ai-sdk/harness-cline",
    sourceUrl: "https://ai-sdk.dev/v7/providers/ai-sdk-harnesses/cline",
    previews: ["terminal", "thread", "diff"],
  },
  {
    id: "acp",
    name: "Any ACP agent",
    vendor: "Agent Client Protocol",
    icon: "acp",
    description: "Bring any agent that speaks the Agent Client Protocol.",
    overview:
      "Point Handoff at any ACP-compatible agent binary on a runner machine. Handoff streams its session updates into the thread like any other harness.",
    runtimes: ["local"],
    availability: "coming-soon",
    models: [],
    features: ["local-files", "streaming-logs"],
    authMethods: [
      {
        kind: "cli",
        label: "Link a runner",
        description: "Register the machine and the agent command to run.",
      },
    ],
    requirements: [runnerRequirement, "An agent binary that implements ACP"],
    permissions: [...localPermissions],
    repoAccess: false,
    docsUrl: "https://agentclientprotocol.com",
    packageName: "@ai-sdk/harness-acp",
    sourceUrl: "https://ai-sdk.dev/v7/providers/ai-sdk-harnesses/acp",
    previews: ["terminal", "thread"],
  },
  {
    id: "devin",
    name: "Devin",
    vendor: "Cognition",
    icon: "devin",
    description: "Autonomous engineer in Cognition's cloud.",
    overview:
      "Devin works in its own cloud workspace and reports back with a pull request. Support is in progress.",
    runtimes: ["cloud"],
    availability: "coming-soon",
    models: [],
    features: ["sandbox", "pull-requests"],
    authMethods: [
      {
        kind: "api-key",
        label: "Devin API key",
        description: "From Devin settings → API keys.",
      },
    ],
    requirements: ["A Devin Team plan"],
    permissions: [...cloudPermissions],
    repoAccess: true,
    docsUrl: "https://docs.devin.ai",
    sourceUrl: "https://docs.devin.ai",
    previews: ["thread", "pull-request"],
  },
];

const definitionsById = new Map(
  harnessDefinitions.map((definition) => [definition.id, definition])
);

export const getHarnessDefinitionFromCatalog = (
  id: string
): HarnessDefinition | undefined => definitionsById.get(id);
