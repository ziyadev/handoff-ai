/**
 * Handoff desktop host: the supervisor the Tauri shell runs with its bundled
 * bun (`bun host.js`). See docs/desktop-local-design.md.
 *
 *   HANDOFF_DATA_DIR       per-user state (Convex db, secrets, logs, sandboxes)
 *   HANDOFF_RESOURCES_DIR  files shipped with the app (backend binary, web, push bundle)
 *   HANDOFF_EXIT_ON_STDIN_CLOSE=1  stop when stdin closes or reads "shutdown"
 *                          (set by the Tauri shell, so the host never outlives it)
 *
 * Starts, in order: the Convex local backend (:13210/:13211), its env vars and
 * functions, the local runtime (:14337) and the web app (:14000), then prints
 * `HANDOFF_READY <url>` (after `HANDOFF_ONBOARDING <url>` when the first-run
 * onboarding still has to run: the shell opens that URL in a small window
 * first). Progress goes to stdout as `HANDOFF_STATUS <text>`,
 * a fatal error as `HANDOFF_ERROR <text>`, a desktop notification as
 * `HANDOFF_NOTIFY <json>` (notifications.ts); logs go to stderr and
 * `<dataDir>/logs/host.log`.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { format } from "node:util";
import {
  CONVEX_SITE_URL,
  READY_PREFIX,
  RUNTIME_PORT,
  RUNTIME_URL,
  resolvePaths,
  WEB_PORT,
  WEB_URL,
} from "./config.ts";
import {
  fillRoutineWhenWords,
  formsToApps,
  moveMemoryIntoFiles,
  pushFunctions,
  runFunction,
  setDeploymentEnv,
} from "./convex-admin.ts";
import type { ConvexBackend } from "./convex-backend.ts";
import { startConvexBackend } from "./convex-backend.ts";
import type { CrashReporter } from "./crash-reports.ts";
import {
  appVersion,
  builtInDsn,
  CRASH_REPORTS_GLOBAL,
  crashTestRoutes,
  createCrashReporter,
  hostCrashInput,
} from "./crash-reports.ts";
import { fileActionRoutes } from "./file-actions.ts";
import { githubSetupRoutes } from "./github-setup.ts";
import { installCrashGuards, watchHealth } from "./health.ts";
import type { DesktopSignIn } from "./local-account.ts";
import { DESKTOP_SIGN_IN_GLOBAL, ensureLocalAccount } from "./local-account.ts";
import { errorMessage, log, openLog, status } from "./log.ts";
import { isPortFree, sleep } from "./net.ts";
import { watchNotifications } from "./notifications.ts";
import { onboardingNeeded } from "./onboarding.ts";
import { watchPhoneGateway } from "./phone-gateway.ts";
import { routineFileRoutes } from "./routine-files.ts";
import { watchRoutines } from "./routine-watch.ts";
import type { LocalRuntime } from "./runtime.ts";
import { startLocalRuntime } from "./runtime.ts";
import { loadSecrets } from "./secrets.ts";
import { withRetryingServe } from "./serve-retry.ts";
import { ACTIVITY_SNAPSHOTS_DIR, SnapshotStore } from "./snapshot-store.ts";
import { startWebServer } from "./web.ts";

const JWKS_ATTEMPTS = 10;
const JWKS_RETRY_MS = 500;
/**
 * How long a start waits for the last host to let go of its ports: after
 * an update, the new app can start while the old host is still exiting.
 */
const PORTS_FREE_WAIT_MS = 20_000;
const PORTS_FREE_POLL_MS = 250;
/**
 * Exits even if stopping hangs (the runtime and backend each bound their
 * own stop at about 5 s); the shell kills the host a little later anyway.
 */
const SHUTDOWN_DEADLINE_MS = 8000;

const ERROR_PREFIX = "HANDOFF_ERROR";
const ONBOARDING_PREFIX = "HANDOFF_ONBOARDING";
const ONBOARDING_PATH = "/onboarding";
const SHUTDOWN_COMMAND = "shutdown";
/** The shell's Stop shortcut (src-tauri desktop.rs): agents stop using apps. */
const DESKTOP_STOP_COMMAND = "desktop-stop";
/** `HANDOFF_DESKTOP {"using","paused","stopped","overlay"}`: the shell's bar. */
const DESKTOP_PREFIX = "HANDOFF_DESKTOP";

let backend: ConvexBackend | undefined;
let runtime: LocalRuntime | undefined;
let shuttingDown = false;
let stopNotifications: (() => void) | undefined;
let stopRoutines: (() => void) | undefined;
let stopPhone: (() => void) | undefined;
let web: { stop: () => void } | undefined;
let stopCrashPending: (() => void) | undefined;

/** In-process servers (runtime, web) log through console: keep it in host.log. */
const routeConsoleToLog = (): void => {
  const scopes = {
    debug: "app",
    error: "app:error",
    info: "app",
    log: "app",
    warn: "app:warn",
  } as const;
  for (const [method, scope] of Object.entries(scopes)) {
    console[method as keyof typeof scopes] = (...args: unknown[]) => {
      log(scope, format(...args));
    };
  }
};

let shutdownDone: Promise<never> | undefined;

/** Stops everything once; later calls (stdin "end" then "close", signals) wait for it. */
const shutdown = (code: number, reason: string): Promise<never> => {
  shutdownDone ??= (async () => {
    shuttingDown = true;
    stopNotifications?.();
    stopRoutines?.();
    stopPhone?.();
    stopCrashPending?.();
    log("host", `shutting down (${reason})`);
    // The app's port goes first: a relaunched app (an update) binds it
    // while the rest still stops.
    try {
      web?.stop();
    } catch (error) {
      log("host", `stopping the web app failed: ${errorMessage(error)}`);
    }
    // Side by side: the backend is the one process that would outlive us.
    const stopped = Promise.allSettled([runtime?.stop(), backend?.stop()]);
    const results = await Promise.race([
      stopped,
      sleep(SHUTDOWN_DEADLINE_MS).then(() => undefined),
    ]);
    if (!results) {
      log("host", `still stopping after ${SHUTDOWN_DEADLINE_MS} ms; exiting`);
    }
    for (const result of results ?? []) {
      if (result.status === "rejected") {
        log("host", `stop failed: ${errorMessage(result.reason)}`);
      }
    }
    return process.exit(code);
  })();
  return shutdownDone;
};

const fail = async (message: string): Promise<never> => {
  log("host", `fatal: ${message}`);
  process.stdout.write(`${ERROR_PREFIX} ${message.split("\n")[0]}\n`);
  return await shutdown(1, "fatal error");
};

const watchStdin = (): void => {
  let buffered = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    buffered += chunk;
    if (buffered.includes(DESKTOP_STOP_COMMAND)) {
      const state = runtime?.desktopStop();
      log("host", `desktop: Stop pressed (${JSON.stringify(state)})`);
      buffered = buffered.replaceAll(DESKTOP_STOP_COMMAND, "");
    }
    if (buffered.includes(SHUTDOWN_COMMAND)) {
      shutdown(0, "shutdown requested");
    }
    buffered = buffered.slice(-DESKTOP_STOP_COMMAND.length);
  });
  process.stdin.on("end", () => shutdown(0, "stdin closed"));
  process.stdin.on("close", () => shutdown(0, "stdin closed"));
  process.stdin.resume();
};

/**
 * Every way the host is asked to stop ends in `shutdown`, which stops the
 * agents (runtime.stop) before exiting. Windows: Ctrl+C is SIGINT, closing
 * the console SIGHUP, Ctrl+Break SIGBREAK.
 */
const STOP_SIGNALS: readonly NodeJS.Signals[] =
  process.platform === "win32"
    ? ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]
    : ["SIGINT", "SIGTERM", "SIGHUP"];

const installSignalHandlers = (): void => {
  for (const signal of STOP_SIGNALS) {
    process.on(signal, () => shutdown(0, signal));
  }
  if (process.env.HANDOFF_EXIT_ON_STDIN_CLOSE === "1") {
    watchStdin();
  }
};

/**
 * The runtime and web app run in this process: their ports must be free.
 * A host that is still exiting (the app restarting for an update) gets
 * PORTS_FREE_WAIT_MS to let go of them.
 */
const assertPortsFree = async (): Promise<void> => {
  const deadline = Date.now() + PORTS_FREE_WAIT_MS;
  for (const [port, what] of [
    [WEB_PORT, "the web app"],
    [RUNTIME_PORT, "the agent runtime"],
  ] as const) {
    let waited = false;
    // biome-ignore lint/performance/noAwaitInLoops: two ports, checked in order
    while (!(await isPortFree(port))) {
      if (Date.now() >= deadline) {
        throw new Error(
          `Port ${port} (${what}) is already in use. Another Handoff may still be running, or another program uses it; quit it and start Handoff again.`
        );
      }
      if (!waited) {
        waited = true;
        log("host", `port ${port} (${what}) is busy; waiting for it`);
      }
      await sleep(PORTS_FREE_POLL_MS);
    }
  }
};

/**
 * Creates the sign-in token key before the app opens. Left to the first
 * sign-up, parallel requests can each create a key, and Convex then rejects
 * the session token ("kid does not match any key in the JWKS").
 */
const ensureSigningKey = async (): Promise<void> => {
  const url = `${CONVEX_SITE_URL}/api/auth/convex/jwks`;
  for (let attempt = 1; attempt <= JWKS_ATTEMPTS; attempt += 1) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: retries, one at a time.
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
      log("host", `signing key: HTTP ${response.status}`);
    } catch (error) {
      log("host", `signing key: ${errorMessage(error)}`);
    }
    await new Promise((done) => setTimeout(done, JWKS_RETRY_MS));
  }
};

type Route = (request: Request) => Promise<Response | undefined>;

/** The first route that answers. */
const hostRoutes =
  (...routes: Route[]): Route =>
  async (request) => {
    let found: Response | undefined;
    for (const route of routes) {
      // biome-ignore lint/performance/noAwaitInLoops: first match wins, in order.
      found = await route(request);
      if (found) {
        break;
      }
    }
    return found;
  };

/**
 * The opt-in crash reports (crash-reports.ts), also handed to the web
 * server in this process (routes/api/desktop/crash-reports.ts).
 */
const startCrashReports = (
  dataDir: string,
  resourcesDir: string
): CrashReporter => {
  const reporter = createCrashReporter({
    appVersion: appVersion(),
    appRoots: [resourcesDir],
    dataDir,
    dsn: builtInDsn(),
    log: (message) => log("host", message),
    webOrigin: WEB_URL,
  });
  (globalThis as Record<symbol, unknown>)[CRASH_REPORTS_GLOBAL] = reporter;
  return reporter;
};

/**
 * The app's temp files (login flows, merges, downloads, and those of every
 * process it starts) go in `<dataDir>/tmp`, never the system's temp
 * folder: `os.tmpdir()` and child processes read these variables.
 */
const useAppTempFolder = (dataDir: string): void => {
  const tmp = join(dataDir, "tmp");
  mkdirSync(tmp, { recursive: true });
  process.env.TMPDIR = tmp;
  process.env.TEMP = tmp;
  process.env.TMP = tmp;
};

const start = async (): Promise<void> => {
  const paths = resolvePaths();
  // Routine checks find their runner here (watcher-sandbox.ts).
  process.env.HANDOFF_RESOURCES_DIR ??= paths.resourcesDir;
  mkdirSync(paths.dataDir, { recursive: true });
  useAppTempFolder(paths.dataDir);
  const logFile = openLog(paths.dataDir);
  routeConsoleToLog();
  const crashReports = startCrashReports(paths.dataDir, paths.resourcesDir);
  installCrashGuards((kind, value) =>
    crashReports.capture(hostCrashInput(kind, value))
  );
  installSignalHandlers();
  log(
    "host",
    `data ${paths.dataDir}, resources ${paths.resourcesDir}, log ${logFile}`
  );

  const secrets = loadSecrets(paths.dataDir);
  await assertPortsFree();

  status("Starting the database");
  backend = await startConvexBackend({
    binary: paths.convexBinary,
    dataDir: paths.dataDir,
    instanceSecret: secrets.CONVEX_INSTANCE_SECRET,
    onUnexpectedExit: (reason) => {
      if (!shuttingDown) {
        fail(reason);
      }
    },
  });

  status("Configuring the backend");
  // Before the push: convex.config.ts validates required env vars at push time.
  await setDeploymentEnv(backend.adminKey, {
    SITE_URL: WEB_URL,
    BETTER_AUTH_SECRET: secrets.BETTER_AUTH_SECRET,
    INTEGRATIONS_ENC_KEY: secrets.INTEGRATIONS_ENC_KEY,
    SERVICE_SECRET: secrets.SERVICE_SECRET,
    HARNESS_WORKER_URL: RUNTIME_URL,
    LLM_GATEWAY_URL: `${RUNTIME_URL}/llm/v1`,
    // Workers run on this machine: they reach /mcp over plain http.
    HANDOFF_MCP_INTERNAL_URL: CONVEX_SITE_URL,
    HANDOFF_DESKTOP: "1",
    HANDOFF_OS: process.platform,
    // Turns marked running before now died with the last run of the app:
    // the next event restarts them instead of waiting minutes for the
    // watchdog (a crash or a kill mid-turn).
    HANDOFF_STARTED_AT: String(Date.now()),
  });

  status("Updating the backend functions");
  await pushFunctions({
    adminKey: backend.adminKey,
    dataDir: paths.dataDir,
    pushRequestFile: paths.pushRequest,
  });

  status("Preparing sign-in");
  await ensureSigningKey();

  status("Setting up your account");
  const signIn = await ensureLocalAccount(backend.adminKey, secrets);
  // Default roles still worded for GitHub get the local-folder wording,
  // roles from before the ask-first list get theirs and the old dev-only
  // escalation conditions are reworded; what a person wrote is never
  // touched (teamSeed.ts).
  await runFunction(backend.adminKey, "teamSeed:refreshDesktopRoleText").catch(
    (error: unknown) =>
      log("host", `refreshing role text failed: ${errorMessage(error)}`)
  );
  // Notes agents saved the old way move into their MEMORY.md (agent files).
  // Nobody runs migrations by hand on desktop; it is safe on every start and
  // pages through the rest in the background, so startup doesn't wait.
  moveMemoryIntoFiles(backend.adminKey)
    .then((moved) => {
      if (moved > 0) {
        log("host", `moved ${moved} memory notes into MEMORY.md`);
      }
    })
    .catch((error: unknown) =>
      log(
        "host",
        `moving memory into agent files failed: ${errorMessage(error)}`
      )
    );

  fillRoutineWhenWords(backend.adminKey).catch((error: unknown) =>
    log("host", `routine words migration failed: ${errorMessage(error)}`)
  );
  formsToApps(backend.adminKey).catch((error: unknown) =>
    log("host", `forms to apps migration failed: ${errorMessage(error)}`)
  );

  status("Starting the agent runtime");
  const { adminKey } = backend;
  // A port check or the last host can hold the port a moment longer.
  const started = await withRetryingServe(
    () =>
      startLocalRuntime({
        credKey: secrets.CRED_KEY,
        dataDir: paths.dataDir,
        serviceSecret: secrets.SERVICE_SECRET,
        resourcesDir: paths.resourcesDir,
        onRunFailure: (note) =>
          crashReports.capture({ source: "agent-run", ...note }),
        extraRoutes: hostRoutes(
          githubSetupRoutes(adminKey),
          crashTestRoutes(),
          // Folder routines' file moves (move_file and Undo).
          routineFileRoutes(secrets.SERVICE_SECRET),
          // Agents' file changes with their way back (Activity's Undo).
          fileActionRoutes(secrets.SERVICE_SECRET, {
            snapshots: new SnapshotStore(
              join(paths.dataDir, ACTIVITY_SNAPSHOTS_DIR)
            ),
          })
        ),
        onDesktopState: (state, overlay) => {
          process.stdout.write(
            `${DESKTOP_PREFIX} ${JSON.stringify({ ...state, overlay })}\n`
          );
        },
      }),
    {
      onRetry: () => log("runtime", `port ${RUNTIME_PORT} is busy; retrying`),
    }
  );
  runtime = started.result;
  // Turns that were running when the app last quit died with it: they start
  // again now that the runtime (the model gateway) is up, so a message sent
  // just before a crash is answered instead of waiting for the watchdog.
  // Approvals pending or answered across the restart are brought back too
  // (approvalRestart.ts, which this schedules).
  runFunction(adminKey, "orchestratorWake:recoverAfterRestart")
    .then((replaced) => {
      if (typeof replaced === "number" && replaced > 0) {
        log("host", `restarted ${replaced} interrupted agent turns`);
      }
    })
    .catch((error: unknown) =>
      log("host", `restarting interrupted turns failed: ${errorMessage(error)}`)
    );

  status("Starting the app");
  if (signIn) {
    (globalThis as { [DESKTOP_SIGN_IN_GLOBAL]?: DesktopSignIn })[
      DESKTOP_SIGN_IN_GLOBAL
    ] = signIn;
  }
  web = await startWebServer(paths.webEntry);

  status("Almost there");
  // Only the shell reads stdout: the window opens signed in. The log gets
  // the plain URL, never the key.
  const signInUrl = (redirect?: string): string => {
    if (!signIn) {
      return `${WEB_URL}${redirect ?? ""}`;
    }
    const search = new URLSearchParams({ key: signIn.key });
    if (redirect) {
      search.set("redirect", redirect);
    }
    return `${WEB_URL}/api/desktop/sign-in?${search.toString()}`;
  };
  if (await onboardingNeeded(signIn)) {
    process.stdout.write(
      `${ONBOARDING_PREFIX} ${signInUrl(ONBOARDING_PATH)}\n`
    );
  }
  process.stdout.write(`${READY_PREFIX} ${signInUrl()}\n`);
  log("host", `ready: ${WEB_URL}`);
  watchHealth();
  // Desktop notifications agents and the inbox queue (notifications.ts).
  stopNotifications = watchNotifications(backend.adminKey);
  // Folder routines: watch their folders, start a run per new file.
  stopRoutines = watchRoutines(backend.adminKey, paths.dataDir);
  // Handoff on your phone: listens on the network only while a phone is
  // paired or a pairing code is live (phone-gateway.ts).
  stopPhone = watchPhoneGateway({
    adminKey: backend.adminKey,
    dataDir: paths.dataDir,
    signIn,
  });
  // Panics the shell left (src-tauri/src/crash.rs): sent if on, else deleted.
  stopCrashPending = crashReports.watchPending();
};

start().catch((error: unknown) => {
  log("host", errorMessage(error));
  return fail(error instanceof Error ? error.message : String(error));
});
