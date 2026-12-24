/**
 * "Create GitHub App" from inside the desktop app: GitHub's App Manifest flow
 * (the same App `scripts/setup-github-app.ts` creates), served on the local
 * runtime's port. Settings > Repositories opens `/desktop/github/setup` in
 * the system browser; GitHub redirects back to `/desktop/github/callback`
 * with a one-time code, which becomes the App's credentials on the bundled
 * Convex deployment. GitHub can't reach this computer, so the App's webhook
 * stays inactive: PR reviews and CI arrive by polling.
 */
import { randomBytes } from "node:crypto";
import { CONVEX_SITE_URL, RUNTIME_URL, WEB_URL } from "./config.ts";
import { setDeploymentEnv } from "./convex-admin.ts";
import { errorMessage, log } from "./log.ts";

const SETUP_PATH = "/desktop/github/setup";
const CALLBACK_PATH = "/desktop/github/callback";
const GITHUB_API = "https://api.github.com";
const STATE_TTL_MS = 30 * 60 * 1000;
const STATE_BYTES = 16;
const SUFFIX_BYTES = 2;
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/u;
const PLACEHOLDER_WEBHOOK_URL = "https://example.com/handoff-github-webhook";

/** Same as scripts/setup-github-app.ts. */
const PERMISSIONS = {
  contents: "write",
  pull_requests: "write",
  metadata: "read",
  issues: "write",
  checks: "read",
  statuses: "read",
  actions: "read",
} as const;
const EVENTS = [
  "workflow_run",
  "issues",
  "check_suite",
  "check_run",
  "pull_request",
  "pull_request_review",
  "pull_request_review_comment",
  "issue_comment",
] as const;

interface AppCredentials {
  client_id: string;
  client_secret: string;
  html_url: string;
  id: number;
  pem: string;
  slug: string;
}

const pending = new Map<string, number>();

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const page = (title: string, body: string, status = 200): Response =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:560px;margin:72px auto;padding:0 24px;color:#1c1b19;background:#fbfaf8}a{color:#be310f}</style>
</head><body><h1 style="font-size:20px">${escapeHtml(title)}</h1>${body}</body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } }
  );

const manifest = (name: string) => ({
  name,
  url: WEB_URL,
  public: false,
  redirect_url: `${RUNTIME_URL}${CALLBACK_PATH}`,
  callback_urls: [`${CONVEX_SITE_URL}/github/setup`],
  setup_url: `${CONVEX_SITE_URL}/github/setup`,
  setup_on_update: true,
  request_oauth_on_install: true,
  hook_attributes: { url: PLACEHOLDER_WEBHOOK_URL, active: false },
  default_permissions: { ...PERMISSIONS },
  default_events: [...EVENTS],
});

const isCredentials = (value: unknown): value is AppCredentials => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "number" &&
    typeof v.slug === "string" &&
    typeof v.client_id === "string" &&
    typeof v.client_secret === "string" &&
    typeof v.pem === "string" &&
    typeof v.html_url === "string"
  );
};

const setupPage = (url: URL): Response => {
  const now = Date.now();
  for (const [state, at] of pending) {
    if (now - at > STATE_TTL_MS) {
      pending.delete(state);
    }
  }
  const state = randomBytes(STATE_BYTES).toString("hex");
  pending.set(state, now);
  const org = url.searchParams.get("org")?.trim() ?? "";
  const action =
    org && LOGIN_PATTERN.test(org)
      ? `https://github.com/organizations/${org}/settings/apps/new`
      : "https://github.com/settings/apps/new";
  const name = `Handoff Desktop ${randomBytes(SUFFIX_BYTES).toString("hex")}`;
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Create GitHub App</title></head><body>
<p>Redirecting to GitHub to create the app...</p>
<form id="f" method="post" action="${escapeHtml(action)}">
<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest(name)))}">
<input type="hidden" name="state" value="${escapeHtml(state)}">
<noscript><button type="submit">Continue to GitHub</button></noscript>
</form><script>document.getElementById("f").submit();</script></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } }
  );
};

const convert = async (code: string): Promise<AppCredentials> => {
  const response = await fetch(
    `${GITHUB_API}/app-manifests/${encodeURIComponent(code)}/conversions`,
    {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "handoff-desktop",
        "x-github-api-version": "2022-11-28",
      },
    }
  );
  if (!response.ok) {
    throw new Error(
      `GitHub rejected the code (HTTP ${response.status}): ${(await response.text()).slice(0, 200)}`
    );
  }
  const body: unknown = await response.json();
  if (!isCredentials(body)) {
    throw new Error("GitHub returned an unexpected response.");
  }
  return body;
};

const callback = async (url: URL, adminKey: string): Promise<Response> => {
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  if (!(code && pending.delete(state))) {
    return page(
      "This link expired",
      "<p>Start again from Handoff: Settings &gt; Repositories.</p>",
      400
    );
  }
  try {
    const app = await convert(code);
    await setDeploymentEnv(adminKey, {
      GITHUB_APP_ID: String(app.id),
      GITHUB_APP_SLUG: app.slug,
      GITHUB_APP_CLIENT_ID: app.client_id,
      GITHUB_APP_CLIENT_SECRET: app.client_secret,
      GITHUB_APP_PRIVATE_KEY: Buffer.from(app.pem).toString("base64"),
    });
    log("github", `created GitHub App ${app.slug}`);
    const install = `https://github.com/apps/${encodeURIComponent(app.slug)}/installations/new`;
    return page(
      "GitHub App created",
      `<p>Handoff can now work with your repositories. Install the app on the account or organization that owns them:</p>
<p><a href="${escapeHtml(install)}">Install ${escapeHtml(app.slug)}</a></p>
<p>Then go back to Handoff.</p>`
    );
  } catch (error) {
    log("github", `setup failed: ${errorMessage(error)}`);
    return page(
      "GitHub setup failed",
      `<p>${escapeHtml(errorMessage(error))}</p><p>Try again from Handoff: Settings &gt; Repositories.</p>`,
      502
    );
  }
};

/** Routes for the runtime server (`startRuntime({ extraRoutes })`). */
export const githubSetupRoutes =
  (adminKey: string) =>
  (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (request.method !== "GET") {
      return Promise.resolve(undefined);
    }
    if (url.pathname === SETUP_PATH) {
      return Promise.resolve(setupPage(url));
    }
    if (url.pathname === CALLBACK_PATH) {
      return callback(url, adminKey);
    }
    return Promise.resolve(undefined);
  };
