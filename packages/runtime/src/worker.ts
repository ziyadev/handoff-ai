import { DurableObject } from "cloudflare:workers";
import type * as Cloudflare from "@alchemy.run/cloudflare";
import type { Worker } from "../alchemy.run.ts";

type Env = Cloudflare.InferEnv<typeof Worker>;

/** Key of the harness image in `ctx.container.images` (the Container's id). */
const HARNESS_IMAGE = "Harness";
const PTY_SIZE = { cols: 120, rows: 30 } as const;
const BEARER_PREFIX = "Bearer ";
const SMOKE_COMMANDS = [
  ["node", "--version"],
  ["claude", "--version"],
  ["codex", "--version"],
];

interface ExecResult {
  cmd: string[];
  exitCode: number;
  isPty: boolean;
  output: string;
}

interface SmokeResult {
  checks: ExecResult[];
  image: string;
}

const decoder = new TextDecoder();

/**
 * One login attempt (or one user + harness). Step 2 only proves the native
 * Durable Object container API works: start the harness image, exec in a PTY,
 * destroy.
 */
export class LoginSession extends DurableObject<Env> {
  private get container(): Container {
    const { container } = this.ctx;
    if (!container) {
      throw new Error("No container is attached to LoginSession.");
    }
    return container;
  }

  private ensureStarted(): string {
    const { container } = this;
    const image = container.images[HARNESS_IMAGE];
    if (!image) {
      throw new Error(`Image "${HARNESS_IMAGE}" is not bound to LoginSession.`);
    }
    if (!container.running) {
      // No `entrypoint` here: the image's ENTRYPOINT is `sleep infinity`.
      // Locally (workerd + Docker) `entrypoint` becomes the Docker CMD and is
      // appended to the image ENTRYPOINT, which breaks the container.
      container.start({
        image,
        enableInternet: true,
        instance: "lite",
      });
      // monitor() rejects when the instance exits; nothing to do here.
      container.monitor().catch(() => undefined);
    }
    return image;
  }

  private async run(cmd: string[]): Promise<ExecResult> {
    // exec does not inherit start() env; pass it on every call.
    const process = await this.container.exec(cmd, {
      pty: PTY_SIZE,
      env: { TERM: "xterm-256color", DISABLE_AUTOUPDATER: "1" },
    });
    const result = await process.output();
    return {
      cmd,
      exitCode: result.exitCode,
      isPty: process.isPty,
      output: decoder.decode(result.stdout),
    };
  }

  async smoke(): Promise<SmokeResult> {
    const image = this.ensureStarted();
    try {
      const checks = await Promise.all(
        SMOKE_COMMANDS.map((cmd) => this.run(cmd))
      );
      return { image, checks };
    } finally {
      await this.container.destroy();
    }
  }
}

const encoder = new TextEncoder();

const isAuthorized = (request: Request, secret: string): boolean => {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith(BEARER_PREFIX)) {
    return false;
  }
  const given = encoder.encode(header.slice(BEARER_PREFIX.length));
  const expected = encoder.encode(secret);
  if (given.byteLength !== expected.byteLength) {
    return false;
  }
  return crypto.subtle.timingSafeEqual(given, expected);
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/smoke") {
      return new Response("Not found", { status: 404 });
    }
    if (!isAuthorized(request, env.SERVICE_SECRET)) {
      return new Response("Unauthorized", { status: 401 });
    }
    const session = env.LOGIN.getByName(url.searchParams.get("id") ?? "smoke");
    try {
      return Response.json(await session.smoke());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return Response.json({ error: message }, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
