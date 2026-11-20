/**
 * HarnessLogin Worker: the HTTP API from `docs/harness-auth-contract.md`.
 * Only Convex calls it (bearer `SERVICE_SECRET`).
 */
import { codexProbeName } from "./codex-probe.ts";
import type { Env } from "./env.ts";
import {
  badRequest,
  errorResponse,
  isAuthorized,
  readBody,
  respond,
} from "./http.ts";
import { logWarning } from "./redact.ts";
import { errorMessage, ok, userKey } from "./types.ts";

export { ClaudeHome } from "./claude-home.ts";
export { LoginSession } from "./login-session.ts";
export { UserVault } from "./vault.ts";

const ATTEMPT_PATH = /^\/login\/(?<id>[^/]+)(?:\/(?<action>code|cancel))?$/u;

const notFound = (): Response =>
  errorResponse(404, "not_found", "No such route.");

/** POST /login/start */
const startLogin = async (request: Request, env: Env): Promise<Response> => {
  const body = await readBody(request, ["harnessId", "attemptId"]);
  if (!body.ok) {
    return badRequest(body.message);
  }
  const { owner, harnessId, attemptId } = body.value;
  const session = env.LOGIN.getByName(attemptId);
  return respond(await session.start(owner, harnessId, attemptId));
};

/** POST /connection/status | /test | /restart | /disconnect */
const connection = async (
  request: Request,
  env: Env,
  action: string
): Promise<Response> => {
  const body = await readBody(request, ["harnessId"]);
  if (!body.ok) {
    return badRequest(body.message);
  }
  const { owner, harnessId } = body.value;
  const home = env.CLAUDE_HOME.getByName(userKey(owner));
  const vault = env.VAULT.getByName(userKey(owner));
  const isClaude = harnessId === "claude-code";
  if (action === "status") {
    const status = isClaude
      ? await home.status(owner)
      : await vault.connection("codex");
    return respond(ok(status));
  }
  if (action === "test") {
    const result = isClaude
      ? await home.test(owner)
      : await env.LOGIN.getByName(codexProbeName(owner)).testCodex(owner);
    return respond(ok(result));
  }
  if (action === "restart") {
    // Codex has no long-lived container: each run gets a fresh one.
    if (isClaude) {
      await home.restart();
    }
    return respond(ok({ ok: true }));
  }
  if (action === "disconnect") {
    await (isClaude ? home.disconnect(owner) : vault.deleteCredential("codex"));
    return respond(ok({ ok: true }));
  }
  return notFound();
};

/** GET /login/:id, POST /login/:id/code, POST /login/:id/cancel */
const attemptRoute = async (
  request: Request,
  env: Env,
  attemptId: string,
  action: string | undefined
): Promise<Response> => {
  const session = env.LOGIN.getByName(attemptId);
  if (request.method === "GET" && !action) {
    return respond(await session.get());
  }
  if (request.method !== "POST") {
    return notFound();
  }
  if (action === "cancel") {
    const body = await readBody(request, []);
    return body.ok
      ? respond(await session.cancel(body.value.owner))
      : badRequest(body.message);
  }
  if (action === "code") {
    const body = await readBody(request, ["code"]);
    return body.ok
      ? respond(await session.submitCode(body.value.owner, body.value.code))
      : badRequest(body.message);
  }
  return notFound();
};

const route = (request: Request, env: Env): Promise<Response> | Response => {
  const { pathname } = new URL(request.url);
  if (request.method === "POST" && pathname === "/login/start") {
    return startLogin(request, env);
  }
  if (request.method === "POST" && pathname.startsWith("/connection/")) {
    return connection(request, env, pathname.slice("/connection/".length));
  }
  const match = ATTEMPT_PATH.exec(pathname)?.groups;
  if (match?.id) {
    return attemptRoute(
      request,
      env,
      decodeURIComponent(match.id),
      match.action
    );
  }
  return notFound();
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!isAuthorized(request, env.SERVICE_SECRET)) {
      return errorResponse(401, "unauthorized", "Missing or invalid token.");
    }
    try {
      return await route(request, env);
    } catch (error) {
      logWarning("request failed:", errorMessage(error));
      return errorResponse(500, "internal", "Internal error.");
    }
  },
} satisfies ExportedHandler<Env>;
