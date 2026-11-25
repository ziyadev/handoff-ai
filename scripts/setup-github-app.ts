/**
 * `bun run setup:github-app`: create a GitHub App through GitHub's App
 * Manifest flow and store its credentials as Convex env vars.
 *
 * Starts a temporary local server that posts the manifest to GitHub, receives
 * the redirect with the one-time code, converts it into the app credentials and
 * sets GITHUB_APP_ID / _SLUG / _CLIENT_ID / _CLIENT_SECRET / _PRIVATE_KEY on
 * the Convex deployment of packages/backend. Secrets are never printed, except
 * with --print (which exists for production deployments).
 *
 * The App webhook (POST <public-url>/signals/github, events `workflow_run`, `check_suite`, `check_run`, `pull_request`,
 * `pull_request_review`, `pull_request_review_comment`, `issue_comment` and
 * `issues`) feeds signals. GitHub can't reach localhost, so it is only
 * activated with --public-url (e.g. the `bun run dev --tunnel` URL); its
 * secret becomes GITHUB_APP_WEBHOOK_SECRET. `--update-webhook` re-points an
 * existing App's webhook (a quick tunnel's URL changes on every run).
 *
 * Run `bun scripts/setup-github-app.ts --help` for the flags.
 */
import { createSign, randomBytes } from "node:crypto";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { argv, serve, spawn } from "bun";

const BACKEND_DIR = join(import.meta.dirname, "../packages/backend");
const DEFAULT_SITE_URL = "http://localhost:4000";
const DEFAULT_CONVEX_SITE_URL = "http://127.0.0.1:3211";
const TIMEOUT_MS = 10 * 60 * 1000;
const GITHUB_API = "https://api.github.com";
const NAME_SUFFIX_LENGTH = 4;
const STATE_BYTES = 16;
const TRAILING_SLASHES = /\/+$/u;
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/u;
const WEBHOOK_PATH = "/signals/github";
// Inactive placeholder while there is no public URL (never delivered to).
const PLACEHOLDER_WEBHOOK_URL = "https://example.com/handoff-github-webhook";
const WEBHOOK_SECRET_BYTES = 32;
const JWT_BACKDATE_SECONDS = 60;
const JWT_TTL_SECONDS = 9 * 60;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);
const ESCAPED_NEWLINE = /\\n/gu;

const REQUIRED_EVENTS = [
  "workflow_run",
  "issues",
  "check_suite",
  "check_run",
  "pull_request",
  "pull_request_review",
  "pull_request_review_comment",
  "issue_comment",
] as const;

/** Repository permissions the App needs; `--check` compares them to the App's. */
const REQUIRED_PERMISSIONS = {
  contents: "write",
  pull_requests: "write",
  metadata: "read",
  issues: "write",
  checks: "read",
  // Commit statuses: status-based CI (CircleCI, Jenkins, Vercel, ...).
  statuses: "read",
  actions: "read",
} as const;

const HELP = `Create a GitHub App via the App Manifest flow and store its credentials
as Convex env vars (GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_CLIENT_ID,
GITHUB_APP_CLIENT_SECRET, GITHUB_APP_PRIVATE_KEY).

Usage: bun scripts/setup-github-app.ts [options]

Options:
  --site-url <url>  Convex HTTP actions origin (CONVEX_SITE_URL).
                    Default ${DEFAULT_CONVEX_SITE_URL}
  --web-url <url>   Web app origin (SITE_URL). Default ${DEFAULT_SITE_URL}
  --org <login>     Create the app under a GitHub organization
  --public-url <url>
                    Public origin GitHub can reach (e.g. the URL printed by
                    \`bun run dev --tunnel\`). Activates the App webhook at
                    <public-url>${WEBHOOK_PATH} (events workflow_run, issues, check_suite, check_run, pull_request, pull_request_review, pull_request_review_comment, issue_comment).
                    Without it the webhook is created inactive
  --update-webhook  Don't create an app: point the existing App's webhook
                    (GITHUB_APP_ID / _PRIVATE_KEY on Convex) at --public-url
                    and set GITHUB_APP_WEBHOOK_SECRET if missing
  --check           Don't create an app: read the existing App's event
                    subscriptions and permissions (GITHUB_APP_ID /
                    _PRIVATE_KEY on Convex) and say which of the needed
                    events and permissions (e.g. statuses: read) are missing
  --name <name>     App name (globally unique). Default "Handoff AI (dev xxxx)"
  --print           Print "bunx convex env set" commands instead of setting
                    the vars (for production). WARNING: prints secrets
  -h, --help        Show this help

The flow times out after 10 minutes.`;

interface Options {
  check: boolean;
  convexSiteUrl: string;
  name: string;
  org?: string;
  print: boolean;
  publicUrl?: string;
  updateWebhook: boolean;
  webUrl: string;
}

interface AppCredentials {
  client_id: string;
  client_secret: string;
  html_url: string;
  id: number;
  pem: string;
  slug: string;
  webhook_secret?: string | null;
}

const fail = (message: string): never => {
  throw new Error(message);
};

const normalizeUrl = (flag: string, value: string): string => {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return fail(`${flag} must be an http(s) URL, got "${value}"`);
    }
    return value.replace(TRAILING_SLASHES, "");
  } catch {
    return fail(`${flag} is not a valid URL: "${value}"`);
  }
};

const parseOptions = (): Options | null => {
  const { values } = parseArgs({
    args: argv.slice(2),
    options: {
      check: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      name: { type: "string" },
      org: { type: "string" },
      print: { type: "boolean" },
      "public-url": { type: "string" },
      "site-url": { type: "string" },
      "update-webhook": { type: "boolean" },
      "web-url": { type: "string" },
    },
    strict: true,
  });
  if (values.help) {
    return null;
  }
  const { org } = values;
  if (org !== undefined && !LOGIN_PATTERN.test(org)) {
    fail(`--org is not a valid GitHub login: "${org}"`);
  }
  const publicUrl =
    values["public-url"] === undefined
      ? undefined
      : normalizeUrl("--public-url", values["public-url"]);
  if (publicUrl !== undefined && !isPublicHttps(publicUrl)) {
    fail(
      `--public-url must be a public https origin GitHub can reach, got "${publicUrl}"`
    );
  }
  const check = values.check ?? false;
  const updateWebhook = values["update-webhook"] ?? false;
  if (updateWebhook && publicUrl === undefined) {
    fail("--update-webhook needs --public-url");
  }
  return {
    check,
    convexSiteUrl: normalizeUrl(
      "--site-url",
      values["site-url"] ?? DEFAULT_CONVEX_SITE_URL
    ),
    name:
      values.name ??
      `Handoff AI (dev ${randomBytes(NAME_SUFFIX_LENGTH).toString("hex").slice(0, NAME_SUFFIX_LENGTH)})`,
    org,
    print: values.print ?? false,
    publicUrl,
    updateWebhook,
    webUrl: normalizeUrl("--web-url", values["web-url"] ?? DEFAULT_SITE_URL),
  };
};

/** `https://` and not a loopback host: GitHub refuses to deliver elsewhere. */
export const isPublicHttps = (value: string): boolean => {
  const url = new URL(value);
  return url.protocol === "https:" && !LOCAL_HOSTS.has(url.hostname);
};

export const webhookUrl = (publicUrl: string): string =>
  `${publicUrl}${WEBHOOK_PATH}`;

export const buildManifest = (
  options: Pick<Options, "convexSiteUrl" | "name" | "publicUrl" | "webUrl">,
  port: number
) => ({
  name: options.name,
  url: options.webUrl,
  public: false,
  redirect_url: `http://127.0.0.1:${port}/callback`,
  callback_urls: [`${options.convexSiteUrl}/github/setup`],
  setup_url: `${options.convexSiteUrl}/github/setup`,
  setup_on_update: true,
  request_oauth_on_install: true,
  // Signals (docs/signals-design.md): failed workflow runs and issues.
  hook_attributes: options.publicUrl
    ? { url: webhookUrl(options.publicUrl), active: true }
    : { url: PLACEHOLDER_WEBHOOK_URL, active: false },
  // `workflow_run` needs Actions read, `issues` needs Issues read,
  // `check_suite` needs Checks read, `pull_request` needs Pull requests;
  // CI verdicts also read commit statuses.
  default_permissions: { ...REQUIRED_PERMISSIONS },
  // check_suite + pull_request route CI and PR state back to threads
  // (docs/threads-runtime-design.md, "GitHub").
  // The review events carry human feedback on a worker's PR into the thread
  // (convex/prFeedback.ts); check_run adds per-check detail for CI failures.
  default_events: [...REQUIRED_EVENTS],
});

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export const buildFormPage = (
  action: string,
  manifest: unknown,
  state: string
): string => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Create GitHub App</title></head>
<body>
<p>Redirecting to GitHub to create the app...</p>
<form id="manifest-form" method="post" action="${escapeHtml(action)}">
<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
<input type="hidden" name="state" value="${escapeHtml(state)}">
<noscript><button type="submit">Continue to GitHub</button></noscript>
</form>
<script>document.getElementById("manifest-form").submit();</script>
</body>
</html>`;

const messagePage = (title: string, body: string): Response =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } }
  );

const openBrowser = (url: string): void => {
  const command = process.platform === "darwin" ? "open" : "xdg-open";
  try {
    spawn([command, url], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    }).unref();
  } catch {
    // No opener available; the URL is printed for the user.
  }
};

const isAppCredentials = (value: unknown): value is AppCredentials => {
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
    typeof v.html_url === "string" &&
    (v.webhook_secret === undefined ||
      v.webhook_secret === null ||
      typeof v.webhook_secret === "string")
  );
};

const convertManifestCode = async (code: string): Promise<AppCredentials> => {
  const response = await fetch(
    `${GITHUB_API}/app-manifests/${encodeURIComponent(code)}/conversions`,
    {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "handoff-setup-github-app",
        "x-github-api-version": "2022-11-28",
      },
    }
  );
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    return fail(
      `GitHub rejected the manifest code (HTTP ${response.status}): ${detail}`
    );
  }
  const body: unknown = await response.json();
  if (!isAppCredentials(body)) {
    return fail("GitHub returned an unexpected conversion response");
  }
  return body;
};

/** Runs the local manifest server until GitHub redirects back with a code. */
const runManifestFlow = (
  options: Options,
  formAction: string
): Promise<AppCredentials> => {
  const state = randomBytes(STATE_BYTES).toString("hex");
  let settled = false;

  return new Promise<AppCredentials>((resolve, reject) => {
    const finish = (action: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      // Let the final response flush before closing.
      setTimeout(() => server.stop(), 100);
      action();
    };

    const timer = setTimeout(() => {
      finish(() =>
        reject(
          new Error(
            "Timed out after 10 minutes waiting for GitHub. Run the script again."
          )
        )
      );
    }, TIMEOUT_MS);

    const handleCallback = async (url: URL): Promise<Response> => {
      const code = url.searchParams.get("code");
      if (url.searchParams.get("state") !== state || !code) {
        return new Response("Invalid or missing state/code", { status: 400 });
      }
      try {
        const credentials = await convertManifestCode(code);
        finish(() => resolve(credentials));
        return messagePage(
          "Done",
          "The GitHub App was created. You can close this tab and return to the terminal."
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        finish(() => reject(new Error(message)));
        return messagePage("Failed", message);
      }
    };

    const server = serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        const url = new URL(request.url);
        if (request.method === "GET" && url.pathname === "/") {
          const manifest = buildManifest(options, server.port ?? 0);
          return new Response(buildFormPage(formAction, manifest, state), {
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        if (request.method === "GET" && url.pathname === "/callback") {
          return handleCallback(url);
        }
        return new Response("Not found", { status: 404 });
      },
    });

    const localUrl = `http://127.0.0.1:${server.port}/`;
    console.log(`Open this URL to create the GitHub App:\n  ${localUrl}`);
    console.log("Waiting for GitHub (times out in 10 minutes)...");
    openBrowser(localUrl);
  });
};

const runConvexEnvSet = async (
  name: string,
  value: string
): Promise<{ ok: boolean; stderr: string }> => {
  // The value goes through stdin: it never appears in the process list, and a
  // PEM starting with "-----" is not mistaken for a CLI flag.
  const proc = spawn(["bunx", "convex", "env", "set", name], {
    cwd: BACKEND_DIR,
    stdin: new Blob([value]),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { ok: exitCode === 0, stderr: stderr.trim() };
};

const setConvexEnv = async (
  vars: Record<string, string>,
  privateKeyBase64: string
): Promise<void> => {
  for (const [name, value] of Object.entries(vars)) {
    // Sequential on purpose: concurrent `convex env set` calls race on the local backend.
    // biome-ignore lint/performance/noAwaitInLoops: see above
    let result = await runConvexEnvSet(name, value);
    if (!result.ok && name === "GITHUB_APP_PRIVATE_KEY") {
      console.log(
        "Convex rejected the multi-line PEM; storing it base64-encoded instead."
      );
      result = await runConvexEnvSet(name, privateKeyBase64);
    }
    if (!result.ok) {
      // Convex error output does not echo the value, but trim it defensively.
      const detail = result.stderr
        .replaceAll(value, "[redacted]")
        .slice(0, 500);
      fail(`"convex env set ${name}" failed:\n${detail}`);
    }
    console.log(`  set ${name}`);
  }
};

const runConvexEnvGet = async (name: string): Promise<string | undefined> => {
  const proc = spawn(["bunx", "convex", "env", "get", name], {
    cwd: BACKEND_DIR,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const [stdout, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    proc.exited,
  ]);
  const value = stdout.trim();
  return exitCode === 0 && value !== "" ? value : undefined;
};

const base64Url = (value: Buffer | string): string =>
  Buffer.from(value).toString("base64url");

/** RS256 App JWT (GitHub accepts PKCS#1 PEMs; Convex may hold base64 of the PEM). */
const appJwt = (appId: string, privateKey: string): string => {
  const raw = privateKey.trim().replace(ESCAPED_NEWLINE, "\n");
  const pem = raw.startsWith("-----")
    ? raw
    : Buffer.from(raw, "base64").toString("utf8");
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64Url(
    JSON.stringify({
      iat: now - JWT_BACKDATE_SECONDS,
      exp: now + JWT_TTL_SECONDS,
      iss: appId,
    })
  );
  const signature = createSign("RSA-SHA256")
    .update(`${header}.${payload}`)
    .sign(pem);
  return `${header}.${payload}.${base64Url(signature)}`;
};

/** PATCH /app/hook/config: URL, JSON payloads and the signing secret. */
const updateHookConfig = async (
  jwt: string,
  config: { secret: string; url?: string }
): Promise<void> => {
  const response = await fetch(`${GITHUB_API}/app/hook/config`, {
    method: "PATCH",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${jwt}`,
      "content-type": "application/json",
      "user-agent": "handoff-setup-github-app",
      "x-github-api-version": "2022-11-28",
    },
    body: JSON.stringify({ content_type: "json", ...config }),
  });
  if (!response.ok) {
    const detail = (await response.text())
      .replaceAll(config.secret, "[redacted]")
      .slice(0, 300);
    fail(
      `GitHub rejected the webhook config (HTTP ${response.status}): ${detail}`
    );
  }
};

const newWebhookSecret = (): string =>
  randomBytes(WEBHOOK_SECRET_BYTES).toString("hex");

/** --update-webhook: re-point the existing App's webhook at --public-url. */
const updateWebhook = async (publicUrl: string): Promise<void> => {
  const [appId, privateKey, existingSecret] = await Promise.all([
    runConvexEnvGet("GITHUB_APP_ID"),
    runConvexEnvGet("GITHUB_APP_PRIVATE_KEY"),
    runConvexEnvGet("GITHUB_APP_WEBHOOK_SECRET"),
  ]);
  if (!(appId && privateKey)) {
    return fail(
      "GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY aren't set on the Convex deployment. Run `bun run setup:github-app` first."
    );
  }
  const secret = existingSecret ?? newWebhookSecret();
  const url = webhookUrl(publicUrl);
  await updateHookConfig(appJwt(appId, privateKey), { url, secret });
  console.log(`Webhook URL set to ${url}`);
  if (!existingSecret) {
    await setConvexEnv({ GITHUB_APP_WEBHOOK_SECRET: secret }, "");
  }
  console.log(
    'If the App was created without --public-url, tick "Active" under Webhook in the App settings once.'
  );
};

const PERMISSION_RANK: Record<string, number> = { read: 1, write: 2 };

/** Required permissions the App lacks (or has at a lower level). */
const missingPermissions = (granted: Record<string, unknown>): string[] =>
  Object.entries(REQUIRED_PERMISSIONS)
    .filter(
      ([name, level]) =>
        (PERMISSION_RANK[String(granted[name])] ?? 0) < PERMISSION_RANK[level]
    )
    .map(([name, level]) => `${name}: ${level}`);

/** --check: which of the events and permissions Handoff needs the existing App lacks. */
const checkEvents = async (): Promise<void> => {
  const [appId, privateKey] = await Promise.all([
    runConvexEnvGet("GITHUB_APP_ID"),
    runConvexEnvGet("GITHUB_APP_PRIVATE_KEY"),
  ]);
  if (!(appId && privateKey)) {
    return fail(
      "GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY aren't set on the Convex deployment. Run `bun run setup:github-app` first."
    );
  }
  const response = await fetch(`${GITHUB_API}/app`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${appJwt(appId, privateKey)}`,
      "user-agent": "handoff-setup-github-app",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) {
    return fail(`GitHub rejected the App lookup (HTTP ${response.status}).`);
  }
  const body: unknown = await response.json();
  const events =
    typeof body === "object" &&
    body !== null &&
    "events" in body &&
    Array.isArray(body.events)
      ? body.events.map(String)
      : [];
  const granted =
    typeof body === "object" &&
    body !== null &&
    "permissions" in body &&
    typeof body.permissions === "object" &&
    body.permissions !== null
      ? (body.permissions as Record<string, unknown>)
      : {};
  const missingPerms = missingPermissions(granted);
  if (missingPerms.length === 0) {
    console.log("The App has every permission Handoff needs.");
  } else {
    console.log(
      `The App is missing these permissions: ${missingPerms.join(", ")}`
    );
    console.log(
      "Grant them in GitHub: Settings > Developer settings > GitHub Apps > your app > Permissions & events > Repository permissions, " +
        "then accept the new permissions on each installation (Settings > Applications > Installed GitHub Apps). " +
        'Without "statuses: read", status-based CI (CircleCI, Jenkins, Vercel, ...) reads as pending and CI never passes.'
    );
  }
  const missing = REQUIRED_EVENTS.filter((event) => !events.includes(event));
  if (missing.length === 0) {
    console.log("The App is subscribed to every event Handoff needs.");
    return;
  }
  console.log(`The App is missing these events: ${missing.join(", ")}`);
  console.log(
    "Add them in GitHub: Settings > Developer settings > GitHub Apps > your app > Permissions & events > Subscribe to events.\n" +
      "Re-running the manifest flow does not change an existing App's events, so this is a manual step. " +
      "Review events also need the Pull requests permission (already granted) and installations must accept any new permission."
  );
};

/** Single-quote a value for a POSIX shell. */
const shellQuote = (value: string): string =>
  `'${value.replaceAll("'", `'\\''`)}'`;

const printCommands = (
  vars: Record<string, string>,
  privateKeyBase64: string
): void => {
  console.log(
    "\nWARNING: the commands below contain secrets. Do not share or log them.\n" +
      "Run them from packages/backend against the target deployment (add --prod).\n" +
      "GITHUB_APP_PRIVATE_KEY is base64-encoded (the backend accepts PEM or base64).\n"
  );
  for (const [name, value] of Object.entries(vars)) {
    const printed =
      name === "GITHUB_APP_PRIVATE_KEY" ? privateKeyBase64 : value;
    console.log(`bunx convex env set ${name} ${shellQuote(printed)}`);
  }
};

const main = async (): Promise<void> => {
  const options = parseOptions();
  if (options === null) {
    console.log(HELP);
    return;
  }

  if (options.check) {
    await checkEvents();
    return;
  }
  if (options.updateWebhook && options.publicUrl) {
    await updateWebhook(options.publicUrl);
    return;
  }

  const formAction = options.org
    ? `https://github.com/organizations/${options.org}/settings/apps/new`
    : "https://github.com/settings/apps/new";
  console.log(`App name: ${options.name}`);
  console.log(`Convex site URL: ${options.convexSiteUrl}`);
  console.log(`Web URL: ${options.webUrl}`);
  console.log(
    options.publicUrl
      ? `Webhook: ${webhookUrl(options.publicUrl)}`
      : "Webhook: inactive (no --public-url; GitHub can't reach localhost)"
  );

  const app = await runManifestFlow(options, formAction);
  console.log(`\nCreated GitHub App "${app.slug}": ${app.html_url}`);

  // GitHub generates a webhook secret for active hooks; otherwise set ours so
  // the webhook is signed once it's activated.
  let webhookSecret = app.webhook_secret ?? undefined;
  if (!webhookSecret) {
    webhookSecret = newWebhookSecret();
    await updateHookConfig(appJwt(String(app.id), app.pem), {
      secret: webhookSecret,
    });
  }

  const vars = {
    GITHUB_APP_ID: String(app.id),
    GITHUB_APP_SLUG: app.slug,
    GITHUB_APP_CLIENT_ID: app.client_id,
    GITHUB_APP_CLIENT_SECRET: app.client_secret,
    GITHUB_APP_PRIVATE_KEY: app.pem,
    GITHUB_APP_WEBHOOK_SECRET: webhookSecret,
  };
  const privateKeyBase64 = Buffer.from(app.pem).toString("base64");

  if (options.print) {
    printCommands(vars, privateKeyBase64);
  } else {
    console.log("Setting Convex env vars (packages/backend):");
    await setConvexEnv(vars, privateKeyBase64);
  }

  console.log(
    `\nInstall the app on your account or org:\n  https://github.com/apps/${app.slug}/installations/new`
  );
  if (!options.publicUrl) {
    console.log(
      "\nSignals: the App webhook is inactive. With a public URL (`bun run dev --tunnel`), run\n" +
        "  bun run setup:github-app --update-webhook --public-url <url>\n" +
        'then tick "Active" under Webhook in the App settings.'
    );
  }
};

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(
      `\nError: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exit(1);
  }
}
