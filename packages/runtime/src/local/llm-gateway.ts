import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  AuthCheck,
  AuthContext,
  AuthInteraction,
  AuthPrompt,
  CredentialStore,
  ImageContent,
  Model,
  ModelsSimpleStreamOptions,
  MutableModels,
  OAuthCredential,
  ThinkingLevel,
} from "@earendil-works/pi-ai";
import { clampThinkingLevel, createModels } from "@earendil-works/pi-ai";
import { registerLazyOAuthFlows } from "@earendil-works/pi-ai/lazy-oauth";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { githubCopilotProvider } from "@earendil-works/pi-ai/providers/github-copilot";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import type { CliLogin } from "./google-cli-login.ts";
import type { GoogleCliId, GoogleCliRunner } from "./google-cli-provider.ts";
import {
  ANTIGRAVITY_PROVIDER,
  GEMINI_CLI_PROVIDER,
  googleCliProvider,
} from "./google-cli-provider.ts";
import { createFileCredentialStore } from "./llm-credentials.ts";
import type {
  ImageLoader,
  ParsedRequest,
  ResponseMeta,
} from "./llm-translate.ts";
import {
  createChunkTranslator,
  isRecord,
  parseChatRequest,
  toCompletion,
} from "./llm-translate.ts";

// Local LLM gateway (docs/desktop-local-design.md, "LLM gateway"): an
// OpenAI-compatible chat-completions API over pi-ai, so the Convex
// orchestrator runs on the user's Claude (Pro/Max) or ChatGPT (Plus/Pro,
// Codex) subscription, GitHub Copilot, a Google AI Pro / Ultra subscription
// (through the Antigravity CLI's own login, google-cli-provider.ts), or an
// API key, instead of an OpenRouter key. Mounted under /llm/ by the local
// runtime; every route needs `Authorization: Bearer <serviceSecret>`.
//
// It also owns the one sign-in per AI account: Settings > AI accounts signs
// in with pi-ai's own OAuth, kept in <dataDir>/llm/auth.json, and agents'
// runs use that same credential (`signedIn`, host-logins.ts).

export interface GatewayProvider {
  /** Model used when a request names a model this provider can't serve. */
  defaultModel: string;
  /** pi-ai provider id. */
  id: string;
  /** What the user signs in with (Settings). */
  label: string;
}

/** Fallback order: the first signed-in provider serves unknown models. */
export const GATEWAY_PROVIDERS: readonly GatewayProvider[] = [
  {
    id: "anthropic",
    label: "Claude (Pro/Max)",
    defaultModel: "claude-sonnet-5-6",
  },
  {
    id: "openai-codex",
    label: "ChatGPT (Plus/Pro, Codex)",
    defaultModel: "gpt-6.2-sol",
  },
  {
    id: "github-copilot",
    label: "GitHub Copilot",
    defaultModel: "claude-sonnet-5.5",
  },
  {
    id: ANTIGRAVITY_PROVIDER.id,
    label: ANTIGRAVITY_PROVIDER.name,
    defaultModel: "gemini-4-neon",
  },
  {
    id: GEMINI_CLI_PROVIDER.id,
    label: GEMINI_CLI_PROVIDER.name,
    defaultModel: "gemini-3.1-pro-preview",
  },
  { id: "openai", label: "OpenAI API", defaultModel: "gpt-6.2-sol" },
  {
    id: "openrouter",
    label: "OpenRouter",
    defaultModel: "anthropic/claude-sonnet-5.6",
  },
];

export interface LlmGatewayOptions {
  dataDir: string;
  /** Desktop: the Google CLIs on this computer (their own logins). */
  googleCli?: GoogleCliRunner;
  /**
   * Desktop, once per install: logins found in the CLIs on this computer
   * (Claude Code, Codex, `gh`), copied into Handoff's own store for the
   * providers it holds nothing for yet (cli-login-import.ts). After that
   * the CLIs are never read again.
   */
  importLogins?: () => Promise<Record<string, OAuthCredential>>;
  /** Tests: an image loader instead of fetch. */
  loadImage?: ImageLoader;
  log?: (message: string) => void;
  /** Tests: builds the collection (e.g. with pi-ai's faux provider). */
  models?: (credentials: CredentialStore) => MutableModels;
  /** Tests: the providers to offer, in fallback order. */
  providers?: readonly GatewayProvider[];
  serviceSecret: string;
}

export interface LlmGateway {
  /** The response for a `/llm/...` request; undefined for any other path. */
  handle: (request: Request) => Promise<Response | undefined>;
  /**
   * The one sign-in for `providerId` (Settings > AI accounts), as agents'
   * runs use it: refreshed by pi-ai when less than `minValidMs` is left.
   * Undefined when nothing is signed in, or the sign-in expired and can't be
   * renewed (Settings then says "Sign in again").
   */
  signedIn: (
    providerId: string,
    minValidMs?: number
  ) => Promise<OAuthCredential | undefined>;
  /**
   * Whether `providerId` holds an OAuth sign-in that can't be used or
   * renewed any more (Settings > AI accounts: "Sign in again").
   */
  signInExpired: (providerId: string) => Promise<boolean>;
}

const PREFIX = "/llm/";
const BEARER = "Bearer ";
const LOGIN_PATH = /^\/llm\/auth\/login\/(?<id>[\w-]+)(?<code>\/code)?$/u;
const DIGIT_DOT = /(?<=\d)\.(?=\d)/gu;
const DIGIT_DASH = /(?<=\d)-(?=\d)/gu;
const ENTERPRISE_PROMPT = /enterprise/iu;

const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_PAYMENT_REQUIRED = 402;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY = 429;
/** The model declined the request (a safety refusal): retrying won't help. */
const HTTP_REFUSED = 451;
const HTTP_CLIENT_CLOSED = 499;
const HTTP_BAD_GATEWAY = 502;
const HTTP_UNAVAILABLE = 503;
/** Anthropic's "overloaded" status. */
const HTTP_OVERLOADED = 529;
const HTTP_ERROR_MIN = 400;
const MS_PER_SECOND = 1000;

const LOGIN_TTL_MS = 10 * 60 * 1000;
const LOGIN_READY_WAIT_MS = 20_000;
/** How long a Google CLI sign-in may take to print its URL before answering. */
const CLI_LOGIN_WAIT_MS = 5000;
const CLI_LOGIN_POLL_MS = 100;
const IMAGE_TIMEOUT_MS = 15_000;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const SESSION_ID_LENGTH = 32;

const NOT_SIGNED_IN =
  "No AI subscription or API key is signed in. Sign in under Settings > AI accounts.";

// ---- small helpers -------------------------------------------------------------

const errorJson = (
  status: number,
  message: string,
  type = "error",
  headers?: Headers
) =>
  Response.json(
    { error: { message, type, code: status } },
    { status, ...(headers ? { headers } : {}) }
  );

/**
 * Provider plan-limit headers (Claude's `anthropic-ratelimit-unified-*`,
 * Codex's `x-codex-*`, and `retry-after`), passed through as reported.
 */
const LIMIT_HEADER = /^(?:anthropic-ratelimit-unified-|x-codex-|retry-after)/iu;

/** Copies the plan-limit headers of `from` onto `to`. */
export const copyLimitHeaders = (
  from: Headers | Record<string, string>,
  to: Headers
): void => {
  const entries =
    from instanceof Headers ? [...from.entries()] : Object.entries(from);
  for (const [name, value] of entries) {
    if (LIMIT_HEADER.test(name) && typeof value === "string") {
      to.set(name, value);
    }
  }
};

const isAuthorized = (request: Request, secret: string): boolean => {
  const header = request.headers.get("authorization") ?? "";
  if (!(secret && header.startsWith(BEARER))) {
    return false;
  }
  const given = Buffer.from(header.slice(BEARER.length));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

const readBody = async (
  request: Request
): Promise<Record<string, unknown> | undefined> => {
  try {
    const body: unknown = await request.json();
    return isRecord(body) ? body : undefined;
  } catch {
    // Not JSON: undefined.
  }
};

const ERROR_STATUSES: readonly [RegExp, number][] = [
  [/overloaded|\b529\b/iu, HTTP_UNAVAILABLE],
  [/\b429\b|rate.?limit|too many requests|usage limit/iu, HTTP_TOO_MANY],
  [/\b402\b|credit|billing|payment/iu, HTTP_PAYMENT_REQUIRED],
  [
    /\b40[13]\b|unauthori[sz]ed|authentication|api key|oauth|token refresh|not configured|forbidden|log ?in/iu,
    HTTP_UNAUTHORIZED,
  ],
  [
    /\b404\b|not_found_error|model.{0,40}not (?:found|available)/iu,
    HTTP_NOT_FOUND,
  ],
  [/\b400\b|invalid_request_error/iu, HTTP_BAD_REQUEST],
];

/** What the provider answered with, when its request failed (onResponse). */
export interface UpstreamFailure {
  headers: Record<string, string>;
  status: number;
}

/**
 * An upstream failure's HTTP status (the orchestrator classifies by it): the
 * provider's own status when it answered with one (529 "overloaded" is a
 * 503: busy, not rate-limited), a refusal 451, else read from the message.
 */
export const errorStatus = (
  message: AssistantMessage,
  upstream?: UpstreamFailure
): number => {
  if (message.stopReason === "aborted") {
    return HTTP_CLIENT_CLOSED;
  }
  if (upstream && upstream.status >= HTTP_ERROR_MIN) {
    return upstream.status === HTTP_OVERLOADED
      ? HTTP_UNAVAILABLE
      : upstream.status;
  }
  if (message.rawStopReason === "refusal") {
    return HTTP_REFUSED;
  }
  const text = message.errorMessage ?? "";
  return (
    ERROR_STATUSES.find(([pattern]) => pattern.test(text))?.[1] ??
    HTTP_BAD_GATEWAY
  );
};

/**
 * Seconds until a rate or usage limit lifts, from the provider's headers
 * (`retry-after`, or Anthropic's unified reset time), or undefined.
 */
export const retryAfterSeconds = (
  headers: Record<string, string> | undefined,
  now: number = Date.now()
): number | undefined => {
  if (!headers) {
    return;
  }
  const lower = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
  );
  const after = Number(lower.get("retry-after"));
  if (Number.isFinite(after) && after > 0) {
    return Math.ceil(after);
  }
  const reset = Number(lower.get("anthropic-ratelimit-unified-reset"));
  if (Number.isFinite(reset) && reset * MS_PER_SECOND > now) {
    return Math.ceil(reset - now / MS_PER_SECOND);
  }
};

const defaultImageLoader: ImageLoader = async (url) => {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });
    const mimeType = response.headers.get("content-type")?.split(";")[0];
    if (!(response.ok && mimeType?.startsWith("image/"))) {
      return;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_IMAGE_BYTES) {
      return;
    }
    const image: ImageContent = {
      type: "image",
      mimeType,
      data: Buffer.from(bytes).toString("base64"),
    };
    return image;
  } catch {
    // Unreachable or not an image: the part says so instead.
  }
};

/**
 * No ambient credentials (`ANTHROPIC_API_KEY`, `COPILOT_GITHUB_TOKEN`, …
 * in the environment): the one store is the only source, so Settings,
 * the orchestrator and the agents always agree on what is signed in.
 */
const NO_AMBIENT_AUTH: AuthContext = {
  env: () => Promise.resolve(undefined),
  fileExists: () => Promise.resolve(false),
};

const createDefaultModels = (credentials: CredentialStore): MutableModels => {
  const models = createModels({ credentials, authContext: NO_AMBIENT_AUTH });
  models.setProvider(anthropicProvider());
  models.setProvider(openaiCodexProvider());
  models.setProvider(githubCopilotProvider());
  models.setProvider(openaiProvider());
  models.setProvider(openrouterProvider());
  return models;
};

/** A stable id for this install (some OAuth flows send it). */
const deviceIdReader = (dir: string) => () => {
  const path = join(dir, "device-id");
  try {
    const existing = readFileSync(path, "utf8").trim();
    if (existing) {
      return existing;
    }
  } catch {
    // First use: created below.
  }
  const id = randomUUID();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path, id, { mode: 0o600 });
  return id;
};

// ---- model resolution ----------------------------------------------------------

interface Resolved {
  auth: AuthCheck;
  model: Model<Api>;
  /** Set when the requested model wasn't available. */
  note?: string;
}

/** Where a requested `<provider>/<model>` slug could be served, in order. */
const candidates = (requested: string): [string, string][] => {
  const slash = requested.indexOf("/");
  if (slash < 0) {
    return [];
  }
  const prefix = requested.slice(0, slash);
  const rest = requested.slice(slash + 1);
  const dashed = rest.replace(DIGIT_DOT, "-");
  const dotted = rest.replace(DIGIT_DASH, ".");
  const out: [string, string][] = [
    [prefix, rest],
    [prefix, dashed],
    ["openrouter", requested],
    ["openrouter", `${prefix}/${dotted}`],
  ];
  if (prefix === "openai-codex") {
    out.push(["openai", rest]);
  }
  if (prefix === "openai") {
    out.push(["openai-codex", rest]);
  }
  if (prefix === "anthropic" || prefix.startsWith("openai")) {
    out.push(["github-copilot", dotted], ["github-copilot", rest]);
  }
  return out;
};

/**
 * Models that can't turn thinking off (Claude Sonnet / Opus 5.6, Haiku 5.5):
 * a request without a reasoning effort still thinks, and pi then asks for
 * effort "high" (its default effort marker).
 */
const thinksAlways = (model: Model<Api>): boolean =>
  Boolean(model.reasoning) &&
  Reflect.get(model.compat ?? {}, "forceAdaptiveThinking") === true &&
  model.thinkingLevelMap?.off === null;

/**
 * The effort a model that always thinks gets when the request names none:
 * the API's own default, not pi's "high", so a short message gets a quick
 * answer.
 */
const DEFAULT_EFFORT: ThinkingLevel = "medium";

/**
 * Output tokens set aside for thinking on a model that always thinks:
 * Anthropic counts thinking against `max_tokens`, so the orchestrator's
 * per-step cap (meant for its reply and tool calls) was spent thinking at
 * effort "high" and the turn ended with no reply and no tool call.
 */
export const THINKING_HEADROOM_TOKENS = 16_000;

/**
 * The `max_tokens` to send: the request's, plus thinking room when needed,
 * never above the served model's own max (the orchestrator sizes its cap
 * for the model it asked for; a fallback model may write less).
 */
export const outputCap = (
  model: Model<Api>,
  requested: number | undefined,
  alwaysThinks: boolean
): number | undefined => {
  if (!requested) {
    return requested;
  }
  const wanted = alwaysThinks
    ? requested + THINKING_HEADROOM_TOKENS
    : requested;
  return model.maxTokens > 0 ? Math.min(model.maxTokens, wanted) : wanted;
};

// ---- OAuth login sessions ------------------------------------------------------

type LoginStatus = "pending" | "done" | "error";

interface PendingPrompt {
  message: string;
  placeholder?: string;
  reject: (error: Error) => void;
  resolve: (value: string) => void;
}

interface LoginSession {
  abort: AbortController;
  /** A Google CLI's own sign-in or installer (its state is the session's). */
  cli?: CliLogin;
  /** What `cli` runs. */
  cliTask?: "sign-in" | "install";
  createdAt: number;
  id: string;
  instructions?: string;
  markReady: () => void;
  message?: string;
  prompt?: PendingPrompt;
  provider: string;
  queuedCode?: string;
  ready: Promise<void>;
  status: LoginStatus;
  url?: string;
  userCode?: string;
  verificationUri?: string;
}

const cliInstallView = (session: LoginSession, cli: CliLogin) => {
  const view = cli.view();
  return {
    loginId: session.id,
    provider: session.provider,
    task: "install",
    status: view.status,
    ...(view.message ? { message: view.message } : {}),
    ...(view.progress ? { progress: view.progress } : {}),
    instructions: "Installing Google's Antigravity CLI…",
    needsCode: false,
  };
};

const cliLoginView = (session: LoginSession, cli: CliLogin) => {
  if (session.cliTask === "install") {
    return cliInstallView(session, cli);
  }
  const view = cli.view();
  return {
    loginId: session.id,
    provider: session.provider,
    status: view.status,
    ...(view.message ? { message: view.message } : {}),
    ...(view.url ? { url: view.url } : {}),
    instructions: view.url
      ? "Finish signing in with Google in your browser. No window? Open the sign-in page."
      : "Finish signing in with Google in the browser window that opened.",
    needsCode: view.needsCode,
    ...(view.needsCode
      ? { promptMessage: "Paste the authorization code from the browser." }
      : {}),
  };
};

const piLoginView = (session: LoginSession) => ({
  loginId: session.id,
  provider: session.provider,
  status: session.status,
  ...(session.message ? { message: session.message } : {}),
  ...(session.url ? { url: session.url } : {}),
  ...(session.userCode ? { userCode: session.userCode } : {}),
  ...(session.verificationUri
    ? { verificationUri: session.verificationUri }
    : {}),
  ...(session.instructions ? { instructions: session.instructions } : {}),
  needsCode: Boolean(session.prompt),
  ...(session.prompt ? { promptMessage: session.prompt.message } : {}),
});

const loginView = (session: LoginSession) =>
  session.cli ? cliLoginView(session, session.cli) : piLoginView(session);

const createLoginSession = (provider: string): LoginSession => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return {
    id: randomUUID(),
    provider,
    status: "pending",
    abort: new AbortController(),
    createdAt: Date.now(),
    ready: promise,
    markReady: () => {
      resolve();
    },
  };
};

/** The interaction pi-ai's login flow drives for one session. */
const loginInteraction = (session: LoginSession): AuthInteraction => ({
  signal: session.abort.signal,
  notify: (event) => {
    if (event.type === "auth_url") {
      session.url = event.url;
      session.instructions = event.instructions;
      session.markReady();
    } else if (event.type === "device_code") {
      session.userCode = event.userCode;
      session.verificationUri = event.verificationUri;
      session.url = event.verificationUri;
      session.markReady();
    } else {
      session.message = event.message;
    }
  },
  prompt: (prompt: AuthPrompt) => {
    if (prompt.type === "select") {
      return Promise.resolve(prompt.default ?? prompt.options[0]?.id ?? "");
    }
    // GitHub Copilot asks for an Enterprise domain first: github.com.
    if (prompt.type === "text" && ENTERPRISE_PROMPT.test(prompt.message)) {
      return Promise.resolve("");
    }
    if (session.queuedCode !== undefined) {
      const code = session.queuedCode;
      session.queuedCode = undefined;
      return Promise.resolve(code);
    }
    return new Promise<string>((resolve, reject) => {
      const pending: PendingPrompt = {
        message: prompt.message,
        placeholder: "placeholder" in prompt ? prompt.placeholder : undefined,
        resolve: (value) => {
          session.prompt = undefined;
          resolve(value);
        },
        reject: (error) => {
          session.prompt = undefined;
          reject(error);
        },
      };
      session.prompt = pending;
      session.markReady();
      prompt.signal?.addEventListener("abort", () => {
        if (session.prompt === pending) {
          pending.reject(new Error("Prompt no longer needed"));
        }
      });
    });
  },
});

// ---- the gateway ---------------------------------------------------------------

/** The gateway providers served by a Google CLI, and which CLI. */
const GOOGLE_CLIS: Readonly<Record<string, GoogleCliId>> = {
  [ANTIGRAVITY_PROVIDER.id]: ANTIGRAVITY_PROVIDER.cli,
  [GEMINI_CLI_PROVIDER.id]: GEMINI_CLI_PROVIDER.cli,
};

const sessionPending = (session: LoginSession): boolean =>
  (session.cli?.view().status ?? session.status) === "pending";

export const createLlmGateway = (opts: LlmGatewayOptions): LlmGateway => {
  // Literal imports for the sign-in flows, so the desktop bundle carries them
  // (pi-ai otherwise loads them from its own files through a variable path).
  registerLazyOAuthFlows();
  const llmDir = join(opts.dataDir, "llm");
  // The one place every AI sign-in lives (pi-ai's auth.json shape).
  const credentials = createFileCredentialStore(join(llmDir, "auth.json"));
  const models = (opts.models ?? createDefaultModels)(credentials);
  if (opts.googleCli) {
    models.setProvider(googleCliProvider(ANTIGRAVITY_PROVIDER, opts.googleCli));
    models.setProvider(googleCliProvider(GEMINI_CLI_PROVIDER, opts.googleCli));
  }
  const providers = opts.providers ?? GATEWAY_PROVIDERS;
  const loadImage = opts.loadImage ?? defaultImageLoader;
  const getDeviceId = deviceIdReader(llmDir);
  const logins = new Map<string, LoginSession>();

  /**
   * The provider's auth when it can be used now: an OAuth sign-in pi-ai can
   * still renew (an expired one that can't is signed out: "Sign in again").
   */
  const authOf = async (providerId: string): Promise<AuthCheck | undefined> => {
    if (!models.getProvider(providerId)) {
      return;
    }
    try {
      const auth = await models.checkAuth(providerId);
      if (auth?.type === "oauth") {
        // Refreshes only when due; rejects when the refresh fails.
        await models.getAuth(providerId);
      }
      return auth;
    } catch {
      // A broken or expired credential counts as signed out.
    }
  };

  /** Imports the CLIs' logins once per install (see `importLogins`). */
  const importOnce = async (): Promise<void> => {
    const marker = join(llmDir, "cli-logins-imported");
    if (!opts.importLogins || existsSync(marker)) {
      return;
    }
    try {
      const found = await opts.importLogins();
      for (const [providerId, credential] of Object.entries(found)) {
        // biome-ignore lint/performance/noAwaitInLoops: a handful, in order.
        if (await credentials.read(providerId)) {
          continue;
        }
        await credentials.modify(providerId, () => Promise.resolve(credential));
        // Kept only when pi-ai can use it (Copilot: GitHub gives it a token).
        if (!(await authOf(providerId))) {
          await credentials.delete(providerId);
          continue;
        }
        opts.log?.(`AI accounts: imported the ${providerId} sign-in once`);
      }
    } catch (error) {
      opts.log?.(
        `AI accounts: importing CLI logins failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    mkdirSync(llmDir, { recursive: true, mode: 0o700 });
    writeFileSync(marker, new Date().toISOString(), { mode: 0o600 });
  };
  const ready = importOnce();

  const defaultModelOf = (provider: GatewayProvider) =>
    models.getModel(provider.id, provider.defaultModel) ??
    models.getModel(
      provider.id,
      models.getProvider(provider.id)?.getDefaultModelId?.() ?? ""
    ) ??
    models.getModels(provider.id)[0];

  const resolveModel = async (
    requested: string
  ): Promise<Resolved | undefined> => {
    for (const [providerId, modelId] of candidates(requested)) {
      const model = models.getModel(providerId, modelId);
      // biome-ignore lint/performance/noAwaitInLoops: first match wins, in order.
      const auth = model ? await authOf(providerId) : undefined;
      if (model && auth) {
        return { model, auth };
      }
    }
    for (const provider of providers) {
      // biome-ignore lint/performance/noAwaitInLoops: fallback order matters.
      const auth = await authOf(provider.id);
      const model = auth ? defaultModelOf(provider) : undefined;
      if (model && auth) {
        return {
          model,
          auth,
          note: `${requested || "(none)"} is not available; using ${model.provider}/${model.id}`,
        };
      }
    }
  };

  const streamOptions = (
    request: ParsedRequest,
    model: Model<Api>,
    signal: AbortSignal,
    onFailure: (failure: UpstreamFailure) => void,
    limits: Headers
  ): ModelsSimpleStreamOptions => {
    const alwaysThinks = thinksAlways(model);
    const level =
      request.reasoning ?? (alwaysThinks ? DEFAULT_EFFORT : undefined);
    const reasoning =
      level && model.reasoning ? clampThinkingLevel(model, level) : undefined;
    const maxTokens = outputCap(model, request.maxTokens, alwaysThinks);
    // Responses-API reasoning models reject a sampling temperature.
    const keepsTemperature =
      model.api === "anthropic-messages" || model.api === "openai-completions";
    const sessionId = createHash("sha256")
      .update(
        `${model.provider}/${model.id}\n${request.context.systemPrompt ?? ""}`
      )
      .digest("hex")
      .slice(0, SESSION_ID_LENGTH);
    return {
      signal,
      sessionId,
      ...(maxTokens ? { maxTokens } : {}),
      // The provider's plan-limit headers ride on the gateway's answer, so
      // the usage meter sees what the provider really reported.
      onResponse: (response) => {
        copyLimitHeaders(response.headers, limits);
        if (response.status >= HTTP_ERROR_MIN) {
          onFailure(response);
        }
      },
      ...(keepsTemperature && request.temperature !== undefined
        ? { temperature: request.temperature }
        : {}),
      ...(reasoning && reasoning !== "off" ? { reasoning } : {}),
      ...(request.toolChoice ? { toolChoice: request.toolChoice } : {}),
    };
  };

  const sseResponse = (
    events: AsyncIterator<AssistantMessageEvent>,
    first: AssistantMessageEvent,
    meta: ResponseMeta,
    headers: Headers,
    abort: AbortController
  ): Response => {
    const encoder = new TextEncoder();
    const translator = createChunkTranslator(meta);
    const pump = async (
      controller: ReadableStreamDefaultController<Uint8Array>
    ) => {
      const send = (data: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      };
      send(translator.start());
      let event: AssistantMessageEvent | undefined = first;
      while (event) {
        if (event.type === "done") {
          send(translator.finish(event.message));
          break;
        }
        if (event.type === "error") {
          send({
            error: {
              message: event.error.errorMessage ?? "Model error",
              code: errorStatus(event.error),
            },
          });
          break;
        }
        for (const chunk of translator.event(event)) {
          send(chunk);
        }
        // biome-ignore lint/performance/noAwaitInLoops: a stream is sequential.
        const next = await events.next();
        event = next.done ? undefined : next.value;
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    };
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        pump(controller).catch((error: unknown) => {
          try {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ error: { message: error instanceof Error ? error.message : String(error), code: HTTP_BAD_GATEWAY } })}\n\ndata: [DONE]\n\n`
              )
            );
            controller.close();
          } catch {
            // The client went away.
          }
        });
      },
      cancel: () => {
        abort.abort();
      },
    });
    headers.set("content-type", "text/event-stream; charset=utf-8");
    headers.set("cache-control", "no-cache");
    return new Response(body, { headers });
  };

  /** Starts a model request: its events, first event, and failed response. */
  const startStream = async (
    model: Model<Api>,
    parsed: ParsedRequest,
    signal: AbortSignal,
    limits: Headers
  ) => {
    let upstream: UpstreamFailure | undefined;
    const stream = models.streamSimple(
      model,
      parsed.context,
      streamOptions(
        parsed,
        model,
        signal,
        (failure) => {
          upstream = failure;
        },
        limits
      )
    );
    const events = stream[Symbol.asyncIterator]();
    const first = await events.next();
    return { stream, events, first, upstream };
  };

  /**
   * A failed model request as an OpenAI error, with the provider's status and,
   * for a rate or usage limit, when it lifts (`retry-after`, seconds).
   */
  const upstreamError = (
    message: AssistantMessage,
    upstream: UpstreamFailure | undefined,
    headers?: Headers
  ): Response => {
    const response = errorJson(
      errorStatus(message, upstream),
      message.errorMessage ?? "Model error",
      "error",
      headers
    );
    const after = retryAfterSeconds(upstream?.headers);
    if (after !== undefined) {
      response.headers.set("retry-after", String(after));
    }
    return response;
  };

  /** The provider's default model, when it isn't `model` (a 404 fallback). */
  const otherDefaultOf = (model: Model<Api>): Model<Api> | undefined => {
    const provider = providers.find((entry) => entry.id === model.provider);
    const fallback = provider ? defaultModelOf(provider) : undefined;
    return fallback && fallback.id !== model.id ? fallback : undefined;
  };

  /**
   * Starts the request on the resolved model; a model this subscription
   * doesn't offer (404) is retried once on the provider's default model,
   * with a note saying so.
   */
  const startWithFallback = async (
    resolved: Resolved,
    body: Record<string, unknown>,
    signal: AbortSignal,
    limits: Headers
  ) => {
    const parsed = await parseChatRequest(body, resolved.model, loadImage);
    const started = await startStream(resolved.model, parsed, signal, limits);
    const notFound =
      started.first.value?.type === "error" &&
      started.upstream?.status === HTTP_NOT_FOUND;
    const fallback = notFound ? otherDefaultOf(resolved.model) : undefined;
    if (!fallback) {
      return { ...resolved, parsed, started };
    }
    const retried = await parseChatRequest(body, fallback, loadImage);
    return {
      model: fallback,
      note: `${resolved.model.provider}/${resolved.model.id} isn't available on this subscription; using ${fallback.provider}/${fallback.id}`,
      parsed: retried,
      started: await startStream(fallback, retried, signal, limits),
    };
  };

  const chatCompletions = async (request: Request): Promise<Response> => {
    const body = await readBody(request);
    if (!body) {
      return errorJson(HTTP_BAD_REQUEST, "Expected a JSON body");
    }
    const requested = typeof body.model === "string" ? body.model : "";
    const resolved = await resolveModel(requested);
    if (!resolved) {
      return errorJson(
        HTTP_UNAUTHORIZED,
        NOT_SIGNED_IN,
        "authentication_error"
      );
    }
    const abort = new AbortController();
    request.signal.addEventListener("abort", () => abort.abort());
    const { auth } = resolved;
    const limits = new Headers();
    const { model, note, parsed, started } = await startWithFallback(
      resolved,
      body,
      abort.signal,
      limits
    );
    const { stream, events, first, upstream } = started;
    const meta: ResponseMeta = {
      id: `chatcmpl-${randomUUID()}`,
      created: Math.floor(Date.now() / 1000),
      model,
      // A subscription isn't billed per token.
      costOf: (done) => (auth.type === "oauth" ? 0 : done.usage.cost.total),
    };
    const headers = new Headers({
      "x-handoff-model": `${model.provider}/${model.id}`,
    });
    if (note) {
      headers.set("x-handoff-model-fallback", note);
    }
    copyLimitHeaders(limits, headers);
    if (first.done) {
      return errorJson(HTTP_BAD_GATEWAY, "The model returned nothing");
    }
    // A setup failure (no auth, refresh failed, the provider said no)
    // answers with its status and the limit headers.
    if (first.value.type === "error") {
      return upstreamError(first.value.error, upstream, headers);
    }
    if (parsed.stream) {
      return sseResponse(events, first.value, meta, headers, abort);
    }
    const message = await stream.result();
    if (message.stopReason === "error" || message.stopReason === "aborted") {
      copyLimitHeaders(limits, headers);
      return upstreamError(message, upstream, headers);
    }
    copyLimitHeaders(limits, headers);
    return Response.json(toCompletion(message, meta), { headers });
  };

  const listModels = async (): Promise<Response> => {
    const data: Record<string, unknown>[] = [];
    for (const provider of providers) {
      // biome-ignore lint/performance/noAwaitInLoops: a handful of providers.
      if (!(await authOf(provider.id))) {
        continue;
      }
      for (const model of models.getModels(provider.id)) {
        data.push({
          id: `${provider.id}/${model.id}`,
          object: "model",
          name: model.name,
          provider: provider.id,
          reasoning: model.reasoning,
          input: model.input,
        });
      }
    }
    return Response.json({ object: "list", data });
  };

  const loginPending = (providerId: string): boolean =>
    [...logins.values()].some(
      (session) => session.provider === providerId && sessionPending(session)
    );

  /** A Google CLI provider's row: installed, signed in, and how. */
  const cliStatus = async (provider: GatewayProvider, cli: GoogleCliId) => {
    const state = await opts.googleCli?.state?.(cli);
    if (!state) {
      return;
    }
    let kind: "oauth" | "api_key" | null = null;
    if (state.signedIn) {
      kind = state.method === "api_key" ? "api_key" : "oauth";
    }
    return {
      id: provider.id,
      label: provider.label,
      signedIn: state.signedIn,
      kind,
      source: state.signedIn ? `${cli} login` : null,
      supportsOAuth: Boolean(opts.googleCli?.login),
      // Gemini CLI also runs on a Gemini API key saved here.
      supportsApiKey: cli === "gemini-cli",
      loginPending: loginPending(provider.id),
      cli: {
        installed: state.installed,
        canInstall: cli === "antigravity" && Boolean(opts.googleCli?.install),
        ...(state.keySaved ? { keySaved: true } : {}),
        ...(state.appInstalled === undefined
          ? {}
          : { appInstalled: state.appInstalled }),
        ...(state.account ? { account: state.account } : {}),
        ...(state.problem ? { problem: state.problem } : {}),
      },
    };
  };

  /** A pi-ai provider's row: the one sign-in, or "Sign in again". */
  const piStatus = async (
    provider: GatewayProvider,
    piProvider: { auth: { apiKey?: unknown; oauth?: unknown } }
  ) => {
    const auth = await authOf(provider.id);
    const own = auth ? undefined : await credentials.read(provider.id);
    return {
      id: provider.id,
      label: provider.label,
      signedIn: Boolean(auth),
      kind: auth?.type ?? null,
      source: auth?.source ?? null,
      // Signed in once, but it can't be renewed: "Sign in again".
      ...(own?.type === "oauth" ? { expired: true } : {}),
      supportsOAuth: Boolean(piProvider.auth.oauth),
      supportsApiKey: Boolean(piProvider.auth.apiKey),
      loginPending: loginPending(provider.id),
    };
  };

  const authStatus = async (): Promise<Response> => {
    const out: Record<string, unknown>[] = [];
    for (const provider of providers) {
      const piProvider = models.getProvider(provider.id);
      if (!piProvider) {
        continue;
      }
      const cli = GOOGLE_CLIS[provider.id];
      // biome-ignore lint/performance/noAwaitInLoops: a handful of providers.
      const cliRow = cli ? await cliStatus(provider, cli) : undefined;
      out.push(cliRow ?? (await piStatus(provider, piProvider)));
    }
    const fallback = await resolveModel("");
    return Response.json({
      providers: out,
      defaultModel: fallback
        ? `${fallback.model.provider}/${fallback.model.id}`
        : null,
    });
  };

  const pruneLogins = () => {
    const now = Date.now();
    for (const [id, session] of logins) {
      if (now - session.createdAt > LOGIN_TTL_MS) {
        session.abort.abort();
        session.cli?.cancel();
        logins.delete(id);
      }
    }
  };

  /** Ends the provider's sign-ins still open (a new one replaces them). */
  const endPending = (providerId: string, message: string): void => {
    for (const session of logins.values()) {
      if (session.provider === providerId && sessionPending(session)) {
        session.abort.abort();
        session.cli?.cancel();
        session.status = "error";
        session.message = message;
      }
    }
  };

  /**
   * Runs a Google CLI's own sign-in (opens the browser from the CLI), or its
   * official installer.
   */
  const startCliLogin = async (
    providerId: string,
    cli: GoogleCliId,
    start: (cli: GoogleCliId) => CliLogin,
    task: "sign-in" | "install" = "sign-in"
  ): Promise<Response> => {
    endPending(
      providerId,
      task === "install"
        ? "Replaced by an install"
        : "Replaced by a new sign-in"
    );
    const session = createLoginSession(providerId);
    session.cliTask = task;
    try {
      session.cli = start(cli);
    } catch (error) {
      return Response.json({
        status: "error",
        provider: providerId,
        needsCode: false,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    logins.set(session.id, session);
    // Its URL (or the end) usually shows within a moment; an install is
    // followed by polling.
    const deadline = Date.now() + (task === "install" ? 0 : CLI_LOGIN_WAIT_MS);
    while (
      Date.now() < deadline &&
      session.cli.view().status === "pending" &&
      !session.cli.view().url
    ) {
      // biome-ignore lint/performance/noAwaitInLoops: polling the CLI's output.
      await new Promise((resolve) => setTimeout(resolve, CLI_LOGIN_POLL_MS));
    }
    return Response.json(loginView(session));
  };

  const startOAuth = async (providerId: string): Promise<Response> => {
    endPending(providerId, "Replaced by a new sign-in");
    const session = createLoginSession(providerId);
    logins.set(session.id, session);
    const timer = setTimeout(() => {
      session.abort.abort();
    }, LOGIN_TTL_MS);
    models
      .login(providerId, "oauth", loginInteraction(session), { getDeviceId })
      .then(() => {
        session.status = "done";
        session.message = "Signed in";
      })
      .catch((error: unknown) => {
        if (session.status === "pending") {
          session.status = "error";
          session.message =
            error instanceof Error ? error.message : String(error);
        }
      })
      .finally(() => {
        clearTimeout(timer);
        session.prompt?.reject(new Error("Login finished"));
        session.markReady();
      });
    await Promise.race([
      session.ready,
      new Promise((resolve) => setTimeout(resolve, LOGIN_READY_WAIT_MS)),
    ]);
    return Response.json(loginView(session));
  };

  /**
   * A Google CLI: save Gemini CLI's API key (passed to it as GEMINI_API_KEY,
   * host-logins.ts), run the CLI's installer, or its own sign-in.
   */
  const googleCliLogin = async (
    providerId: string,
    cli: GoogleCliId,
    request: { apiKey: string; install: boolean }
  ): Promise<Response | undefined> => {
    if (cli === "gemini-cli" && request.apiKey) {
      const key = request.apiKey;
      await credentials.modify(providerId, () =>
        Promise.resolve({ type: "api_key" as const, key })
      );
      return Response.json({ status: "done", provider: providerId });
    }
    const install = opts.googleCli?.install;
    if (request.install) {
      if (!install) {
        return errorJson(HTTP_BAD_REQUEST, "Installing isn't available here");
      }
      return await startCliLogin(providerId, cli, install, "install");
    }
    const startCli = opts.googleCli?.login;
    if (startCli) {
      return await startCliLogin(providerId, cli, startCli);
    }
  };

  const saveApiKey = async (
    piProvider: { auth: { apiKey?: unknown }; name: string },
    providerId: string,
    apiKey: string
  ): Promise<Response> => {
    if (!piProvider.auth.apiKey) {
      return errorJson(
        HTTP_BAD_REQUEST,
        `${piProvider.name} doesn't take an API key`
      );
    }
    await credentials.modify(providerId, () =>
      Promise.resolve({ type: "api_key" as const, key: apiKey })
    );
    return Response.json({ status: "done", provider: providerId });
  };

  const login = async (request: Request): Promise<Response> => {
    pruneLogins();
    const body = await readBody(request);
    const providerId = typeof body?.provider === "string" ? body.provider : "";
    const piProvider = providers.some((provider) => provider.id === providerId)
      ? models.getProvider(providerId)
      : undefined;
    if (!piProvider) {
      return errorJson(HTTP_BAD_REQUEST, `Unknown provider "${providerId}"`);
    }
    const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
    const cli = GOOGLE_CLIS[providerId];
    const cliAnswer = cli
      ? await googleCliLogin(providerId, cli, {
          apiKey,
          install: body?.install === true,
        })
      : undefined;
    if (cliAnswer) {
      return cliAnswer;
    }
    if (apiKey) {
      return await saveApiKey(piProvider, providerId, apiKey);
    }
    if (!piProvider.auth.oauth) {
      return errorJson(
        HTTP_BAD_REQUEST,
        `${piProvider.name} has no subscription sign-in; use an API key`
      );
    }
    return await startOAuth(providerId);
  };

  const loginRoute = async (
    request: Request,
    id: string,
    isCode: boolean
  ): Promise<Response> => {
    pruneLogins();
    const session = logins.get(id);
    if (!session) {
      return errorJson(HTTP_NOT_FOUND, "Unknown or expired sign-in");
    }
    if (!isCode) {
      return Response.json(loginView(session));
    }
    if (request.method !== "POST") {
      return errorJson(HTTP_NOT_FOUND, "Not found");
    }
    const body = await readBody(request);
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    if (!code) {
      return errorJson(HTTP_BAD_REQUEST, "Expected { code }");
    }
    if (session.cli) {
      session.cli.submitCode(code);
    } else if (session.prompt) {
      session.prompt.resolve(code);
    } else {
      session.queuedCode = code;
    }
    return Response.json(loginView(session));
  };

  const logout = async (request: Request): Promise<Response> => {
    const body = await readBody(request);
    const providerId = typeof body?.provider === "string" ? body.provider : "";
    if (!providers.some((provider) => provider.id === providerId)) {
      return errorJson(HTTP_BAD_REQUEST, `Unknown provider "${providerId}"`);
    }
    endPending(providerId, "Signed out");
    const cli = GOOGLE_CLIS[providerId];
    // Gemini CLI on a key saved here: removing the key is its sign-out.
    if (cli === "gemini-cli" && (await credentials.read(providerId))) {
      await credentials.delete(providerId);
      return Response.json({ status: "done", provider: providerId });
    }
    const cliLogout = opts.googleCli?.logout;
    if (cli && cliLogout) {
      await cliLogout(cli);
      return Response.json({ status: "done", provider: providerId });
    }
    await models.logout(providerId);
    return Response.json({ status: "done", provider: providerId });
  };

  const signedIn = async (
    providerId: string,
    minValidMs?: number
  ): Promise<OAuthCredential | undefined> => {
    await ready;
    if (!models.getProvider(providerId)?.auth.oauth) {
      return;
    }
    if ((await credentials.read(providerId))?.type !== "oauth") {
      return;
    }
    try {
      // Renewed early when a run needs it to last (a CLI can't renew it).
      await models.getAuth(
        providerId,
        minValidMs ? { minOAuthValidityMs: minValidMs } : {}
      );
    } catch {
      // Can't renew it now: still usable while it hasn't expired.
      if (!(await authOf(providerId))) {
        return;
      }
    }
    const after = await credentials.read(providerId);
    return after?.type === "oauth" ? after : undefined;
  };

  const signInExpired = async (providerId: string): Promise<boolean> => {
    await ready;
    if (await authOf(providerId)) {
      return false;
    }
    return (await credentials.read(providerId))?.type === "oauth";
  };

  /** A Google CLI: one real request exactly as an agent run makes it. */
  const verify = async (request: Request): Promise<Response> => {
    const body = await readBody(request);
    const providerId = typeof body?.provider === "string" ? body.provider : "";
    const cli = GOOGLE_CLIS[providerId];
    const check = opts.googleCli?.verify;
    if (!(cli && check)) {
      return errorJson(HTTP_BAD_REQUEST, `Can't verify "${providerId}" here`);
    }
    return Response.json(await check(cli));
  };

  const route = (request: Request, path: string): Promise<Response> => {
    const { method } = request;
    if (path === "/llm/v1/chat/completions" && method === "POST") {
      return chatCompletions(request);
    }
    if (path === "/llm/v1/models" && method === "GET") {
      return listModels();
    }
    if (path === "/llm/auth/status" && method === "GET") {
      return authStatus();
    }
    if (path === "/llm/auth/login" && method === "POST") {
      return login(request);
    }
    if (path === "/llm/auth/logout" && method === "POST") {
      return logout(request);
    }
    if (path === "/llm/auth/verify" && method === "POST") {
      return verify(request);
    }
    const loginMatch = LOGIN_PATH.exec(path)?.groups;
    if (loginMatch?.id) {
      return loginRoute(request, loginMatch.id, Boolean(loginMatch.code));
    }
    return Promise.resolve(errorJson(HTTP_NOT_FOUND, "Not found"));
  };

  return {
    signedIn,
    signInExpired,
    handle: async (request) => {
      const path = new URL(request.url).pathname;
      if (!path.startsWith(PREFIX)) {
        return;
      }
      await ready;
      if (!isAuthorized(request, opts.serviceSecret)) {
        return errorJson(HTTP_UNAUTHORIZED, "Unauthorized");
      }
      try {
        return await route(request, path);
      } catch (error) {
        return errorJson(
          HTTP_BAD_GATEWAY,
          error instanceof Error ? error.message : String(error)
        );
      }
    },
  };
};
