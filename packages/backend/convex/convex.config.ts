import agent from "@convex-dev/agent/convex.config.js";
import migrations from "@convex-dev/migrations/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import resend from "@convex-dev/resend/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";
// Better Auth installed locally (own schema with the organization plugin's
// tables), see convex/betterAuth and docs/development.md "Better Auth schema".
import betterAuth from "./betterAuth/convex.config";

// Typed, push-time-validated deployment env vars (read them via
// `import { env } from "./_generated/server"`). Set per deployment with
// `bunx convex env set NAME value`; see docs/development.md "Convex env vars".
const app = defineApp({
  env: {
    // Web app origin (Better Auth baseURL, used to build email links), e.g. http://localhost:4000.
    SITE_URL: v.string(),
    // Better Auth signing/encryption secret (32+ random bytes, base64).
    BETTER_AUTH_SECRET: v.string(),
    // "true" = users must verify their email before they can sign in (set it on
    // production). Unset/"false" (dev default) = sign-up signs straight in.
    REQUIRE_EMAIL_VERIFICATION: v.optional(
      v.union(v.literal("true"), v.literal("false"))
    ),
    // Comma-separated email domains allowed to sign up, e.g. "acme.com,acme.io".
    // Set on production: other addresses can only sign up with a pending
    // workspace invitation. Unset = open sign-up (dev default).
    SIGNUP_ALLOWED_DOMAINS: v.optional(v.string()),
    // Unset = dev mode: auth emails are not sent, their links are logged (`bunx convex logs`).
    RESEND_API_KEY: v.optional(v.string()),
    // Resend webhook signing secret (only if you register /resend-webhook in Resend).
    RESEND_WEBHOOK_SECRET: v.optional(v.string()),
    // "false" = deliver to real recipients. Anything else keeps Resend test mode
    // (only Resend test addresses like delivered@resend.dev receive mail).
    RESEND_TEST_MODE: v.optional(
      v.union(v.literal("true"), v.literal("false"))
    ),
    // Sender, e.g. "Handoff <auth@yourdomain.com>" (domain must be verified in Resend).
    EMAIL_FROM: v.optional(v.string()),
    // Integration credential encryption key: base64 of 32 random bytes
    // (AES-256-GCM). Required to connect integrations; never rotate without
    // re-encrypting (rows carry a keyVersion).
    INTEGRATIONS_ENC_KEY: v.optional(v.string()),
    // GitHub OAuth app for the GitHub MCP server (no dynamic client
    // registration). Callback URL: <CONVEX_SITE_URL>/integrations/oauth/callback.
    GITHUB_MCP_CLIENT_ID: v.optional(v.string()),
    GITHUB_MCP_CLIENT_SECRET: v.optional(v.string()),
    // GitHub App for workspace repositories (create one with
    // `bun run setup:github-app`). Setup + callback URL:
    // <CONVEX_SITE_URL>/github/setup, "Request user authorization (OAuth)
    // during installation" on. All five unset = repositories are disabled.
    // The private key may be the PEM itself or base64 of the PEM.
    GITHUB_APP_ID: v.optional(v.string()),
    GITHUB_APP_SLUG: v.optional(v.string()),
    GITHUB_APP_CLIENT_ID: v.optional(v.string()),
    GITHUB_APP_CLIENT_SECRET: v.optional(v.string()),
    GITHUB_APP_PRIVATE_KEY: v.optional(v.string()),
    // Harness runtime Worker (packages/runtime) base URL, e.g. the
    // `alchemy dev` URL locally. Unset = harness sign-in is disabled.
    HARNESS_WORKER_URL: v.optional(v.string()),
    // Shared bearer secret with the harness Worker (same value as
    // SERVICE_SECRET in packages/runtime/.env). Authenticates Convex -> Worker
    // calls and the Worker's POST /harness/callback.
    SERVICE_SECRET: v.optional(v.string()),
    // Public base URL for signal ingest URLs (docs/signals-design.md), e.g.
    // a cloudflared tunnel from `bun run dev --tunnel`. Unset = CONVEX_SITE_URL
    // (vendors can't reach a localhost URL, so auto-setup is disabled).
    SIGNALS_PUBLIC_URL: v.optional(v.string()),
    // Public https base of this deployment's HTTP actions for the Handoff MCP
    // server (/mcp): what worker containers call and Settings > API tokens
    // shows, e.g. a cloudflared tunnel in dev. Unset = SIGNALS_PUBLIC_URL,
    // then CONVEX_SITE_URL.
    MCP_PUBLIC_URL: v.optional(v.string()),
    // Base URL worker containers use for /mcp when the public URL isn't
    // https (plain http is fine, it stays on the docker host), e.g.
    // http://host.docker.internal:3211. Unset = derived in local dev
    // (CONVEX_SITE_URL on localhost -> http://host.docker.internal:<port>);
    // "off" = workers get no Handoff server without a public https URL.
    HANDOFF_MCP_INTERNAL_URL: v.optional(v.string()),
    // GitHub App webhook secret (POST /signals/github, X-Hub-Signature-256).
    GITHUB_APP_WEBHOOK_SECRET: v.optional(v.string()),
    // OpenRouter key for the thread orchestrator (docs/threads-runtime-design.md).
    // Unset (and no LLM_GATEWAY_URL) = the orchestrator posts that it isn't
    // configured and stops.
    OPENROUTER_API_KEY: v.optional(v.string()),
    // OpenRouter-compatible API base, e.g. a gateway, or the scripted model in
    // scripts/fake-openrouter.ts for local dev without a key. The API key is
    // sent there. Unset = https://openrouter.ai/api/v1.
    OPENROUTER_BASE_URL: v.optional(v.string()),
    // Local LLM gateway of the desktop app's runtime (OpenAI-compatible, e.g.
    // http://127.0.0.1:14337/llm/v1; docs/desktop-local-design.md). Set = the
    // orchestrator runs on the user's Claude / ChatGPT subscription (signed in
    // under Settings > AI accounts), authenticated with SERVICE_SECRET;
    // OPENROUTER_API_KEY is then unused.
    LLM_GATEWAY_URL: v.optional(v.string()),
    // "1" on the desktop app's bundled local deployment (docs/desktop-local-design.md).
    HANDOFF_DESKTOP: v.optional(v.string()),
    // Desktop app: the computer's OS (Node's platform: win32, darwin,
    // linux). A "do this on my computer" button must be written for its
    // shell (computerCommandModel.wrongShellReason).
    HANDOFF_OS: v.optional(v.string()),
    // Base URL of the skills.sh catalog the Skills marketplace lists and
    // installs from (skillModel.ts). Unset = https://skills.sh; tests point
    // it at a fixture server.
    HANDOFF_SKILLS_URL: v.optional(v.string()),
    // Integration (remote MCP) servers to use instead of the vendors' own,
    // as JSON {"<integration id>": "<url>"} (integrationEndpoints.ts). Unset
    // = the real servers; tests point one at a fixture server.
    HANDOFF_INTEGRATION_URLS: v.optional(v.string()),
    // Customer inbox provider APIs to use instead of the real ones, as JSON
    // {"gmailApi" | "googleAuth" | "googleToken" | "whatsappApi" |
    // "instagramApi": "<url>"} (customerInboxEndpoints.ts). Unset = the real
    // APIs; tests point them at fake servers.
    HANDOFF_INBOX_URLS: v.optional(v.string()),
    // Desktop app: when the host last started this deployment (ms since the
    // epoch). A turn marked running from before then died with the old
    // process (orchestratorWake.ts isStaleState).
    HANDOFF_STARTED_AT: v.optional(v.string()),
  },
});

app.use(betterAuth);
app.use(resend);
app.use(migrations);
app.use(rateLimiter);
app.use(agent);

export default app;
