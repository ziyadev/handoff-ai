// The HTTP routes' paths (http.ts), apart from the modules that serve them:
// http.ts imports only this and the run callback's handler, and loads every
// other handler (Better Auth, MCP, signals, OAuth, GitHub) on the request
// that needs it. A module imported here is evaluated on every HTTP request.

/** Better Auth's endpoints (its default `basePath`). */
export const AUTH_BASE_PATH = "/api/auth";
/** OAuth redirect target for integration sign-ins (integrationOAuth.ts). */
export const OAUTH_CALLBACK_PATH = "/integrations/oauth/callback";
/** GitHub App post-install redirect (githubApp.ts). */
export const GITHUB_SETUP_PATH = "/github/setup";
/** Runtime callbacks: logins, repo prep and runs (harnessCallback.ts). */
export const HARNESS_CALLBACK_PATH = "/harness/callback";
/** Per-source signal webhooks: `/signals/in/<publicId>` (signalIngest.ts). */
export const SIGNALS_IN_PREFIX = "/signals/in/";
/** The GitHub App webhook (signalIngest.ts). */
export const SIGNALS_GITHUB_PATH = "/signals/github";
/** The Handoff MCP server (mcpServer.ts). */
export const MCP_PATH = "/mcp";
/** WhatsApp's webhook per connection: `/customer-inbox/whatsapp/<publicId>` (customerInboxWebhook.ts). */
export const CUSTOMER_INBOX_WHATSAPP_PREFIX = "/customer-inbox/whatsapp/";
