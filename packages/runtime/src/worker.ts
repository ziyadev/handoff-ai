/**
 * HarnessLogin Worker: the HTTP API from `docs/harness-auth-plan.md`
 * ("Interfaces"), repository prep, and harness run sessions
 * (`docs/threads-runtime-design.md`). Only Convex calls it (bearer
 * `SERVICE_SECRET`).
 */
import type { AdoptVault } from "./adopt.ts";
import { adoptConnection, parseAdoptBody } from "./adopt.ts";
import { connectWithToken, testConnection } from "./connections.ts";
import type { Env } from "./env.ts";
import { hostLoginsOf } from "./env.ts";
import {
  badRequest,
  errorResponse,
  isAuthorized,
  readBody,
  readJson,
  respond,
} from "./http.ts";
import { deleteLegacyClaudeHome } from "./legacy-home.ts";
import { logWarning } from "./redact.ts";
import {
  parseRemoteControlStart,
  parseRemoteControlStop,
} from "./remote-control-spec.ts";
import {
  parseRepoRef,
  parseStartBody,
  repoPrepName,
} from "./repo-prep-spec.ts";
import {
  parseRunMessage,
  parseRunResume,
  parseRunStart,
  parseRunStatus,
  parseRunStop,
  parseRunSuspend,
  RUN_CAPABILITIES,
  sessionRunnerName,
} from "./run-spec.ts";
import type { HarnessId, HostLogins, LoginMode, Owner } from "./types.ts";
import {
  errorMessage,
  isHostOnlyHarnessId,
  isRunHarnessId,
  isTokenHarnessId,
  isWorkspaceOwner,
  ok,
  REMOTE_CONTROL_PROVIDER,
  userKey,
  WORKSPACE_USER_ID,
} from "./types.ts";

export { LoginSession } from "./login-session.ts";
export { RepoPrep } from "./repo-prep.ts";
export { TaskRunner } from "./runner.ts";
export { UserVault } from "./vault.ts";

const ATTEMPT_PATH = /^\/login\/(?<id>[^/]+)(?:\/(?<action>code|cancel))?$/u;

const notFound = (): Response =>
  errorResponse(404, "not_found", "No such route.");

const parked = (harnessId: HarnessId): Response =>
  errorResponse(
    400,
    "parked",
    `${harnessId} can't be connected right now (coming soon).`
  );

/** What the desktop app says when asked to connect a harness itself. */
const HOST_LOGIN_ONLY =
  "Handoff uses the logins on this computer. Sign in once in a terminal (`claude`, `codex login`, `gh auth login` or `agy login`), then refresh.";

const hostLoginOnly = (): Response =>
  errorResponse(400, "bad_request", HOST_LOGIN_ONLY);

/**
 * `HOST_LOGINS`: `/connection/status | test | disconnect` for the
 * workspace answer from the logins on this computer (no vault, no prompt).
 */
const hostConnection = async (
  hostLogins: HostLogins,
  harnessId: HarnessId,
  action: string
): Promise<Response> => {
  if (action === "status") {
    const status = await hostLogins.status(harnessId);
    return respond(
      ok({
        ...status,
        source: "host",
        ...(harnessId === "claude-code" && status.connected
          ? { kind: "full", needsReconnect: false }
          : {}),
      })
    );
  }
  if (action === "test") {
    const started = Date.now();
    const status = await hostLogins.status(harnessId);
    return respond(
      ok({
        ok: status.connected,
        durationMs: Date.now() - started,
        ...(status.account ? { account: status.account } : {}),
        ...(status.connected
          ? {}
          : {
              error: {
                code: "not_logged_in",
                message: isRunHarnessId(harnessId)
                  ? `${harnessId} isn't signed in on this computer.`
                  : HOST_LOGIN_ONLY,
              },
            }),
      })
    );
  }
  if (action === "disconnect") {
    // The login belongs to the user's own CLI: nothing of ours to delete.
    return respond(ok({ ok: true }));
  }
  return notFound();
};

/** `mode` of a login start: absent = setup-token; anything else is refused. */
const loginModeOf = (value: unknown): LoginMode | undefined => {
  if (value === undefined || value === null || value === "setup-token") {
    return "setup-token";
  }
  return value === "remote-control" ? value : undefined;
};

/**
 * POST /login/start (Claude only): `claude setup-token`, or with
 * `mode: "remote-control"` the full claude.ai login Remote Control needs.
 */
const startLogin = async (request: Request, env: Env): Promise<Response> => {
  const body = await readBody(request, ["harnessId", "attemptId"]);
  if (!body.ok) {
    return badRequest(body.message);
  }
  const { owner, harnessId, attemptId } = body.value;
  if (hostLoginsOf(env)) {
    return hostLoginOnly();
  }
  if (harnessId !== "claude-code") {
    return isHostOnlyHarnessId(harnessId)
      ? parked(harnessId)
      : badRequest(`${harnessId} connects with a token, not a login.`);
  }
  const mode = loginModeOf((body.value as { mode?: unknown }).mode);
  if (!mode) {
    return badRequest("Unknown login mode.");
  }
  const session = env.LOGIN.getByName(attemptId);
  return respond(await session.start(owner, harnessId, attemptId, mode));
};

/**
 * POST /connection/remote-control/status | /disconnect: the full claude.ai
 * login Remote Control uses (metadata only; never the tokens).
 */
const remoteControlLogin = async (
  request: Request,
  env: Env,
  action: string
): Promise<Response> => {
  if (hostLoginsOf(env)) {
    // Continue in Claude needs a login of ours; host logins aren't one.
    return respond(
      ok(action === "status" ? { connected: false } : { ok: true })
    );
  }
  const body = await readBody(request, []);
  if (!body.ok) {
    return badRequest(body.message);
  }
  const vault = env.VAULT.getByName(userKey(body.value.owner));
  if (action === "status") {
    const main = await vault.connection("claude-code");
    const { account } =
      main.account?.credentialKind === "full"
        ? main
        : await vault.connection(REMOTE_CONTROL_PROVIDER);
    return respond(
      ok({
        connected: await vault.hasRemoteControlLogin(),
        ...(account?.plan ? { subscriptionType: account.plan } : {}),
        ...(account?.expiresAt === undefined
          ? {}
          : { expiresAt: account.expiresAt }),
      })
    );
  }
  if (action === "disconnect") {
    await vault.deleteCredential(REMOTE_CONTROL_PROVIDER);
    return respond(ok({ ok: true }));
  }
  return notFound();
};

/** POST /connection/token: validate a pasted token with a real prompt, store it. */
const tokenRoute = async (request: Request, env: Env): Promise<Response> => {
  const body = await readBody(request, ["harnessId", "token"]);
  if (!body.ok) {
    return badRequest(body.message);
  }
  const { owner, harnessId, token } = body.value;
  if (hostLoginsOf(env)) {
    return hostLoginOnly();
  }
  if (!isTokenHarnessId(harnessId)) {
    return parked(harnessId);
  }
  return respond(await connectWithToken(env, owner, harnessId, token));
};

/** A `UserVault` stub as the vault `adopt.ts` works with. */
const adoptVault = (env: Env, owner: Owner): AdoptVault => {
  const vault = env.VAULT.getByName(userKey(owner));
  return {
    claudeLoginBusy: () => vault.claudeLoginBusy(),
    connection: (provider) => vault.connection(provider),
    deleteCredential: (provider) => vault.deleteCredential(provider),
    deleteCredentialIf: (provider, credId) =>
      vault.deleteCredentialIf(provider, credId),
    readCredential: (from, provider) => vault.readCredential(from, provider),
    storeCredential: (to, provider, plaintext, identity) =>
      vault.storeCredential(to, provider, plaintext, identity),
  };
};

/**
 * POST /connection/adopt: `{ organizationId, userId: "workspace",
 * fromUserId, harnessId }` moves the member's credential to the workspace
 * identity (adopt.ts). 200 `{ adopted, account?, kind? }`.
 */
const adoptRoute = async (request: Request, env: Env): Promise<Response> => {
  const body = parseAdoptBody(await readJson(request));
  if (!body.ok) {
    return badRequest(body.message);
  }
  const { organizationId, fromUserId } = body.value;
  const source = adoptVault(env, { organizationId, userId: fromUserId });
  const target = adoptVault(env, {
    organizationId,
    userId: WORKSPACE_USER_ID,
  });
  return respond(await adoptConnection(source, target, body.value));
};

/** POST /connection/status | /test | /disconnect */
const connection = async (
  request: Request,
  env: Env,
  action: string
): Promise<Response> => {
  if (action === "token") {
    return tokenRoute(request, env);
  }
  if (action === "adopt") {
    return adoptRoute(request, env);
  }
  if (action.startsWith("remote-control/")) {
    return remoteControlLogin(
      request,
      env,
      action.slice("remote-control/".length)
    );
  }
  const body = await readBody(request, ["harnessId"]);
  if (!body.ok) {
    return badRequest(body.message);
  }
  const { owner, harnessId } = body.value;
  const hostLogins = hostLoginsOf(env);
  if (hostLogins && isWorkspaceOwner(owner)) {
    return hostConnection(hostLogins, harnessId, action);
  }
  return vaultConnection(env, owner, harnessId, action);
};

/** `/connection/status | test | disconnect` on the credential in the vault. */
const vaultConnection = async (
  env: Env,
  owner: Owner,
  harnessId: HarnessId,
  action: string
): Promise<Response> => {
  const vault = env.VAULT.getByName(userKey(owner));
  if (action === "status") {
    // Metadata only (no container): a stored token = connected. Claude
    // also says which kind of login it is (claude-credential.ts).
    const status = await vault.connection(harnessId);
    if (harnessId !== "claude-code") {
      return respond(ok(status));
    }
    return respond(
      ok({
        ...status,
        kind: status.account?.credentialKind === "full" ? "full" : "legacy",
        needsReconnect: status.account?.needsReconnect === true,
      })
    );
  }
  if (action === "disconnect") {
    // Codex stays here so its parked auth.json can still be deleted.
    await vault.deleteCredential(harnessId);
    if (harnessId === "claude-code") {
      // One Claude login: the earlier separate Remote Control entry too.
      await vault.deleteCredential(REMOTE_CONTROL_PROVIDER);
    }
    if (harnessId === "claude-code") {
      await deleteLegacyClaudeHome(env, owner);
    }
    return respond(ok({ ok: true }));
  }
  if (action === "test") {
    return isTokenHarnessId(harnessId)
      ? respond(ok(await testConnection(env, owner, harnessId)))
      : parked(harnessId);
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

/** POST /repo-prep/start | /cancel | /delete | /status */
const repoPrep = async (
  request: Request,
  env: Env,
  action: string
): Promise<Response> => {
  const json = await readJson(request);
  if (action === "start") {
    const body = parseStartBody(json);
    if (!body.ok) {
      return badRequest(body.message);
    }
    const prep = env.REPO_PREP.getByName(repoPrepName(body.value));
    return respond(await prep.start(body.value), 202);
  }
  const ref = parseRepoRef(json);
  if (!ref.ok) {
    return badRequest(ref.message);
  }
  const prep = env.REPO_PREP.getByName(repoPrepName(ref.value));
  if (action === "cancel") {
    return respond(ok(await prep.cancel()));
  }
  if (action === "delete") {
    return respond(ok(await prep.deleteFor(ref.value)));
  }
  if (action === "status") {
    return respond(ok(await prep.status()));
  }
  return notFound();
};

/**
 * POST /run/remote-control/start | /stop: "Continue in Claude" for a
 * session (Claude Code Remote Control in the session's container). Start
 * answers at once (202); the URL arrives as a `remote-control-started`
 * run callback.
 */
const remoteControlRun = async (
  json: unknown,
  env: Env,
  action: string
): Promise<Response> => {
  if (action === "start") {
    const body = parseRemoteControlStart(json);
    if (!body.ok) {
      return badRequest(body.message);
    }
    const runner = env.RUNNER.getByName(body.value.runnerName);
    return respond(await runner.runRemoteControlStart(body.value), 202);
  }
  if (action === "stop") {
    const body = parseRemoteControlStop(json);
    if (!body.ok) {
      return badRequest(body.message);
    }
    const runner = env.RUNNER.getByName(body.value.runnerName);
    return respond(await runner.runRemoteControlStop(body.value), 202);
  }
  return notFound();
};

/** Codex and the Google CLIs run only on the computer's own logins (`HOST_LOGINS`). */
const canRun = (env: Env, harnessId: string): boolean =>
  !isHostOnlyHarnessId(harnessId) || hostLoginsOf(env) !== undefined;

/** POST /run/start: a new session's first turn (202). */
const runStartRoute = async (json: unknown, env: Env): Promise<Response> => {
  const body = parseRunStart(json);
  if (!body.ok) {
    return badRequest(body.message);
  }
  if (!canRun(env, body.value.harnessId)) {
    return badRequest(
      `${body.value.harnessId} runs only on the desktop app for now.`
    );
  }
  const runner = env.RUNNER.getByName(sessionRunnerName(body.value.sessionId));
  return respond(await runner.runStart(body.value), 202);
};

/** POST /run/start | /message | /stop | /status | /suspend | /resume (docs/threads-runtime-design.md). */
const run = async (
  request: Request,
  env: Env,
  action: string
): Promise<Response> => {
  const json = await readJson(request);
  if (action.startsWith("remote-control/")) {
    return remoteControlRun(json, env, action.slice("remote-control/".length));
  }
  if (action === "capabilities") {
    return respond(ok(RUN_CAPABILITIES));
  }
  if (action === "start") {
    return runStartRoute(json, env);
  }
  if (action === "message") {
    const body = parseRunMessage(json);
    if (!body.ok) {
      return badRequest(body.message);
    }
    const runner = env.RUNNER.getByName(body.value.runnerName);
    return respond(await runner.runMessage(body.value), 202);
  }
  if (action === "stop") {
    const body = parseRunStop(json);
    if (!body.ok) {
      return badRequest(body.message);
    }
    const runner = env.RUNNER.getByName(body.value.runnerName);
    return respond(await runner.runStop(body.value));
  }
  if (action === "status") {
    const body = parseRunStatus(json);
    if (!body.ok) {
      return badRequest(body.message);
    }
    const runner = env.RUNNER.getByName(body.value.runnerName);
    return respond(await runner.runStatus(body.value));
  }
  if (action === "suspend") {
    const body = parseRunSuspend(json);
    if (!body.ok) {
      return badRequest(body.message);
    }
    const runner = env.RUNNER.getByName(body.value.runnerName);
    return respond(await runner.runSuspend(body.value), 202);
  }
  if (action === "resume") {
    const body = parseRunResume(json);
    if (!body.ok) {
      return badRequest(body.message);
    }
    const runner = env.RUNNER.getByName(body.value.runnerName);
    return respond(await runner.runResume(body.value), 202);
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
  if (request.method === "POST" && pathname.startsWith("/repo-prep/")) {
    return repoPrep(request, env, pathname.slice("/repo-prep/".length));
  }
  if (request.method === "POST" && pathname.startsWith("/run/")) {
    return run(request, env, pathname.slice("/run/".length));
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
