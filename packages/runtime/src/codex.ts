/**
 * Codex ChatGPT device-code login, driven through `codex app-server`
 * (JSON-RPC over stdio, one JSON object per line, no PTY). Method and field
 * names are checked against `codex app-server generate-ts` for CLI 0.171.0.
 */
import { runCommand } from "./container.ts";
import { logWarning } from "./redact.ts";
import type { Account, ApiError } from "./types.ts";

export const CODEX_HOME = "/home/codex";
export const AUTH_FILE = `${CODEX_HOME}/auth.json`;
const REQUEST_TIMEOUT_MS = 30_000;
const CLIENT_INFO = { name: "handoff", title: "Handoff", version: "0.1.0" };
const DEVICE_CODE_DISABLED = /device code (?:login|auth)[^.]*not enabled/iu;
const PROFILE_CLAIM = "https://api.openai.com/profile";
const AUTH_CLAIM = "https://api.openai.com/auth";

export const CODEX_ENV = { CODEX_HOME, DISABLE_AUTOUPDATER: "1" };

export interface DeviceCode {
  loginId: string;
  userCode: string;
  verificationUrl: string;
}

export type LoginOutcome =
  | { success: true }
  | { success: false; error: string };

interface RpcMessage {
  error?: { code: number; message: string };
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
}

interface Pending {
  reject: (error: Error) => void;
  resolve: (value: unknown) => void;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

/** Maps a login/start or login/completed failure to a contract error. */
export const codexError = (message: string): ApiError =>
  DEVICE_CODE_DISABLED.test(message)
    ? {
        code: "device_code_disabled",
        message:
          "Enable device code login in your ChatGPT security settings (or ask a workspace admin), then try again.",
      }
    : { code: "internal", message: `Codex login failed: ${message}` };

const decodeBase64Url = (part: string): string => {
  const base64 = part.replace(/-/gu, "+").replace(/_/gu, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return new TextDecoder().decode(
    Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
  );
};

/** Decodes a JWT payload without verifying it (it came from the CLI). */
export const decodeJwtPayload = (
  jwt: string
): Record<string, unknown> | undefined => {
  const [, payload] = jwt.split(".");
  if (!payload) {
    return;
  }
  try {
    const parsed: unknown = JSON.parse(decodeBase64Url(payload));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    // Not a JWT payload.
    return undefined;
  }
};

export interface CodexIdentity {
  accountId?: string;
  email?: string;
  plan?: string;
}

/** Email/plan/account id from the `id_token` inside Codex `auth.json`. */
export const parseCodexAuth = (authJson: string): CodexIdentity => {
  const auth: unknown = JSON.parse(authJson);
  const tokens = isRecord(auth) ? auth.tokens : undefined;
  const idToken = isRecord(tokens) ? asString(tokens.id_token) : undefined;
  const claims = idToken ? decodeJwtPayload(idToken) : undefined;
  if (!claims) {
    return {};
  }
  const profile = isRecord(claims[PROFILE_CLAIM]) ? claims[PROFILE_CLAIM] : {};
  const openai = isRecord(claims[AUTH_CLAIM]) ? claims[AUTH_CLAIM] : {};
  return {
    email: asString(claims.email) ?? asString(profile.email),
    plan: asString(openai.chatgpt_plan_type),
    accountId:
      asString(openai.chatgpt_account_id) ??
      (isRecord(tokens) ? asString(tokens.account_id) : undefined),
  };
};

/** The raw `auth.json` in `CODEX_HOME`. Secret: never log it. */
export const readAuthJson = async (container: Container): Promise<string> => {
  const { exitCode, stdout } = await runCommand(
    container,
    ["cat", AUTH_FILE],
    CODEX_ENV
  );
  if (exitCode !== 0 || !stdout.trim()) {
    throw new Error("Codex did not write auth.json.");
  }
  return stdout;
};

/** One `codex app-server` process inside a login container. */
export class CodexLogin {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;
  private readonly encoder = new TextEncoder();
  private completion?: (outcome: LoginOutcome) => void;
  private loginId?: string;

  private readonly container: Container;
  private readonly process: ExecProcess;

  private constructor(container: Container, process: ExecProcess) {
    this.container = container;
    this.process = process;
    if (!(process.stdin && process.stdout)) {
      throw new Error("codex app-server has no stdio pipes.");
    }
    this.writer = process.stdin.getWriter();
    this.readLines(process.stdout).catch(() => undefined);
  }

  static async spawn(container: Container): Promise<CodexLogin> {
    await runCommand(container, ["mkdir", "-p", CODEX_HOME]);
    const process = await container.exec(
      ["codex", "-c", 'cli_auth_credentials_store="file"', "app-server"],
      { env: CODEX_ENV, stdin: "pipe", stderr: "ignore" }
    );
    const login = new CodexLogin(container, process);
    await login.request("initialize", {
      clientInfo: CLIENT_INFO,
      capabilities: null,
    });
    await login.send({ method: "initialized" });
    return login;
  }

  /** `account/login/start` with `chatgptDeviceCode`. */
  async startDeviceCode(
    onComplete: (outcome: LoginOutcome) => void
  ): Promise<DeviceCode> {
    this.completion = onComplete;
    const result = await this.request("account/login/start", {
      type: "chatgptDeviceCode",
    });
    const loginId = isRecord(result) ? asString(result.loginId) : undefined;
    const verificationUrl = isRecord(result)
      ? asString(result.verificationUrl)
      : undefined;
    const userCode = isRecord(result) ? asString(result.userCode) : undefined;
    if (!(loginId && verificationUrl && userCode)) {
      throw new Error("account/login/start returned no device code.");
    }
    this.loginId = loginId;
    return { loginId, verificationUrl, userCode };
  }

  /** `account/read`: the CLI's own view of the signed-in account. */
  async readAccount(): Promise<Account | undefined> {
    const result = await this.request("account/read", {});
    const account = isRecord(result) ? result.account : undefined;
    if (!isRecord(account) || account.type !== "chatgpt") {
      return;
    }
    return { email: asString(account.email), plan: asString(account.planType) };
  }

  /** The raw `auth.json`. Secret: never log it. */
  readAuthFile(): Promise<string> {
    return readAuthJson(this.container);
  }

  close(): void {
    for (const { reject } of this.pending.values()) {
      reject(new Error("codex app-server closed."));
    }
    this.pending.clear();
    this.completion = undefined;
    try {
      this.process.kill();
    } catch {
      // Already gone.
    }
  }

  private async send(message: RpcMessage): Promise<void> {
    await this.writer.write(
      this.encoder.encode(`${JSON.stringify(message)}\n`)
    );
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out.`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.send({ id, method, params } as RpcMessage).catch(reject);
    });
  }

  private async readLines(stdout: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let carry = "";
    for await (const chunk of stdout) {
      carry += decoder.decode(chunk, { stream: true });
      const lines = carry.split("\n");
      carry = lines.pop() ?? "";
      for (const line of lines) {
        this.handleLine(line);
      }
    }
    this.finish({ success: false, error: "codex app-server exited." });
  }

  private handleLine(line: string): void {
    let message: RpcMessage;
    try {
      message = JSON.parse(line) as RpcMessage;
    } catch {
      return;
    }
    if (message.id !== undefined && !message.method) {
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        pending?.reject(new Error(message.error.message));
      } else {
        pending?.resolve(message.result);
      }
      return;
    }
    if (message.method === "account/login/completed") {
      this.onLoginCompleted(message.params ?? {});
    }
  }

  private onLoginCompleted(params: Record<string, unknown>): void {
    const loginId = asString(params.loginId);
    if (loginId && this.loginId && loginId !== this.loginId) {
      return;
    }
    if (params.success === true) {
      this.finish({ success: true });
      return;
    }
    const error = asString(params.error) ?? "login failed";
    logWarning("codex login did not complete:", error);
    this.finish({ success: false, error });
  }

  private finish(outcome: LoginOutcome): void {
    const done = this.completion;
    this.completion = undefined;
    done?.(outcome);
  }
}
