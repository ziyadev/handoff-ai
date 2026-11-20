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
    name: "Claude Code",
    vendor: "Anthropic",
    icon: "claude-code",
    description:
      "Anthropic's agentic coder. Runs on your machine or in a sandbox.",
    overview:
      "Claude Code reads the thread, plans, edits files and runs commands until the task is done. Run it through the Handoff runner on your own machine, or in a cloud sandbox that opens a pull request when it finishes.",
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
        kind: "oauth",
        label: "Sign in with Claude",
        provider: "Claude",
        plan: "Claude Max",
        description: "Use your Claude Pro or Max subscription.",
        recommended: true,
      },
      {
        kind: "api-key",
        label: "Anthropic API key",
        envVar: "ANTHROPIC_API_KEY",
        keyPrefix: "sk-ant-",
        keyUrl: "https://console.anthropic.com/settings/keys",
        description: "Pay per token through the Anthropic Console.",
      },
      {
        kind: "cli",
        label: "Link the Claude CLI",
        description: "Reuse a machine where `claude` is already signed in.",
      },
    ],
    requirements: [
      "Claude Pro or Max plan, or an Anthropic API key",
      `Local runs: ${runnerRequirement} and the Claude Code CLI`,
      "Cloud runs: a GitHub repository",
    ],
    permissions: [
      ...localPermissions,
      ...cloudPermissions,
      billing("Anthropic"),
    ],
    repoAccess: true,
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
      "Codex CLI runs locally through the Handoff runner, working in your checkout with the sandbox and approval mode you choose. Sign in with ChatGPT to use your plan, or bring an OpenAI API key.",
    runtimes: ["local"],
    availability: "available",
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
        kind: "oauth",
        label: "Sign in with ChatGPT",
        provider: "ChatGPT",
        plan: "ChatGPT Pro",
        description: "Use your ChatGPT Plus, Pro, Business or Enterprise plan.",
        recommended: true,
      },
      {
        kind: "api-key",
        label: "OpenAI API key",
        envVar: "OPENAI_API_KEY",
        keyPrefix: "sk-",
        keyUrl: "https://platform.openai.com/api-keys",
        description: "Pay per token through the OpenAI Platform.",
      },
      {
        kind: "cli",
        label: "Link the Codex CLI",
        description: "Reuse a machine where `codex` is already signed in.",
      },
    ],
    requirements: [
      runnerRequirement,
      "Codex CLI 0.60 or later (npm i -g @openai/codex)",
      "A ChatGPT plan or an OpenAI API key",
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
    availability: "available",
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
    availability: "available",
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
        kind: "api-key",
        label: "Cursor user API key",
        envVar: "CURSOR_API_KEY",
        keyUrl: "https://cursor.com/dashboard",
        description: "Create one under Cursor dashboard → Integrations.",
      },
    ],
    requirements: [
      "A Cursor plan with CLI access",
      "A Cursor user API key",
      "GitHub repositories to work in",
    ],
    permissions: [...cloudPermissions, billing("Cursor")],
    repoAccess: true,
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
    description: "Copilot's coding agent, authorised through a GitHub App.",
    overview:
      "Runs the GitHub Copilot CLI in a sandbox using your Copilot seat. Installing the GitHub App grants repository access and Copilot requests in one step.",
    runtimes: ["cloud"],
    availability: "available",
    models: [claude[1], openai[0], gemini[0]].filter(
      (model): model is ModelOption => model !== undefined
    ),
    features: ["sandbox", "pull-requests", "streaming-logs", "reasoning"],
    authMethods: [
      {
        kind: "github",
        label: "Install the GitHub App",
        provider: "GitHub",
        plan: "Copilot Business",
        description: "Grants repo access and uses your Copilot seat.",
        recommended: true,
      },
      {
        kind: "api-key",
        label: "Fine-grained token",
        envVar: "COPILOT_GITHUB_TOKEN",
        keyPrefix: "github_pat_",
        keyUrl: "https://github.com/settings/personal-access-tokens/new",
        description:
          "Needs the Copilot Requests permission. Classic tokens fail.",
      },
    ],
    requirements: [
      "A Copilot Pro, Business or Enterprise seat",
      "Organisation policy allowing Copilot CLI",
    ],
    permissions: [...cloudPermissions, billing("GitHub")],
    repoAccess: true,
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
    availability: "available",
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
    availability: "available",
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
    availability: "available",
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
    availability: "available",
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
