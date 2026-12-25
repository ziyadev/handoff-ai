import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuthContext, CredentialStore } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai";
import type { CliLoginView } from "../src/local/google-cli-login.ts";
import type {
  CliResult,
  GoogleCliId,
  GoogleCliRunner,
} from "../src/local/google-cli-provider.ts";
import {
  cliCommand,
  parseAntigravityReply,
  parseGeminiReply,
  parseReplyText,
  REPLY_SCHEMA,
} from "../src/local/google-cli-provider.ts";
import { createLlmGateway } from "../src/local/llm-gateway.ts";

const SECRET = "test-secret";
const NO_ENV: AuthContext = {
  env: () => Promise.resolve(undefined),
  fileExists: () => Promise.resolve(false),
};

const line = (value: unknown): string => `${JSON.stringify(value)}\n`;

describe("google CLI replies", () => {
  test("JSON text, fenced JSON, or plain text", () => {
    expect(parseReplyText('{"text":"Hi","tool_calls":[]}')).toEqual({
      text: "Hi",
      toolCalls: [],
    });
    expect(
      parseReplyText(
        '```json\n{"text":"","tool_calls":[{"name":"delegate","arguments":{"role":"Coder"}}]}\n```'
      )
    ).toEqual({
      text: "",
      toolCalls: [{ name: "delegate", arguments: { role: "Coder" } }],
    });
    expect(parseReplyText("Just words.")).toEqual({
      text: "Just words.",
      toolCalls: [],
    });
  });

  test("antigravity: structured_output of the result event, with usage", () => {
    const stdout = [
      line({ event: "init", conversation_id: "c1", init: {} }),
      line({
        event: "result",
        result: {
          conversation_id: "c1",
          status: "SUCCESS",
          response: "",
          structured_output: {
            text: "Hi!",
            tool_calls: [{ name: "create_task", arguments: { title: "T" } }],
          },
          usage: { input_tokens: 120, output_tokens: 8 },
        },
      }),
    ].join("");
    expect(parseAntigravityReply(stdout)).toEqual({
      reply: {
        text: "Hi!",
        toolCalls: [{ name: "create_task", arguments: { title: "T" } }],
      },
      usage: { input: 120, output: 8 },
    });
    expect(
      parseAntigravityReply(
        line({
          event: "result",
          result: { status: "ERROR", error: "authentication required" },
        })
      ).error
    ).toBe("authentication required");
  });

  test("gemini: the json output's response and model token stats", () => {
    const stdout = JSON.stringify({
      session_id: "s1",
      response: '{"text":"Hello","tool_calls":[]}',
      stats: {
        models: {
          "gemini-3.1-pro-preview": { tokens: { prompt: 90, candidates: 6 } },
        },
      },
    });
    expect(parseGeminiReply(stdout)).toEqual({
      reply: { text: "Hello", toolCalls: [] },
      usage: { input: 90, output: 6 },
    });
    expect(
      parseGeminiReply(JSON.stringify({ error: { message: "Quota" } })).error
    ).toBe("Quota");
  });

  test("commands: agy gets the schema and a user event; gemini the prompt", () => {
    const agy = cliCommand("antigravity", "gemini-4-neon", "PROMPT");
    expect(agy.program).toBe("agy");
    expect(agy.args).toContain(JSON.stringify(REPLY_SCHEMA));
    expect(agy.args.slice(-2)).toEqual(["--model", "gemini-4-neon"]);
    expect(JSON.parse(agy.stdin)).toEqual({
      event: "user",
      message: { content: "PROMPT" },
    });
    const gemini = cliCommand("gemini-cli", "gemini-3.8-flash", "PROMPT");
    expect(gemini).toEqual({
      program: "gemini",
      args: ["--output-format", "json", "--model", "gemini-3.8-flash"],
      stdin: "PROMPT",
    });
  });
});

let dataDir = "";

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "google-cli-"));
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

const fakeRunner = (
  signedIn: GoogleCliId[],
  answer: (program: string, stdin: string) => CliResult
): GoogleCliRunner & { prompts: string[] } => {
  const prompts: string[] = [];
  return {
    prompts,
    signedIn: (cli) => Promise.resolve(signedIn.includes(cli)),
    run: (program, _args, { stdin }) => {
      prompts.push(stdin);
      return Promise.resolve(answer(program, stdin));
    },
  };
};

const gatewayWith = (runner: GoogleCliRunner) =>
  createLlmGateway({
    dataDir,
    serviceSecret: SECRET,
    models: (credentials: CredentialStore) =>
      createModels({ credentials, authContext: NO_ENV }),
    googleCli: runner,
  });

const post = async (
  gateway: ReturnType<typeof createLlmGateway>,
  path: string,
  body?: unknown
): Promise<Response> => {
  const response = await gateway.handle(
    new Request(`http://127.0.0.1:14337${path}`, {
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

describe("orchestrator on a Google CLI", () => {
  test("a chat completion with tools comes back as a tool call", async () => {
    const runner = fakeRunner(["gemini-cli"], () => ({
      code: 0,
      stderr: "",
      stdout: JSON.stringify({
        response: JSON.stringify({
          text: "",
          tool_calls: [{ name: "create_task", arguments: { title: "Docs" } }],
        }),
      }),
    }));
    const gateway = gatewayWith(runner);
    const response = await post(gateway, "/llm/v1/chat/completions", {
      model: "google-gemini-cli/gemini-3.1-pro-preview",
      messages: [
        { role: "system", content: "You are Handoff." },
        { role: "user", content: "Write the docs" },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "create_task",
            description: "Start a task",
            parameters: {
              type: "object",
              properties: { title: { type: "string" } },
            },
          },
        },
      ],
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-handoff-model")).toBe(
      "google-gemini-cli/gemini-3.1-pro-preview"
    );
    const body = (await response.json()) as {
      choices: {
        finish_reason: string;
        message: {
          tool_calls: { function: { arguments: string; name: string } }[];
        };
      }[];
    };
    const [choice] = body.choices;
    expect(choice?.finish_reason).toBe("tool_calls");
    expect(choice?.message.tool_calls[0]?.function.name).toBe("create_task");
    expect(
      JSON.parse(choice?.message.tool_calls[0]?.function.arguments ?? "{}")
    ).toEqual({ title: "Docs" });
    const [prompt] = runner.prompts;
    expect(prompt).toContain("You are Handoff.");
    expect(prompt).toContain("Write the docs");
    expect(prompt).toContain('"name":"create_task"');
  });

  test("streams a text reply; lists only signed-in CLIs' models", async () => {
    const runner = fakeRunner(["antigravity"], () => ({
      code: 0,
      stderr: "",
      stdout: line({
        event: "result",
        result: {
          status: "SUCCESS",
          structured_output: { text: "Hi from Neon", tool_calls: [] },
        },
      }),
    }));
    const gateway = gatewayWith(runner);
    const response = await post(gateway, "/llm/v1/chat/completions", {
      model: "google-antigravity/gemini-4-neon",
      stream: true,
      messages: [{ role: "user", content: "hi" }],
    });
    const text = await response.text();
    expect(text).toContain('"content":"Hi from Neon"');
    expect(text).toContain("data: [DONE]");
    const list = (await (await post(gateway, "/llm/v1/models")).json()) as {
      data: { id: string }[];
    };
    const ids = list.data.map((model) => model.id);
    expect(ids).toContain("google-antigravity/gemini-4-neon");
    expect(ids.some((id) => id.startsWith("google-gemini-cli/"))).toBe(false);
  });

  test("a CLI failure is a model error with its message", async () => {
    const runner = fakeRunner(["gemini-cli"], () => ({
      code: 41,
      stderr: "Please set an Auth method",
      stdout: "",
    }));
    const response = await post(
      gatewayWith(runner),
      "/llm/v1/chat/completions",
      {
        model: "google-gemini-cli/gemini-3.8-flash",
        messages: [{ role: "user", content: "hi" }],
      }
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await response.text()).toContain("Please set an Auth method");
  });
});

interface Row {
  cli?: unknown;
  id: string;
  signedIn: boolean;
}

describe("signing a Google CLI in from Settings", () => {
  test("status, sign-in through the CLI, then sign-out", async () => {
    const signedIn = new Set<GoogleCliId>();
    let view: CliLoginView = { status: "pending", needsCode: false };
    const codes: string[] = [];
    const loggedOut: GoogleCliId[] = [];
    const runner: GoogleCliRunner = {
      ...fakeRunner([], () => ({ code: 0, stderr: "", stdout: "" })),
      signedIn: (cli) => Promise.resolve(signedIn.has(cli)),
      state: (cli) =>
        Promise.resolve({
          installed: cli === "antigravity",
          signedIn: signedIn.has(cli),
          ...(cli === "antigravity" ? { appInstalled: true } : {}),
        }),
      login: () => {
        view = {
          status: "pending",
          needsCode: false,
          url: "https://accounts.google.com/o/oauth2/auth?x=1",
        };
        return {
          view: () => view,
          finished: Promise.resolve(),
          submitCode: (code) => {
            codes.push(code);
          },
          cancel: () => undefined,
        };
      },
      logout: (cli) => {
        loggedOut.push(cli);
        signedIn.delete(cli);
        return Promise.resolve();
      },
    };
    const gateway = gatewayWith(runner);
    const rows = async () =>
      (
        (await (await post(gateway, "/llm/auth/status")).json()) as {
          providers: Row[];
        }
      ).providers;
    expect(
      (await rows()).find((row) => row.id === "google-antigravity")
    ).toMatchObject({
      signedIn: false,
      supportsOAuth: true,
      cli: { installed: true, appInstalled: true },
    });
    expect(
      (await rows()).find((row) => row.id === "google-gemini-cli")
    ).toMatchObject({ cli: { installed: false } });

    const started = (await (
      await post(gateway, "/llm/auth/login", { provider: "google-antigravity" })
    ).json()) as { loginId: string; status: string; url: string };
    expect(started).toMatchObject({
      status: "pending",
      url: "https://accounts.google.com/o/oauth2/auth?x=1",
      needsCode: false,
    });
    expect(
      (await rows()).find((row) => row.id === "google-antigravity")
    ).toMatchObject({ loginPending: true });

    await post(gateway, `/llm/auth/login/${started.loginId}/code`, {
      code: "4/0Ab",
    });
    expect(codes).toEqual(["4/0Ab"]);

    signedIn.add("antigravity");
    view = { status: "done", needsCode: false, message: "Signed in" };
    expect(
      await (await post(gateway, `/llm/auth/login/${started.loginId}`)).json()
    ).toMatchObject({ status: "done" });
    expect(
      (await rows()).find((row) => row.id === "google-antigravity")
    ).toMatchObject({ signedIn: true, kind: "oauth", loginPending: false });

    await post(gateway, "/llm/auth/logout", { provider: "google-antigravity" });
    expect(loggedOut).toEqual(["antigravity"]);
    expect(
      (await rows()).find((row) => row.id === "google-antigravity")
    ).toMatchObject({ signedIn: false });
  });

  test("Install runs the CLI's installer; its progress, then done", async () => {
    let installed = false;
    let view: CliLoginView = {
      status: "pending",
      needsCode: false,
      progress: "Downloading agy 1.6.4…",
    };
    const asked: GoogleCliId[] = [];
    const runner: GoogleCliRunner = {
      ...fakeRunner([], () => ({ code: 0, stderr: "", stdout: "" })),
      state: () => Promise.resolve({ installed, signedIn: false }),
      install: (cli) => {
        asked.push(cli);
        return {
          view: () => view,
          finished: Promise.resolve(),
          submitCode: () => undefined,
          cancel: () => undefined,
        };
      },
    };
    const gateway = gatewayWith(runner);
    const status = (await (await post(gateway, "/llm/auth/status")).json()) as {
      providers: Row[];
    };
    expect(
      status.providers.find((row) => row.id === "google-antigravity")
    ).toMatchObject({ cli: { installed: false, canInstall: true } });
    expect(
      status.providers.find((row) => row.id === "google-gemini-cli")
    ).toMatchObject({ supportsApiKey: true, cli: { canInstall: false } });

    const started = (await (
      await post(gateway, "/llm/auth/login", {
        provider: "google-antigravity",
        install: true,
      })
    ).json()) as { loginId: string };
    expect(asked).toEqual(["antigravity"]);
    expect(started).toMatchObject({
      task: "install",
      status: "pending",
      progress: "Downloading agy 1.6.4…",
    });
    installed = true;
    view = { status: "done", needsCode: false, message: "Installed" };
    expect(
      await (await post(gateway, `/llm/auth/login/${started.loginId}`)).json()
    ).toMatchObject({ task: "install", status: "done" });
  });

  test("Gemini CLI: an API key saved like the others; removing it signs out", async () => {
    const loggedOut: GoogleCliId[] = [];
    const runner: GoogleCliRunner = {
      ...fakeRunner([], () => ({ code: 0, stderr: "", stdout: "" })),
      logout: (cli) => {
        loggedOut.push(cli);
        return Promise.resolve();
      },
    };
    const gateway = gatewayWith(runner);
    expect(
      await (
        await post(gateway, "/llm/auth/login", {
          provider: "google-gemini-cli",
          apiKey: " AIza-saved-key ",
        })
      ).json()
    ).toMatchObject({ status: "done" });
    const file = join(dataDir, "llm", "auth.json");
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({
      "google-gemini-cli": { type: "api_key", key: "AIza-saved-key" },
    });
    await post(gateway, "/llm/auth/logout", { provider: "google-gemini-cli" });
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({});
    // No key left: sign-out is the CLI's Google sign-out.
    await post(gateway, "/llm/auth/logout", { provider: "google-gemini-cli" });
    expect(loggedOut).toEqual(["gemini-cli"]);
  });

  test("a CLI that can't start answers with why", async () => {
    const runner: GoogleCliRunner = {
      ...fakeRunner([], () => ({ code: 0, stderr: "", stdout: "" })),
      login: () => {
        throw new Error(
          "The Antigravity CLI isn't installed on this computer."
        );
      },
    };
    const body = await (
      await post(gatewayWith(runner), "/llm/auth/login", {
        provider: "google-antigravity",
      })
    ).json();
    expect(body).toMatchObject({
      status: "error",
      message: "The Antigravity CLI isn't installed on this computer.",
    });
  });
});
