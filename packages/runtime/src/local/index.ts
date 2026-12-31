/**
 * The harness runtime on the user's computer (docs/desktop-local-design.md).
 * Serves the same HTTP API as the Cloudflare Worker (`../worker.ts`) on
 * 127.0.0.1, with Durable Objects, their storage and alarms, containers and
 * R2 replaced by local stand-ins (`./platform`). Harness CLIs run as host
 * processes in per-run sandbox directories. `/llm/*` is the LLM gateway that
 * lets the orchestrator use the user's Claude / ChatGPT subscription.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_REPOS_ENV } from "../local-repo-spec.ts";
import type { BrowserServiceOptions } from "./browser.ts";
import { BrowserService } from "./browser.ts";
import { importCliLogins } from "./cli-login-import.ts";
import { handleComputerRoute } from "./computer.ts";
import { handleDatabaseRoute } from "./databases/routes.ts";
import type { DatabaseService } from "./databases/service.ts";
import { createDatabaseService } from "./databases/service.ts";
import { createConnectionStore } from "./databases/store.ts";
import type { DesktopServiceOptions, DesktopState } from "./desktop.ts";
import { DesktopService } from "./desktop.ts";
import { createFileAllowlist, handleFileRoute } from "./files.ts";
import type { HostLoginOptions } from "./host-logins.ts";
import { createHostLogins } from "./host-logins.ts";
import { readStoredApiKey } from "./llm-credentials.ts";
import type { LlmGateway } from "./llm-gateway.ts";
import { AgentRegistry } from "./platform/agent-registry.ts";
import { installPolyfills } from "./platform/polyfills.ts";
import { sweepTrash } from "./platform/process-tree.ts";
import { registerCloudflareShim } from "./plugin.ts";
import type { ToolsStatus } from "./tools.ts";
import { ensureClis, prepareTools } from "./tools.ts";
import { windowsToolsInstaller } from "./windows-tools.ts";

/** The desktop host hears about failed runs (crash reports). */
export { onRunFailure } from "../run-failure-listener.ts";

/** How long telling Convex about the Browser may take. */
const BROWSER_REPORT_TIMEOUT_MS = 10_000;

export interface RuntimeOptions {
  /**
   * The Browser (browser.ts): `mcpCli` is the bundled `@playwright/mcp`
   * cli.js and `extensionDir` the unpacked extension (desktop host); tests
   * set their own extension ids, ports and deadlines.
   */
  browser?: Pick<
    BrowserServiceOptions,
    | "callDeadlineMs"
    | "extensionDir"
    | "extensionIds"
    | "extensionPorts"
    | "mcpCli"
    | "navigationTimeoutMs"
    | "notConnectedWaitMs"
    | "openInBrowser"
    | "report"
    | "signinPollMs"
    | "signinWaitMs"
  >;
  convexSiteUrl: string;
  credKey: string;
  dataDir: string;
  /**
   * Agents using apps on this computer (desktop.ts): `onState` tells the
   * desktop shell to show, change or hide the "Agent is using <app>" bar;
   * tests replace the helper (`driver`) and the waits.
   */
  desktop?: Pick<
    DesktopServiceOptions,
    "driver" | "onState" | "pauseMaxMs" | "pollMs"
  >;
  /** Routes served before the runtime's own (the desktop host's pages). */
  extraRoutes?: (request: Request) => Promise<Response | undefined>;
  /**
   * Where the one-time import looks for CLI logins, and the Google CLIs'
   * home (tests); the real home otherwise.
   */
  hostLoginOptions?: Pick<HostLoginOptions, "env" | "githubAccount" | "home">;
  /**
   * Run harnesses on the sign-ins made in Settings > AI accounts (and
   * Google's CLIs) (`HOST_LOGINS`, host-logins.ts) instead of connections
   * stored in the vault. Default true.
   */
  hostLogins?: boolean;
  hostname?: string;
  /** Replaces the LLM gateway (tests). */
  llmGateway?: LlmGatewayHandler;
  /** Extra log sink (the desktop host's log file); console otherwise. */
  log?: (message: string) => void;
  port: number;
  serviceSecret: string;
  /** Skip installing the pinned harness CLIs (tests). */
  skipToolInstall?: boolean;
}

export interface LlmGatewayHandler {
  handle: (request: Request) => Promise<Response | undefined>;
  /** The one sign-in per AI account, for agents' runs (llm-gateway.ts). */
  signedIn?: LlmGateway["signedIn"];
  /** Whether an account's sign-in expired for good (llm-gateway.ts). */
  signInExpired?: LlmGateway["signInExpired"];
}

export interface RunningRuntime {
  /** The agents' browser (tests watch its sign-in requests). */
  browser: BrowserService;
  /** Stop: no agent acts in an app until the person turns it back on. */
  desktopStop: () => DesktopState;
  stop: () => Promise<void>;
  url: string;
}

interface BunServer {
  /** The bound port (the one picked when `port` was 0). */
  port: number;
  stop: (closeActiveConnections?: boolean) => void;
}

interface BunServe {
  serve: (options: {
    fetch: (request: Request) => Promise<Response> | Response;
    hostname: string;
    idleTimeout?: number;
    port: number;
  }) => BunServer;
}

/** Bun's max idle timeout (s): long-running harness requests stay open. */
const IDLE_TIMEOUT_S = 255;

const defaultLog = (message: string): void => {
  console.log(`[runtime] ${message}`);
};

export const startRuntime = async (
  options: RuntimeOptions
): Promise<RunningRuntime> => {
  const bun = (globalThis as { Bun?: BunServe }).Bun;
  if (!bun) {
    throw new Error("The local runtime needs Bun.");
  }
  registerCloudflareShim();
  installPolyfills();
  // Repositories here may be folders on this computer (file:// clone URLs,
  // local-repo-spec.ts); the Cloudflare Worker never sets this.
  process.env[LOCAL_REPOS_ENV] = "1";
  const log = options.log ?? defaultLog;
  const hostname = options.hostname ?? "127.0.0.1";
  const { dataDir } = options;
  mkdirSync(join(dataDir, "logs"), { recursive: true });
  const tools = prepareTools(dataDir);
  // In the background: runs only wait for it when they need a CLI that
  // isn't on this computer (host-container.ts).
  const toolsReady: Promise<ToolsStatus> = options.skipToolInstall
    ? Promise.resolve({})
    : ensureClis(dataDir, log).catch((error: unknown) => {
        log(`tools: ${String(error)}`);
        return { failure: `Installing it failed (${String(error)}).` };
      });
  // Windows: Handoff's own sh, bash and git, downloaded now in the
  // background on first start (runs that need them wait; windows-tools.ts).
  const windowsTools = tools.windowsTools
    ? {
        dirs: tools.windowsTools,
        ensure: options.skipToolInstall
          ? () => Promise.resolve(undefined)
          : windowsToolsInstaller(dataDir, log),
      }
    : undefined;
  windowsTools?.ensure().catch(() => undefined);

  const [
    classes,
    { LocalNamespace },
    { FileBucket },
    { handleLocalRepoRoute },
  ] = await Promise.all([
    import("../worker.ts"),
    import("./platform/namespace.ts"),
    import("./platform/file-bucket.ts"),
    import("./local-repos.ts"),
  ]);
  const worker = classes.default;

  const sandboxesDir = join(dataDir, "sandboxes");
  // Sandboxes a previous run couldn't finish removing (files were locked).
  sweepTrash(sandboxesDir);
  // Agents a previous run left (it crashed or was killed) are stopped now;
  // this run's die with it (agent-registry.ts).
  const agents = new AgentRegistry(dataDir, { log });
  // Files agents present in their replies (GET /files, files.ts).
  const files = createFileAllowlist({ dataDir, sandboxesDir });
  const container = {
    agents,
    cacheDir: join(dataDir, "cache"),
    files,
    sandboxesDir,
    pathBefore: tools.pathBefore,
    pathAfter: tools.pathAfter,
    ready: toolsReady,
    ...(windowsTools ? { windowsTools } : {}),
  };
  const nsOptions = { dataDir, log };
  const namespaces = {
    LOGIN: new LocalNamespace("LoginSession", classes.LoginSession, {
      ...nsOptions,
      container,
    }),
    RUNNER: new LocalNamespace("TaskRunner", classes.TaskRunner, {
      ...nsOptions,
      container,
    }),
    REPO_PREP: new LocalNamespace("RepoPrep", classes.RepoPrep, {
      ...nsOptions,
      container,
    }),
    VAULT: new LocalNamespace("UserVault", classes.UserVault, nsOptions),
  };
  const hostLogins = options.hostLogins !== false;
  let signedIn: LlmGateway["signedIn"] | undefined;
  let signInExpired: LlmGateway["signInExpired"] | undefined;
  const hostLoginOptions = {
    ...options.hostLoginOptions,
    pathBefore: tools.pathBefore,
    pathAfter: tools.pathAfter,
    log,
  };
  const hostLoginProvider = hostLogins
    ? createHostLogins({
        // Gemini CLI's API key saved in Settings > AI accounts.
        storedApiKey: (providerId) =>
          readStoredApiKey(join(dataDir, "llm", "auth.json"), providerId),
        // The one sign-in per AI account (Settings > AI accounts, bound
        // below): agents run on the same credential as the orchestrator.
        signedIn: (providerId, minValidMs) =>
          signedIn?.(providerId, minValidMs) ?? Promise.resolve(undefined),
        signInExpired: (providerId) =>
          signInExpired?.(providerId) ?? Promise.resolve(false),
        codexHome: join(dataDir, "llm", "codex-home"),
        ...hostLoginOptions,
      })
    : undefined;
  // The Browser agents use (`/browser/*`, docs/browser.md).
  const browser = new BrowserService({
    dataDir,
    serviceSecret: options.serviceSecret,
    log,
    // The thread's tabs, and a call refused for no Browser (its card).
    report: async (report) => {
      const response = await fetch(
        new URL("/browser/report", options.convexSiteUrl),
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.serviceSecret}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(report),
          signal: AbortSignal.timeout(BROWSER_REPORT_TIMEOUT_MS),
        }
      );
      await response.body?.cancel();
      if (!response.ok) {
        throw new Error(`Handoff answered ${response.status}`);
      }
    },
    ...options.browser,
  });
  // Agents' use of apps on this computer (`/desktop/*`, docs/desktop.md).
  const desktop = new DesktopService({
    dataDir,
    serviceSecret: options.serviceSecret,
    log,
    ...options.desktop,
  });
  const env = {
    ...namespaces,
    BROWSER: browser,
    DESKTOP: desktop,
    ...(hostLogins
      ? {
          HOST_LOGINS: "1",
          HOST_LOGIN_PROVIDER: hostLoginProvider,
        }
      : {}),
    CONVEX_SITE_URL: options.convexSiteUrl,
    CRED_KEY: options.credKey,
    SERVICE_SECRET: options.serviceSecret,
    REPO_SNAPSHOTS: new FileBucket(join(dataDir, "blobs", "repo-snapshots")),
    CLAUDE_HOMES: new FileBucket(join(dataDir, "blobs", "claude-homes")),
  };
  for (const namespace of Object.values(namespaces)) {
    namespace.bind(env);
  }

  const gateway =
    options.llmGateway ??
    (await import("./llm-gateway.ts")).createLlmGateway({
      dataDir,
      serviceSecret: options.serviceSecret,
      log,
      ...(hostLoginProvider
        ? {
            // Existing users: the CLIs' logins, carried over once.
            importLogins: () => importCliLogins(hostLoginOptions),
            googleCli: hostLoginProvider.googleCli,
          }
        : {}),
    });
  ({ signedIn, signInExpired } = gateway);
  const handler = worker as unknown as {
    fetch: (request: Request, env: unknown) => Promise<Response>;
  };
  // App database sources: created on the first read, one connection each.
  let databases: DatabaseService | null = null;
  const databaseService = (): DatabaseService => {
    databases ??= createDatabaseService({
      store: createConnectionStore(dataDir, options.credKey),
    });
    return databases;
  };
  const server = bun.serve({
    hostname,
    port: options.port,
    idleTimeout: IDLE_TIMEOUT_S,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/health") {
        return Response.json({ ok: true });
      }
      const extra = await options.extraRoutes?.(request);
      if (extra) {
        return extra;
      }
      const databaseRoute = await handleDatabaseRoute(request, {
        service: databaseService,
        serviceSecret: options.serviceSecret,
      });
      if (databaseRoute) {
        return databaseRoute;
      }
      const computer = await handleComputerRoute(request, {
        dataDir,
        serviceSecret: options.serviceSecret,
      });
      if (computer) {
        return computer;
      }
      const browserRoute = await browser.handle(request);
      if (browserRoute) {
        return browserRoute;
      }
      const desktopRoute = await desktop.handle(request);
      if (desktopRoute) {
        return desktopRoute;
      }
      const file = await handleFileRoute(request, {
        allowlist: files,
        serviceSecret: options.serviceSecret,
      });
      if (file) {
        return file;
      }
      const localRepo = await handleLocalRepoRoute(
        request,
        options.serviceSecret
      );
      if (localRepo) {
        return localRepo;
      }
      const fromGateway = await gateway.handle(request);
      if (fromGateway) {
        return fromGateway;
      }
      try {
        return await handler.fetch(request, env);
      } catch (error) {
        log(`request failed: ${String(error)}`);
        return Response.json(
          {
            ok: false,
            error: { code: "internal", message: "Internal error." },
          },
          { status: 500 }
        );
      }
    },
  });

  // Runs that were alive when the app last quit pick up where they left off.
  let woken = 0;
  for (const namespace of Object.values(namespaces)) {
    woken += namespace.wakeScheduled();
  }
  const url = `http://${hostname}:${server.port}`;
  browser.setRuntimeUrl(url);
  desktop.setRuntimeUrl(url);
  log(`listening on ${url} (${woken} objects resumed)`);
  appendFileSync(
    join(dataDir, "logs", "runtime.log"),
    `${new Date().toISOString()} started on ${url}\n`
  );

  return {
    url,
    desktopStop: () => {
      desktop.stopNow();
      return desktop.getState();
    },
    browser,
    stop: async () => {
      server.stop(true);
      await databases?.close();
      await browser.stop();
      desktop.stop();
      for (const namespace of Object.values(namespaces)) {
        namespace.shutdown();
      }
      // Every agent tree goes with the runtime (bounded: about 3 s).
      await agents.stopAll();
    },
  };
};
