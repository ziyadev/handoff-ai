import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { action, env, query } from "./_generated/server";

// The orchestrator's model endpoint (docs/desktop-local-design.md, "LLM
// gateway"). With LLM_GATEWAY_URL set (the desktop app), every model call
// goes to the local runtime's OpenAI-compatible gateway, which serves the
// user's own Claude / ChatGPT / Copilot subscription (or an API key) through
// pi-ai, authenticated with SERVICE_SECRET. Otherwise OPENROUTER_API_KEY is
// used against OpenRouter, as on server deployments. Settings > AI
// subscription signs in through the actions below (runtime /llm/auth/*).

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const TRAILING_SLASHES = /\/+$/u;
const REQUEST_TIMEOUT_MS = 30_000;
const COMPLETE_TIMEOUT_MS = 30_000;

/** The gateway's default model (Claude subscription). */
export const GATEWAY_DEFAULT_MODEL = "anthropic/claude-sonnet-5-6";
/** Small, fast model for one-shot text jobs, per mode. */
export const GATEWAY_FAST_MODEL = "anthropic/claude-haiku-5-5";
export const OPENROUTER_FAST_MODEL = "z-ai/glm-5.3-flash";

/** LLM_GATEWAY_URL without trailing slashes, or undefined when unset. */
export const llmGatewayUrl = (): string | undefined =>
  env.LLM_GATEWAY_URL?.trim().replace(TRAILING_SLASHES, "") || undefined;

/** True on the desktop app: models run on the user's own subscription. */
export const isGatewayMode = (): boolean => Boolean(llmGatewayUrl());

export interface ModelEndpoint {
  apiKey: string;
  /** OpenAI-compatible base URL (`<baseURL>/chat/completions`). */
  baseURL: string;
  mode: "gateway" | "openrouter";
}

/** Where model calls go, or undefined when neither is configured. */
export const modelEndpoint = (): ModelEndpoint | undefined => {
  const gateway = llmGatewayUrl();
  if (gateway) {
    return {
      mode: "gateway",
      baseURL: gateway,
      apiKey: env.SERVICE_SECRET ?? "",
    };
  }
  const apiKey = env.OPENROUTER_API_KEY;
  return apiKey
    ? {
        mode: "openrouter",
        // Local dev can point it at scripts/fake-openrouter.ts.
        baseURL: env.OPENROUTER_BASE_URL ?? OPENROUTER_BASE_URL,
        apiKey,
      }
    : undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The assistant text and billed cost (USD) of a chat-completions response. */
export const parseCompletion = (
  body: unknown
): { costUsd: number; text: string } => {
  if (!isRecord(body)) {
    return { text: "", costUsd: 0 };
  }
  const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
  const message =
    isRecord(choice) && isRecord(choice.message) ? choice.message : null;
  const text =
    message && typeof message.content === "string" ? message.content : "";
  const usage = isRecord(body.usage) ? body.usage : null;
  const cost =
    usage && typeof usage.cost === "number" && Number.isFinite(usage.cost)
      ? usage.cost
      : 0;
  return { text, costUsd: cost };
};

export interface CompleteTextInput {
  /** Structured output: the answer is JSON matching this schema. */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  /** Output cap (incl. reasoning on models that must reason). */
  maxTokens: number;
  /** Model slug; default: the fast model of the current mode. */
  model?: string;
  system: string;
  temperature?: number;
  timeoutMs?: number;
  user: string;
}

/**
 * One-shot completion (system + user -> text) in either mode, for
 * summaries, reflections and the like. Never throws: `text` is "" (no cost)
 * when nothing is configured, on an error, a timeout or an empty answer.
 * Usable from actions only (it fetches).
 */
export const completeText = async (
  input: CompleteTextInput
): Promise<{ costUsd: number; text: string }> => {
  const endpoint = modelEndpoint();
  if (!(endpoint && input.user.trim())) {
    return { text: "", costUsd: 0 };
  }
  const gateway = endpoint.mode === "gateway";
  const model =
    input.model ?? (gateway ? GATEWAY_FAST_MODEL : OPENROUTER_FAST_MODEL);
  try {
    const response = await fetch(`${endpoint.baseURL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${endpoint.apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "Handoff",
      },
      body: JSON.stringify({
        model,
        max_tokens: input.maxTokens,
        temperature: input.temperature ?? 0.2,
        // GLM (OpenRouter) rejects `enabled: false` ("Reasoning is mandatory").
        ...(model.startsWith("z-ai/") ? { reasoning: { effort: "low" } } : {}),
        ...(input.jsonSchema
          ? {
              response_format: {
                type: "json_schema",
                json_schema: { ...input.jsonSchema, strict: false },
              },
            }
          : {}),
        usage: { include: true },
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.user },
        ],
      }),
      signal: AbortSignal.timeout(input.timeoutMs ?? COMPLETE_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn(
        `completeText: ${endpoint.mode} ${response.status} ${(await response.text()).slice(0, 200)}`
      );
      return { text: "", costUsd: 0 };
    }
    return parseCompletion(await response.json());
  } catch (error) {
    console.warn(
      `completeText failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return { text: "", costUsd: 0 };
  }
};

// ---- Settings > AI accounts ------------------------------------------------

const providerValidator = v.union(
  v.literal("anthropic"),
  v.literal("openai-codex"),
  v.literal("github-copilot"),
  v.literal("google-antigravity"),
  v.literal("google-gemini-cli"),
  v.literal("openai"),
  v.literal("openrouter")
);

/** A Google CLI row: the CLI on this computer (desktop app). */
const cliValidator = v.object({
  installed: v.boolean(),
  /** Antigravity: its desktop app is installed (it shares its sign-in). */
  appInstalled: v.optional(v.boolean()),
  account: v.optional(v.string()),
  /** Handoff can run the CLI's official installer (Antigravity). */
  canInstall: v.optional(v.boolean()),
  /** Gemini CLI runs on an API key saved in Settings. */
  keySaved: v.optional(v.boolean()),
  /**
   * Signed in for the person's own terminal, but agents can't use it (or a
   * run found it expired): what to do. `signedIn` is false then.
   */
  problem: v.optional(v.string()),
});

const statusValidator = v.object({
  providers: v.array(
    v.object({
      id: v.string(),
      label: v.string(),
      signedIn: v.boolean(),
      kind: v.union(v.null(), v.literal("oauth"), v.literal("api_key")),
      supportsOAuth: v.boolean(),
      supportsApiKey: v.boolean(),
      loginPending: v.boolean(),
      /** Signed in with the computer's own login (its CLI), not in Handoff. */
      fromComputer: v.optional(v.boolean()),
      /** Signed out of the computer's own login: Handoff stopped using it. */
      computerOff: v.optional(v.boolean()),
      cli: v.optional(cliValidator),
    })
  ),
  /** The model unknown/unavailable requests fall back to (null: none signed in). */
  defaultModel: v.union(v.null(), v.string()),
});

const loginValidator = v.object({
  status: v.union(v.literal("pending"), v.literal("done"), v.literal("error")),
  loginId: v.optional(v.string()),
  message: v.optional(v.string()),
  /** Open in the system browser (auth URL, or the device-code page). */
  url: v.optional(v.string()),
  userCode: v.optional(v.string()),
  instructions: v.optional(v.string()),
  /** The flow waits for a pasted code / redirect URL. */
  needsCode: v.boolean(),
  promptMessage: v.optional(v.string()),
  /** `install`: the CLI's installer runs instead of a sign-in. */
  task: v.optional(v.literal("install")),
  /** While it runs: the installer's last line. */
  progress: v.optional(v.string()),
});

type LoginView = typeof loginValidator.type;
type StatusView = typeof statusValidator.type;

const gatewayError = (code: string, message: string) =>
  new ConvexError({ code, message });

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined;

const LOGIN_STATUSES = new Set(["pending", "done", "error"]);

const toLoginView = (json: unknown): LoginView => {
  const body = isRecord(json) ? json : {};
  const status = LOGIN_STATUSES.has(String(body.status))
    ? (body.status as LoginView["status"])
    : "error";
  const view: LoginView = { status, needsCode: body.needsCode === true };
  const fields = [
    "loginId",
    "message",
    "url",
    "userCode",
    "instructions",
    "promptMessage",
    "progress",
  ] as const;
  for (const field of fields) {
    const value = text(body[field]);
    if (value) {
      view[field] = value;
    }
  }
  if (body.task === "install") {
    view.task = "install";
  }
  return view;
};

const toCliView = (value: unknown): typeof cliValidator.type | undefined => {
  if (!isRecord(value)) {
    return;
  }
  const account = text(value.account);
  return {
    installed: value.installed === true,
    ...(typeof value.appInstalled === "boolean"
      ? { appInstalled: value.appInstalled }
      : {}),
    ...(account ? { account } : {}),
    ...(value.canInstall === true ? { canInstall: true } : {}),
    ...(value.keySaved === true ? { keySaved: true } : {}),
    ...(text(value.problem) ? { problem: text(value.problem) } : {}),
  };
};

const toStatusView = (json: unknown): StatusView => {
  const body = isRecord(json) ? json : {};
  const providers = Array.isArray(body.providers) ? body.providers : [];
  return {
    defaultModel: text(body.defaultModel) ?? null,
    providers: providers.filter(isRecord).map((provider) => {
      const cli = toCliView(provider.cli);
      return {
        id: String(provider.id),
        label: String(provider.label),
        signedIn: provider.signedIn === true,
        kind:
          provider.kind === "oauth" || provider.kind === "api_key"
            ? provider.kind
            : null,
        supportsOAuth: provider.supportsOAuth === true,
        supportsApiKey: provider.supportsApiKey === true,
        loginPending: provider.loginPending === true,
        ...(provider.fromComputer === true ? { fromComputer: true } : {}),
        ...(provider.computerOff === true ? { computerOff: true } : {}),
        ...(cli ? { cli } : {}),
      };
    }),
  };
};

/** Calls the runtime's /llm/auth/* (HARNESS_WORKER_URL, SERVICE_SECRET). */
const callAuth = async (
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<unknown> => {
  const base = env.HARNESS_WORKER_URL?.replace(TRAILING_SLASHES, "");
  const secret = env.SERVICE_SECRET;
  if (!(isGatewayMode() && base && secret)) {
    throw gatewayError(
      "not_configured",
      "AI subscriptions are only available in the desktop app."
    );
  }
  let response: Response;
  try {
    response = await fetch(`${base}/llm/auth${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${secret}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const failure = gatewayError(
      "unreachable",
      "Couldn't reach the local runtime. Try again in a moment."
    );
    failure.cause = error;
    throw failure;
  }
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = isRecord(json) && isRecord(json.error) ? json.error : {};
    throw gatewayError(
      "gateway_error",
      text(error.message) ??
        `The local runtime failed (HTTP ${response.status}).`
    );
  }
  return json;
};

/** A signed-in workspace member (any role may read the status). */
const requireMember = async (ctx: ActionCtx) => {
  const viewer: { organizationId: string; userId: string } | null =
    await ctx.runQuery(internal.harnesses.viewerAccess, {});
  if (!viewer) {
    throw gatewayError("no_workspace", "No active workspace.");
  }
  return viewer;
};

/** A member who may manage harness sign-ins (admins and owners). */
const requireManager = async (ctx: ActionCtx) =>
  await ctx.runMutation(internal.harnesses.requireHarnessManager, {});

/** Gateway provider -> the agents' harness on the same login. */
const HARNESS_OF = {
  anthropic: "claude-code",
  "openai-codex": "codex",
  "github-copilot": "github-copilot",
  "google-antigravity": "antigravity",
  "google-gemini-cli": "gemini-cli",
} as const;

/**
 * One sign-in serves agents and the orchestrator (Settings > AI accounts):
 * after a sign-in or sign-out, the agents' connection is checked again, so
 * every place that shows it follows at once.
 */
const recheckAgents = async (
  ctx: ActionCtx,
  organizationId: string,
  provider: string
): Promise<void> => {
  const harnessId = HARNESS_OF[provider as keyof typeof HARNESS_OF];
  if (!harnessId) {
    return;
  }
  await ctx.runAction(internal.harnesses.checkWorkspaceConnection, {
    organizationId,
    harnessId,
  });
};

/** Whether this deployment runs models through the local gateway. */
export const mode = query({
  args: {},
  returns: v.object({ desktop: v.boolean(), gateway: v.boolean() }),
  handler: () =>
    Promise.resolve({
      gateway: isGatewayMode(),
      desktop: env.HANDOFF_DESKTOP === "1",
    }),
});

/** Which subscriptions / API keys are signed in. */
export const status = action({
  args: {},
  returns: statusValidator,
  handler: async (ctx) => {
    await requireMember(ctx);
    return toStatusView(await callAuth("GET", "/status"));
  },
});

/**
 * Signs in to a provider: with `apiKey` it stores the key; otherwise it
 * starts the subscription OAuth flow and returns the URL to open (poll
 * `loginStatus`, answer `submitLoginCode` when it needs a pasted code).
 */
export const login = action({
  args: { provider: providerValidator, apiKey: v.optional(v.string()) },
  returns: loginValidator,
  handler: async (ctx, { provider, apiKey }) => {
    const { organizationId } = await requireManager(ctx);
    const key = apiKey?.trim();
    const view = toLoginView(
      await callAuth(
        "POST",
        "/login",
        key ? { provider, apiKey: key } : { provider }
      )
    );
    if (view.status === "done") {
      await recheckAgents(ctx, organizationId, provider);
    }
    return view;
  },
});

/**
 * Desktop: runs a Google CLI's official installer on this computer (the
 * Antigravity CLI from antigravity.google). Poll `loginStatus` with the
 * returned `loginId` until it is done.
 */
export const installCli = action({
  args: { provider: v.literal("google-antigravity") },
  returns: loginValidator,
  handler: async (ctx, { provider }) => {
    await requireManager(ctx);
    return toLoginView(
      await callAuth("POST", "/login", { provider, install: true })
    );
  },
});

export const loginStatus = action({
  args: {
    loginId: v.string(),
    /** The provider signing in: its agents are checked again once done. */
    provider: v.optional(providerValidator),
  },
  returns: loginValidator,
  handler: async (ctx, { loginId, provider }) => {
    const { organizationId } = await requireManager(ctx);
    const view = toLoginView(
      await callAuth("GET", `/login/${encodeURIComponent(loginId)}`)
    );
    if (view.status === "done" && provider) {
      await recheckAgents(ctx, organizationId, provider);
    }
    return view;
  },
});

export const submitLoginCode = action({
  args: { loginId: v.string(), code: v.string() },
  returns: loginValidator,
  handler: async (ctx, { loginId, code }) => {
    await requireManager(ctx);
    const trimmed = code.trim();
    if (!trimmed) {
      throw gatewayError("invalid_request", "Paste the code first.");
    }
    return toLoginView(
      await callAuth("POST", `/login/${encodeURIComponent(loginId)}/code`, {
        code: trimmed,
      })
    );
  },
});

/** A real request through the CLI can take a while (model start-up). */
const VERIFY_TIMEOUT_MS = 150_000;

const GOOGLE_HARNESS_OF = {
  "google-antigravity": "antigravity",
  "google-gemini-cli": "gemini-cli",
} as const;

/**
 * Desktop: one tiny real request through a Google CLI exactly as an agent
 * run makes it, after signing in ("Connected · verified"). The workspace
 * connection is re-checked either way, so a blocked run's card and the
 * sidebar follow at once.
 */
export const verifyCli = action({
  args: {
    provider: v.union(
      v.literal("google-antigravity"),
      v.literal("google-gemini-cli")
    ),
  },
  returns: v.object({ ok: v.boolean(), message: v.string() }),
  handler: async (ctx, { provider }) => {
    const { organizationId } = await requireManager(ctx);
    const json = await callAuth(
      "POST",
      "/verify",
      { provider },
      VERIFY_TIMEOUT_MS
    );
    const body = isRecord(json) ? json : {};
    await ctx.runAction(internal.harnesses.checkWorkspaceConnection, {
      organizationId,
      harnessId: GOOGLE_HARNESS_OF[provider],
    });
    return {
      ok: body.ok === true,
      message:
        text(body.message) ??
        (body.ok === true ? "Connected · verified" : "Couldn't verify."),
    };
  },
});

export const logout = action({
  args: { provider: providerValidator },
  returns: v.null(),
  handler: async (ctx, { provider }) => {
    const { organizationId, userId } = await requireManager(ctx);
    const answer = await callAuth("POST", "/logout", { provider });
    // Handoff stopped using the computer's login (Claude, ChatGPT,
    // Copilot): the agents' connection is signed out, not "expired".
    const harnessId = HARNESS_OF[provider as keyof typeof HARNESS_OF];
    if (harnessId && isRecord(answer) && answer.computerOff === true) {
      await ctx.runMutation(internal.harnesses.recordDisconnect, {
        organizationId,
        harnessId,
        actorUserId: userId,
        reason: "Signed out in Settings > AI accounts",
      });
    }
    await recheckAgents(ctx, organizationId, provider);
    return null;
  },
});
