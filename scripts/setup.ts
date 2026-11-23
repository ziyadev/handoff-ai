/**
 * Local dev bootstrap. Devbox's init_hook runs it on every `devbox shell` /
 * `devbox run` (so it must stay fast and quiet when there is nothing to do);
 * run it by hand outside Devbox the same way.
 *
 *   bun scripts/setup.ts            dependencies + env files
 *   bun scripts/setup.ts --convex   also sets the missing Convex env vars
 *                                   (`devbox run setup`)
 *
 * - `bun install` when node_modules is missing or bun.lock changed since the
 *   last install done here.
 * - apps/web/.env.local from apps/web/.env.example (local Convex URLs).
 * - packages/runtime/.env from its .env.example, with fresh SERVICE_SECRET and
 *   CRED_KEY.
 * - --convex: on the deployment linked in packages/backend/.env.local, sets
 *   SITE_URL, HARNESS_WORKER_URL, BETTER_AUTH_SECRET and INTEGRATIONS_ENC_KEY
 *   when missing, and SERVICE_SECRET to the value in packages/runtime/.env.
 *   Linking the deployment needs a Convex login, so it stays a manual step
 *   (README > First run, step 2).
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const BACKEND_DIR = join(ROOT, "packages/backend");
const LOCKFILE = join(ROOT, "bun.lock");
/** Hash of the bun.lock the last `bun install` here ran against. */
const LOCK_STAMP = join(ROOT, "node_modules/.handoff-bun-lock.sha256");
const WEB_ENV = "apps/web/.env.local";
const WEB_ENV_EXAMPLE = "apps/web/.env.example";
const RUNTIME_ENV = "packages/runtime/.env";
const RUNTIME_ENV_EXAMPLE = "packages/runtime/.env.example";
const BACKEND_ENV = "packages/backend/.env.local";
const SECRET_BYTES = 32;
const CONVEX_ATTEMPTS = 5;
const SERVICE_SECRET_LINE = /^SERVICE_SECRET=(?<value>.*)$/mu;
const CRED_KEY_LINE = /^CRED_KEY=.*$/mu;
const NAME_LINE = /\r?\n/u;
const SITE_URL = "http://localhost:4000";
/** The web port before it moved to 4000; a SITE_URL still on it is updated. */
const OLD_SITE_URL = "http://localhost:3000";
const withConvex = process.argv.slice(2).includes("--convex");

const say = (message: string): void => {
  process.stdout.write(`setup | ${message}\n`);
};

const fail = (message: string): never => {
  process.stderr.write(`setup | ${message}\n`);
  process.exit(1);
};

const secret = (): string => randomBytes(SECRET_BYTES).toString("base64");

const lockHash = (): string =>
  createHash("sha256").update(readFileSync(LOCKFILE)).digest("hex");

const installDependencies = (): void => {
  const hash = lockHash();
  const upToDate =
    existsSync(LOCK_STAMP) && readFileSync(LOCK_STAMP, "utf8").trim() === hash;
  if (upToDate) {
    return;
  }
  say("bun.lock changed (or first run): bun install");
  const result = spawnSync("bun", ["install"], { cwd: ROOT, stdio: "inherit" });
  if (result.status !== 0) {
    fail("bun install failed.");
  }
  writeFileSync(LOCK_STAMP, `${hash}\n`);
};

const createWebEnv = (): void => {
  if (existsSync(join(ROOT, WEB_ENV))) {
    return;
  }
  writeFileSync(
    join(ROOT, WEB_ENV),
    readFileSync(join(ROOT, WEB_ENV_EXAMPLE), "utf8")
  );
  say(`created ${WEB_ENV} (local Convex URLs)`);
};

const createRuntimeEnv = (): void => {
  if (existsSync(join(ROOT, RUNTIME_ENV))) {
    return;
  }
  const env = readFileSync(join(ROOT, RUNTIME_ENV_EXAMPLE), "utf8")
    .replace(SERVICE_SECRET_LINE, `SERVICE_SECRET=${secret()}`)
    .replace(CRED_KEY_LINE, `CRED_KEY=${secret()}`);
  writeFileSync(join(ROOT, RUNTIME_ENV), env);
  say(`created ${RUNTIME_ENV} (fresh SERVICE_SECRET and CRED_KEY)`);
};

/**
 * Runs the Convex CLI in packages/backend. Each call starts the local backend
 * on demand, and that binary sometimes panics at startup (README >
 * Troubleshooting, `tsc_now.rs`), so a failed call is retried before giving up.
 */
const convex = (args: string[], input?: string): string | null => {
  let stderr = "";
  for (let attempt = 1; attempt <= CONVEX_ATTEMPTS; attempt += 1) {
    const result = spawnSync("bunx", ["convex", ...args], {
      cwd: BACKEND_DIR,
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (result.status === 0) {
      return result.stdout;
    }
    ({ stderr } = result);
  }
  process.stderr.write(stderr);
  return null;
};

const setConvexEnv = (name: string, value: string): void => {
  // Through stdin, so the value never shows up in the process list.
  if (convex(["env", "set", name], value) === null) {
    fail(`convex env set ${name} failed.`);
  }
  say(`set Convex env ${name}`);
};

const configureConvex = (): void => {
  if (!existsSync(join(ROOT, BACKEND_ENV))) {
    say(
      `${BACKEND_ENV} is missing: link the local Convex deployment first (README > First run, step 2), then rerun \`devbox run setup\`.`
    );
    return;
  }
  const names = convex(["env", "list", "--names-only"]);
  if (names === null) {
    fail("convex env list failed.");
  }
  const existing = new Set(
    (names ?? "").split(NAME_LINE).map((name) => name.trim())
  );
  const defaults: Record<string, () => string> = {
    SITE_URL: () => SITE_URL,
    HARNESS_WORKER_URL: () => "http://localhost:1337",
    BETTER_AUTH_SECRET: secret,
    INTEGRATIONS_ENC_KEY: secret,
  };
  for (const [name, value] of Object.entries(defaults)) {
    if (!existing.has(name)) {
      setConvexEnv(name, value());
    }
  }
  if (
    existing.has("SITE_URL") &&
    convex(["env", "get", "SITE_URL"])?.trim() === OLD_SITE_URL
  ) {
    setConvexEnv("SITE_URL", SITE_URL);
  }
  const runtimeEnv = readFileSync(join(ROOT, RUNTIME_ENV), "utf8");
  const serviceSecret = SERVICE_SECRET_LINE.exec(runtimeEnv)?.groups?.value;
  if (!serviceSecret) {
    fail(`${RUNTIME_ENV} has no SERVICE_SECRET.`);
    return;
  }
  const current = convex(["env", "get", "SERVICE_SECRET"])?.trim();
  if (current !== serviceSecret) {
    setConvexEnv("SERVICE_SECRET", serviceSecret);
  }
  say("Convex env is ready.");
};

installDependencies();
createWebEnv();
createRuntimeEnv();
if (withConvex) {
  configureConvex();
} else if (!existsSync(join(ROOT, BACKEND_ENV))) {
  say(
    `${BACKEND_ENV} is missing: run the one-time Convex setup (README > Dev environment (devbox)).`
  );
}
