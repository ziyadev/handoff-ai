import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { CONVEX_URL } from "./config.ts";
import { log } from "./log.ts";

/**
 * Convex admin API, as the convex CLI calls it (convex/dist/cjs/cli/lib):
 * `deploy2.js` (start_push / wait_for_schema / finish_push), `env.js`
 * (update_environment_variables), `utils/utils.js` (deploymentFetch headers).
 */

const SCHEMA_WAIT_MS = 10_000;
/** Index backfills on a large database can take a while; don't wait forever. */
const SCHEMA_DEADLINE_MS = 30 * 60 * 1000;
const BROTLI_QUALITY = 4;

interface PushRequest {
  adminKey: string;
  appDefinition?: { udfServerVersion?: string };
  dryRun: boolean;
}

interface SchemaStatus {
  componentPath?: string | null;
  error?: string;
  tableName?: string | null;
  type: "inProgress" | "failed" | "raceDetected" | "complete";
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const adminFetch = async (
  adminKey: string,
  path: string,
  body: string,
  opts: { brotli?: boolean; clientVersion?: string } = {}
): Promise<unknown> => {
  const headers: Record<string, string> = {
    Authorization: `Convex ${adminKey}`,
    "Content-Type": "application/json",
    "Convex-Client": `npm-cli-${opts.clientVersion ?? "1.51.0"}`,
  };
  let payload: string | Buffer = body;
  if (opts.brotli) {
    headers["Content-Encoding"] = "br";
    payload = brotliCompressSync(body, {
      params: {
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
        [zlibConstants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
      },
    });
  }
  const response = await fetch(`${CONVEX_URL}${path}`, {
    method: "POST",
    headers,
    body: payload,
  });
  const text = await response.text();
  if (!response.ok) {
    let message = text;
    try {
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed) && typeof parsed.message === "string") {
        message = `${String(parsed.code ?? response.status)}: ${parsed.message}`;
      }
    } catch {
      // Not JSON: keep the raw text.
    }
    throw new Error(
      `Convex ${path} failed (HTTP ${response.status}): ${message}`
    );
  }
  return text ? JSON.parse(text) : null;
};

/** `convex env set` for several variables at once (null removes one). */
export const setDeploymentEnv = async (
  adminKey: string,
  vars: Record<string, string | null>
): Promise<void> => {
  const changes = Object.entries(vars).map(([name, value]) => ({
    name,
    value,
  }));
  await adminFetch(
    adminKey,
    "/api/update_environment_variables",
    JSON.stringify({ changes })
  );
  log("convex", `set ${changes.length} deployment env vars`);
};

const waitForSchema = async (
  adminKey: string,
  schemaChange: unknown,
  clientVersion: string | undefined
): Promise<void> => {
  const deadline = Date.now() + SCHEMA_DEADLINE_MS;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: long-poll, one request at a time
    const status = (await adminFetch(
      adminKey,
      "/api/deploy2/wait_for_schema",
      JSON.stringify({
        adminKey,
        schemaChange,
        timeoutMs: SCHEMA_WAIT_MS,
        dryRun: false,
      }),
      { clientVersion }
    )) as SchemaStatus;
    switch (status.type) {
      case "complete":
        return;
      case "failed": {
        const where = [status.componentPath, status.tableName]
          .filter(Boolean)
          .join(" / ");
        throw new Error(
          `Schema validation failed${where ? ` (${where})` : ""}: ${status.error ?? "unknown error"}`
        );
      }
      case "raceDetected":
        throw new Error("The schema was overwritten by another push.");
      default:
        log("convex", "waiting for schema validation and index backfills");
    }
  }
  throw new Error("Timed out waiting for the Convex schema to validate.");
};

/**
 * Pushes the prebuilt Convex functions (`convex-push.json`, written at build
 * time by `convex deploy --push-all-modules --write-push-request`) unless the
 * same bundle was already pushed to this data dir.
 */
export const pushFunctions = async (opts: {
  adminKey: string;
  dataDir: string;
  pushRequestFile: string;
}): Promise<"pushed" | "unchanged"> => {
  if (!existsSync(opts.pushRequestFile)) {
    throw new Error(
      `The Convex functions bundle is missing: ${opts.pushRequestFile}`
    );
  }
  const raw = readFileSync(opts.pushRequestFile, "utf8");
  const hash = createHash("sha256").update(raw).digest("hex");
  const stampFile = join(opts.dataDir, "convex", "pushed-bundle.sha256");
  if (
    existsSync(stampFile) &&
    readFileSync(stampFile, "utf8").trim() === hash
  ) {
    log("convex", "functions unchanged since the last push");
    return "unchanged";
  }
  const request = JSON.parse(raw) as PushRequest;
  request.adminKey = opts.adminKey;
  request.dryRun = false;
  const clientVersion = request.appDefinition?.udfServerVersion;

  log("convex", "pushing functions (start_push)");
  const startPush = await adminFetch(
    opts.adminKey,
    "/api/deploy2/start_push",
    JSON.stringify(request),
    { brotli: true, clientVersion }
  );
  if (!isRecord(startPush)) {
    throw new Error("Convex start_push returned an unexpected response.");
  }
  await waitForSchema(opts.adminKey, startPush.schemaChange, clientVersion);
  await adminFetch(
    opts.adminKey,
    "/api/deploy2/finish_push",
    JSON.stringify({
      adminKey: opts.adminKey,
      startPush,
      dryRun: false,
      message: "Handoff desktop",
    }),
    { brotli: true, clientVersion }
  );
  writeFileSync(stampFile, `${hash}\n`);
  log("convex", "functions pushed");
  return "pushed";
};

/**
 * Runs a deployment function with the admin key (internal ones included,
 * like `convex run`) and returns its value. Throws on any failure.
 */
export const runFunction = async (
  adminKey: string,
  path: string,
  args: Record<string, unknown> = {}
): Promise<unknown> => {
  const response = await fetch(`${CONVEX_URL}/api/function`, {
    method: "POST",
    headers: {
      Authorization: `Convex ${adminKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ path, format: "json", args }),
  });
  const body: unknown = await response.json().catch(() => null);
  const ok =
    response.ok &&
    typeof body === "object" &&
    body !== null &&
    "status" in body &&
    body.status === "success";
  if (!ok) {
    throw new Error(
      `${path} failed (HTTP ${response.status}): ${JSON.stringify(body).slice(0, 200)}`
    );
  }
  return "value" in body ? body.value : null;
};

/**
 * Moves notes agents saved the old way into their MEMORY.md (agent files;
 * migrations.ts memoryToFilesNow). Safe on every start: one page now, the
 * rest in the background. Returns how many moved in this page.
 */
export const moveMemoryIntoFiles = async (
  adminKey: string
): Promise<number> => {
  const result = await runFunction(adminKey, "migrations:memoryToFilesNow");
  return typeof result === "object" && result !== null && "moved" in result
    ? Number(result.moved)
    : 0;
};

/**
 * Gives routines saved before the single "When…" box their words and
 * preview (migrations.ts routineWhenWordsNow). Safe on every start.
 */
export const fillRoutineWhenWords = async (adminKey: string): Promise<void> => {
  await runFunction(adminKey, "migrations:routineWhenWordsNow");
};

/**
 * Turns forms made before apps into apps (migrations.ts formsToAppsNow):
 * their versions become app definitions. Safe on every start.
 */
export const formsToApps = async (adminKey: string): Promise<void> => {
  await runFunction(adminKey, "migrations:formsToAppsNow");
};
