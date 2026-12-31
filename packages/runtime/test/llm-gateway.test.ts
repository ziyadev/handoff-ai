import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type {
  AuthContext,
  CredentialStore,
  FauxProviderHandle,
  OAuthCredential,
  TranscriptContext,
} from "@earendil-works/pi-ai";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { createLlmGateway } from "../src/local/llm-gateway.ts";

const SECRET = "test-secret";
const BASE = "http://127.0.0.1:14337";
const NO_ENV: AuthContext = {
  env: () => Promise.resolve(undefined),
  fileExists: () => Promise.resolve(false),
};
const OAUTH_TOKEN_EXPIRY_MS = 3_600_000;

let dataDir = "";
let faux: FauxProviderHandle;
let seen: TranscriptContext[] = [];
/** The fake subscription's token refresh (tests replace it). */
let refreshFake: (credential: OAuthCredential) => Promise<OAuthCredential> = (
  credential
) => Promise.resolve(credential);

/** Faux "anthropic" (Claude ids) and an OAuth-only provider. */
const buildModels = (credentials: CredentialStore) => {
  const models = createModels({ credentials, authContext: NO_ENV });
  faux = fauxProvider({
    provider: "anthropic",
    api: "anthropic-messages",
    models: [
      { id: "claude-sonnet-5-6", reasoning: true },
      { id: "claude-opus-5-5", reasoning: true },
    ],
  });
  models.setProvider(faux.provider);
  models.setProvider({
    ...faux.provider,
    id: "fake-sub",
    name: "Fake subscription",
    getModels: () => [],
    auth: {
      oauth: {
        name: "Fake (subscription)",
        login: async (interaction) => {
          interaction.notify({
            type: "auth_url",
            url: "https://example.test/authorize",
            instructions: "Sign in",
          });
          const code = await interaction.prompt({
            type: "manual_code",
            message: "Paste the code",
          });
          return {
            type: "oauth",
            access: code,
            refresh: "refresh",
            expires: Date.now() + OAUTH_TOKEN_EXPIRY_MS,
          };
        },
        refresh: (credential) => refreshFake(credential),
        toAuth: (credential) => Promise.resolve({ apiKey: credential.access }),
      },
    },
  });
  return models;
};

const gatewayFor = () =>
  createLlmGateway({
    dataDir,
    serviceSecret: SECRET,
    models: buildModels,
    providers: [
      { id: "fake-sub", label: "Fake", defaultModel: "none" },
      { id: "anthropic", label: "Claude", defaultModel: "claude-sonnet-5-6" },
    ],
  });

const call = async (
  gateway: ReturnType<typeof createLlmGateway>,
  path: string,
  body?: unknown
): Promise<Response> => {
  const response = await gateway.handle(
    new Request(`${BASE}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${SECRET}`,
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  );
  if (!response) {
    throw new Error(`no response for ${path}`);
  }
  return response;
};

/** The `data:` payloads of an SSE body (without [DONE]) and whether it ended. */
const readSse = async (
  response: Response
): Promise<{ chunks: Record<string, unknown>[]; done: boolean }> => {
  const text = await response.text();
  const chunks: Record<string, unknown>[] = [];
  let done = false;
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ")) {
      continue;
    }
    const data = line.slice("data: ".length);
    if (data === "[DONE]") {
      done = true;
      continue;
    }
    chunks.push(JSON.parse(data) as Record<string, unknown>);
  }
  return { chunks, done };
};

interface ChunkChoice {
  delta: {
    content?: string;
    reasoning?: string;
    reasoning_details?: Record<string, unknown>[];
    tool_calls?: {
      function: { arguments?: string; name?: string };
      id?: string;
      index: number;
      type?: string;
    }[];
  };
  finish_reason: string | null;
}

const choiceOf = (chunk: Record<string, unknown>): ChunkChoice =>
  (chunk.choices as ChunkChoice[])[0] as ChunkChoice;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "wait",
      description: "Wait for events",
      parameters: {
        type: "object",
        properties: { reason: { type: "string" } },
        required: ["reason"],
      },
    },
  },
];

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "llm-gateway-"));
  seen = [];
  refreshFake = (credential) => Promise.resolve(credential);
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe("routing and auth", () => {
  test("ignores paths outside /llm/ and needs the service secret", async () => {
    const gateway = gatewayFor();
    expect(
      await gateway.handle(new Request(`${BASE}/harness/start`))
    ).toBeUndefined();
    const denied = await gateway.handle(
      new Request(`${BASE}/llm/v1/models`, {
        headers: { authorization: "Bearer wrong" },
      })
    );
    expect(denied?.status).toBe(401);
  });

  test("lists the models of signed-in providers", async () => {
    const response = await call(gatewayFor(), "/llm/v1/models");
    const body = (await response.json()) as { data: { id: string }[] };
    expect(body.data.map((model) => model.id)).toEqual([
      "anthropic/claude-sonnet-5-6",
      "anthropic/claude-opus-5-5",
    ]);
  });
});

describe("chat completions", () => {
  test("streams text and thinking as OpenAI chunks with usage and cost", async () => {
    const gateway = gatewayFor();
    faux.setResponses([
      (context) => {
        seen.push(context);
        return fauxAssistantMessage([
          fauxThinking("Let me think."),
          fauxText("Hello there, world."),
        ]);
      },
    ]);
    const response = await call(gateway, "/llm/v1/chat/completions", {
      model: "anthropic/claude-sonnet-5-6",
      stream: true,
      stream_options: { include_usage: true },
      usage: { include: true },
      provider: { require_parameters: true },
      cache_control: { type: "ephemeral" },
      max_tokens: 512,
      messages: [
        {
          role: "system",
          content: [
            {
              type: "text",
              text: "Be brief.",
              cache_control: { type: "ephemeral" },
            },
          ],
        },
        { role: "user", content: "Hi" },
      ],
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("x-handoff-model")).toBe(
      "anthropic/claude-sonnet-5-6"
    );
    const { chunks, done } = await readSse(response);
    expect(done).toBe(true);
    const choices = chunks.map(choiceOf);
    expect(choices[0]?.delta).toEqual({ role: "assistant", content: "" });
    const text = choices.map((choice) => choice.delta.content ?? "").join("");
    expect(text).toBe("Hello there, world.");
    const reasoning = choices
      .map((choice) => choice.delta.reasoning ?? "")
      .join("");
    expect(reasoning).toBe("Let me think.");
    const detail = choices.find((choice) => choice.delta.reasoning_details)
      ?.delta.reasoning_details?.[0];
    expect(detail?.type).toBe("reasoning.text");
    expect(detail?.id).toBe("pi:anthropic/claude-sonnet-5-6");
    const last = chunks.at(-1) as Record<string, unknown>;
    expect(choiceOf(last).finish_reason).toBe("stop");
    const usage = last.usage as Record<string, number>;
    expect(usage.prompt_tokens).toBeGreaterThan(0);
    expect(usage.completion_tokens).toBeGreaterThan(0);
    expect(typeof usage.cost).toBe("number");

    const [request] = seen;
    const [system] = request?.messages ?? [];
    expect(system?.role).toBe("system");
    expect(system?.role === "system" ? system.content : "").toBe("Be brief.");
    expect(request?.messages.at(-1)?.role).toBe("user");
  });

  test("streams tool calls as tool_calls deltas", async () => {
    const gateway = gatewayFor();
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxText("Waiting."),
          fauxToolCall("wait", { reason: "ci is running" }, { id: "toolu_1" }),
        ],
        { stopReason: "toolUse" }
      ),
    ]);
    const response = await call(gateway, "/llm/v1/chat/completions", {
      model: "anthropic/claude-sonnet-5-6",
      stream: true,
      tools: TOOLS,
      tool_choice: "auto",
      messages: [{ role: "user", content: "Wait for CI" }],
    });
    const { chunks } = await readSse(response);
    const deltas = chunks.flatMap(
      (chunk) => choiceOf(chunk).delta.tool_calls ?? []
    );
    const [header] = deltas;
    expect(header).toEqual({
      index: 0,
      id: "toolu_1",
      type: "function",
      function: { name: "wait", arguments: "" },
    });
    const args = deltas.map((delta) => delta.function.arguments ?? "").join("");
    expect(JSON.parse(args)).toEqual({ reason: "ci is running" });
    expect(
      choiceOf(chunks.at(-1) as Record<string, unknown>).finish_reason
    ).toBe("tool_calls");
  });

  test("answers without streaming, translating history and tool results", async () => {
    const gateway = gatewayFor();
    faux.setResponses([
      (context) => {
        seen.push(context);
        return fauxAssistantMessage(
          [fauxToolCall("wait", { reason: "done" }, { id: "toolu_2" })],
          { stopReason: "toolUse" }
        );
      },
    ]);
    const response = await call(gateway, "/llm/v1/chat/completions", {
      model: "anthropic/claude-sonnet-5-6",
      tools: TOOLS,
      tool_choice: "required",
      messages: [
        { role: "system", content: "You orchestrate." },
        {
          role: "user",
          content: [
            { type: "text", text: "Look" },
            {
              type: "image_url",
              image_url: { url: "data:image/png;base64,iVBORw0KGgo=" },
            },
          ],
        },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call:1",
              type: "function",
              function: { name: "wait", arguments: '{"reason":"first"}' },
            },
          ],
        },
        { role: "tool", tool_call_id: "call:1", content: "woke up" },
      ],
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      choices: {
        finish_reason: string;
        message: {
          content: string | null;
          tool_calls: {
            function: { arguments: string; name: string };
            id: string;
          }[];
        };
      }[];
      object: string;
      usage: { cost: number; prompt_tokens: number };
    };
    expect(body.object).toBe("chat.completion");
    const [choice] = body.choices;
    expect(choice?.finish_reason).toBe("tool_calls");
    expect(choice?.message.tool_calls[0]?.id).toBe("toolu_2");
    expect(
      JSON.parse(choice?.message.tool_calls[0]?.function.arguments ?? "")
    ).toEqual({
      reason: "done",
    });
    expect(body.usage.prompt_tokens).toBeGreaterThan(0);

    const messages = seen[0]?.messages ?? [];
    const user = messages.find((message) => message.role === "user");
    expect(user?.role === "user" && Array.isArray(user.content)).toBe(true);
    if (user?.role === "user" && Array.isArray(user.content)) {
      expect(user.content[1]).toEqual({
        type: "image",
        mimeType: "image/png",
        data: "iVBORw0KGgo=",
      });
    }
    const assistant = messages.find((message) => message.role === "assistant");
    const call0 =
      assistant?.role === "assistant" ? assistant.content[0] : undefined;
    // Anthropic tool ids are sanitized, consistently for the result.
    expect(call0).toMatchObject({
      type: "toolCall",
      id: "call_1",
      name: "wait",
      arguments: { reason: "first" },
    });
    const result = messages.find((message) => message.role === "toolResult");
    expect(result).toMatchObject({
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "wait",
      content: [{ type: "text", text: "woke up" }],
    });
    // "required" becomes an instruction (pi only has auto/none).
    expect(messages.at(-1)?.role).toBe("system");
  });

  test("a JSON-schema answer (Generate avatar): the schema reaches the model", async () => {
    const gateway = gatewayFor();
    faux.setResponses([
      (context) => {
        seen.push(context);
        return fauxAssistantMessage([fauxText('{"name":"Fixer"}')]);
      },
    ]);
    const response = await call(gateway, "/llm/v1/chat/completions", {
      model: "anthropic/claude-sonnet-5-6",
      max_tokens: 6000,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "mark",
          strict: false,
          schema: { type: "object", required: ["parts"] },
        },
      },
      messages: [
        { role: "system", content: "You design marks." },
        { role: "user", content: "Draw Fixer." },
      ],
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      choices: { message: { content: string } }[];
    };
    expect(body.choices[0]?.message.content).toBe('{"name":"Fixer"}');
    const last = seen[0]?.messages.at(-1);
    expect(last?.role).toBe("system");
    expect(JSON.stringify(last)).toContain('\\"required\\":[\\"parts\\"]');
  });

  test("maps OpenRouter slugs and falls back to a signed-in model", async () => {
    const gateway = gatewayFor();
    faux.setResponses([
      fauxAssistantMessage("one"),
      fauxAssistantMessage("two"),
    ]);
    const mapped = await call(gateway, "/llm/v1/chat/completions", {
      model: "anthropic/claude-opus-5.5",
      messages: [{ role: "user", content: "Hi" }],
    });
    expect(mapped.headers.get("x-handoff-model")).toBe(
      "anthropic/claude-opus-5-5"
    );
    expect(mapped.headers.get("x-handoff-model-fallback")).toBeNull();
    const fallback = await call(gateway, "/llm/v1/chat/completions", {
      model: "z-ai/glm-5.3",
      messages: [{ role: "user", content: "Hi" }],
    });
    expect(fallback.headers.get("x-handoff-model")).toBe(
      "anthropic/claude-sonnet-5-6"
    );
    expect(fallback.headers.get("x-handoff-model-fallback")).toContain(
      "z-ai/glm-5.3"
    );
  });

  test("hands this model's thinking back from reasoning_details", async () => {
    const gateway = gatewayFor();
    faux.setResponses([
      (context) => {
        seen.push(context);
        return fauxAssistantMessage("ok");
      },
    ]);
    await call(gateway, "/llm/v1/chat/completions", {
      model: "anthropic/claude-sonnet-5-6",
      messages: [
        { role: "user", content: "Hi" },
        {
          role: "assistant",
          content: "Calling.",
          reasoning_details: [
            {
              type: "reasoning.text",
              text: "mine",
              signature: "sig",
              id: "pi:anthropic/claude-sonnet-5-6",
            },
            { type: "reasoning.text", text: "theirs", signature: "other" },
          ],
        },
        { role: "user", content: "Go on" },
      ],
    });
    const assistant = seen[0]?.messages.find(
      (message) => message.role === "assistant"
    );
    expect(assistant?.role === "assistant" ? assistant.content : []).toEqual([
      { type: "thinking", thinking: "mine", thinkingSignature: "sig" },
      { type: "text", text: "Calling." },
    ]);
  });

  test("reports a model error with an HTTP status", async () => {
    const gateway = gatewayFor();
    faux.setResponses([]);
    const response = await call(gateway, "/llm/v1/chat/completions", {
      model: "anthropic/claude-sonnet-5-6",
      messages: [{ role: "user", content: "Hi" }],
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toContain("faux");
  });
});

describe("sign-in", () => {
  test("stores an API key (0600) and signs out", async () => {
    const gateway = gatewayFor();
    const saved = await call(gateway, "/llm/auth/login", {
      provider: "anthropic",
      apiKey: "sk-test",
    });
    expect(saved.status).toBe(200);
    const file = join(dataDir, "llm", "auth.json");
    const mode = (await stat(file)).mode % 0o1000;
    expect(mode).toBe(0o600);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      anthropic: { type: "api_key", key: "sk-test" },
    });
    await call(gateway, "/llm/auth/logout", { provider: "anthropic" });
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({});
  });

  test("runs an OAuth sign-in with a pasted code", async () => {
    const gateway = gatewayFor();
    const before = (await (await call(gateway, "/llm/auth/status")).json()) as {
      providers: { id: string; signedIn: boolean }[];
    };
    expect(before.providers.find((p) => p.id === "fake-sub")?.signedIn).toBe(
      false
    );

    const started = (await (
      await call(gateway, "/llm/auth/login", { provider: "fake-sub" })
    ).json()) as { loginId: string; status: string; url: string };
    expect(started.status).toBe("pending");
    expect(started.url).toBe("https://example.test/authorize");

    const pending = (await (
      await call(gateway, `/llm/auth/login/${started.loginId}`)
    ).json()) as { needsCode: boolean };
    expect(pending.needsCode).toBe(true);

    await call(gateway, `/llm/auth/login/${started.loginId}/code`, {
      code: "token-123",
    });
    let status = "pending";
    for (let attempt = 0; attempt < 50 && status === "pending"; attempt += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: polling the login.
      const view = (await (
        await call(gateway, `/llm/auth/login/${started.loginId}`)
      ).json()) as { status: string };
      ({ status } = view);
      await sleep(5);
    }
    expect(status).toBe("done");
    const after = (await (await call(gateway, "/llm/auth/status")).json()) as {
      providers: { id: string; kind: string | null; signedIn: boolean }[];
    };
    expect(after.providers.find((p) => p.id === "fake-sub")).toMatchObject({
      signedIn: true,
      kind: "oauth",
    });
  });
});

describe("one sign-in per AI account", () => {
  const FAKE = [{ id: "fake-sub", label: "Fake", defaultModel: "none" }];
  const fakeRow = async (gateway: ReturnType<typeof createLlmGateway>) =>
    (
      (await (await call(gateway, "/llm/auth/status")).json()) as {
        providers: { expired?: boolean; id: string; signedIn: boolean }[];
      }
    ).providers.find((p) => p.id === "fake-sub");

  test("a CLI login is carried over once, into the one store", async () => {
    let asked = 0;
    const importLogins = () => {
      asked += 1;
      return Promise.resolve({
        "fake-sub": {
          type: "oauth" as const,
          access: "from-cli",
          refresh: "",
          expires: Date.now() + OAUTH_TOKEN_EXPIRY_MS,
        },
      });
    };
    const open = () =>
      createLlmGateway({
        dataDir,
        serviceSecret: SECRET,
        models: buildModels,
        providers: FAKE,
        importLogins,
      });
    const gateway = open();
    expect(await fakeRow(gateway)).toMatchObject({ signedIn: true });
    const file = JSON.parse(
      await readFile(join(dataDir, "llm", "auth.json"), "utf8")
    );
    expect(file["fake-sub"]).toMatchObject({ access: "from-cli" });
    // Agents read the same credential.
    expect(await gateway.signedIn("fake-sub")).toMatchObject({
      access: "from-cli",
    });
    // Signed out in Handoff: the CLI is never read again.
    await call(gateway, "/llm/auth/logout", { provider: "fake-sub" });
    const again = open();
    expect(await fakeRow(again)).toMatchObject({ signedIn: false });
    expect(asked).toBe(1);
  });

  test("an import pi-ai can't use is dropped", async () => {
    refreshFake = () => Promise.reject(new Error("refused"));
    const gateway = createLlmGateway({
      dataDir,
      serviceSecret: SECRET,
      models: buildModels,
      providers: FAKE,
      importLogins: () =>
        Promise.resolve({
          "fake-sub": {
            type: "oauth" as const,
            access: "",
            refresh: "gh-token",
            expires: 0,
          },
        }),
    });
    expect(await fakeRow(gateway)).toMatchObject({ signedIn: false });
    expect(await fakeRow(gateway)).not.toHaveProperty("expired");
    expect(await gateway.signInExpired("fake-sub")).toBe(false);
  });

  test("an expired sign-in that can't be renewed asks to sign in again", async () => {
    refreshFake = () => Promise.reject(new Error("invalid_grant"));
    const gateway = gatewayFor();
    await call(gateway, "/llm/auth/status");
    const { createFileCredentialStore } = await import(
      "../src/local/llm-credentials.ts"
    );
    await createFileCredentialStore(join(dataDir, "llm", "auth.json")).modify(
      "fake-sub",
      () =>
        Promise.resolve({
          type: "oauth",
          access: "old",
          refresh: "r",
          expires: Date.now() - 1000,
        })
    );
    expect(await fakeRow(gateway)).toMatchObject({
      signedIn: false,
      expired: true,
    });
    expect(await gateway.signedIn("fake-sub")).toBeUndefined();
    // Agents' connection status says the same (the Settings dot).
    expect(await gateway.signInExpired("fake-sub")).toBe(true);
  });

  test("a run gets a token renewed early when it would expire during it", async () => {
    refreshFake = (credential) =>
      Promise.resolve({
        ...credential,
        access: "renewed",
        expires: Date.now() + 10 * OAUTH_TOKEN_EXPIRY_MS,
      });
    const gateway = gatewayFor();
    const { createFileCredentialStore } = await import(
      "../src/local/llm-credentials.ts"
    );
    await createFileCredentialStore(join(dataDir, "llm", "auth.json")).modify(
      "fake-sub",
      () =>
        Promise.resolve({
          type: "oauth",
          access: "short",
          refresh: "r",
          expires: Date.now() + 20 * 60_000,
        })
    );
    expect(await gateway.signedIn("fake-sub")).toMatchObject({
      access: "short",
    });
    expect(
      await gateway.signedIn("fake-sub", OAUTH_TOKEN_EXPIRY_MS)
    ).toMatchObject({ access: "renewed" });
  });
});
