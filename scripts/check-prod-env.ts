/**
 * `bun run check:prod-env -- <convex env flags>`: verify that a Convex
 * deployment has the env vars that keep it safe in production, e.g.
 * `bun run check:prod-env -- --prod`. Runs `bunx convex env list` in
 * packages/backend and never prints a value. Exits 1 when anything is wrong.
 */
import { join } from "node:path";
import { argv, spawn } from "bun";

const BACKEND_DIR = join(import.meta.dirname, "../packages/backend");
const PLACEHOLDER_PATTERN = /localhost|127\.0\.0\.1|REPLACE/iu;
const ENV_LINE = /^(?<name>[A-Za-z_][A-Za-z0-9_]*)=(?<value>.*)$/u;

/** Every required variable, with why it matters when it is missing. */
const REQUIRED = {
  SITE_URL: "auth callbacks and links would point at the wrong origin",
  BETTER_AUTH_SECRET: "sessions cannot be signed safely",
  SERVICE_SECRET: "Convex could not authenticate to the worker",
  HARNESS_WORKER_URL: "Convex could not reach the worker",
  OPENROUTER_API_KEY: "the orchestrator has no model key",
  SIGNUP_ALLOWED_DOMAINS:
    "anyone could sign up and spend the orchestrator's model key",
  GITHUB_APP_ID: "the GitHub App is not configured",
  GITHUB_APP_SLUG: "the GitHub App install link would break",
  GITHUB_APP_CLIENT_ID: "GitHub sign-in and user tokens would break",
  GITHUB_APP_CLIENT_SECRET: "GitHub sign-in and user tokens would break",
  GITHUB_APP_PRIVATE_KEY: "the app could not mint installation tokens",
  GITHUB_APP_WEBHOOK_SECRET: "GitHub webhooks could not be verified",
  INTEGRATIONS_ENC_KEY: "integration credentials could not be encrypted",
  RESEND_API_KEY: "verification and notification emails could not be sent",
  EMAIL_FROM: "emails would have no sender address",
} as const;

/** Variables that must hold an exact value. */
const EXACT = {
  REQUIRE_EMAIL_VERIFICATION: {
    value: "true",
    reason: "unverified addresses could sign in",
  },
  RESEND_TEST_MODE: {
    value: "false",
    reason: "real emails would be skipped or redirected",
  },
} as const;

/** Variables that must be public https URLs. */
const HTTPS_URLS = ["SITE_URL", "HARNESS_WORKER_URL"] as const;

const unquote = (value: string): string => {
  const trimmed = value.trim();
  const [quote] = trimmed;
  if (
    trimmed.length >= 2 &&
    (quote === '"' || quote === "'") &&
    trimmed.endsWith(quote)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

const parseEnvList = (output: string): Record<string, string> => {
  const vars: Record<string, string> = {};
  for (const line of output.split("\n")) {
    const match = ENV_LINE.exec(line.trim());
    const name = match?.groups?.name;
    if (name !== undefined) {
      vars[name] = unquote(match?.groups?.value ?? "");
    }
  }
  return vars;
};

/** Returns one problem per line; an empty list means the env is fine. */
export const checkEnv = (vars: Record<string, string>): string[] => {
  const problems: string[] = [];
  for (const [name, reason] of Object.entries(REQUIRED)) {
    if (!vars[name]?.trim()) {
      problems.push(`missing ${name}: ${reason}`);
    }
  }
  for (const [name, { value, reason }] of Object.entries(EXACT)) {
    if (vars[name] !== value) {
      problems.push(`${name} must be ${value}: ${reason}`);
    }
  }
  for (const name of HTTPS_URLS) {
    const value = vars[name]?.trim();
    if (!value) {
      continue;
    }
    if (!value.startsWith("https://") || PLACEHOLDER_PATTERN.test(value)) {
      problems.push(
        `${name} must be a public https:// URL (no localhost, 127.0.0.1 or REPLACE placeholder)`
      );
    }
  }
  return problems;
};

const main = async (): Promise<number> => {
  const proc = spawn(
    ["bunx", "convex", "env", "list", "--include-values", ...argv.slice(2)],
    {
      cwd: BACKEND_DIR,
      stdout: "pipe",
      stderr: "pipe",
    }
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    // stderr from convex does not contain env values.
    process.stderr.write(`convex env list failed (exit ${code})\n${stderr}`);
    return 1;
  }
  const problems = checkEnv(parseEnvList(stdout));
  if (problems.length === 0) {
    process.stdout.write("ok\n");
    return 0;
  }
  process.stdout.write(
    `${problems.join("\n")}\n${problems.length} problem(s)\n`
  );
  return 1;
};

if (import.meta.main) {
  process.exit(await main());
}
