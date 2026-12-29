import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { env } from "./_generated/server";
import {
  isAuthorizedBearer,
  MAX_CALLBACK_BYTES,
  parseCallbackBody,
} from "./harnessProtocol";
import { isRepoPrepCallback, parseRepoPrepEvent } from "./repoPrepProtocol";
import {
  isRunCallback,
  isRunTodosCallback,
  MAX_RUN_CALLBACK_BYTES,
  parseRunEvent,
  parseRunTodos,
} from "./runProtocol";

// POST /harness/callback: the runtime Worker reports every login status change
// here with `Authorization: Bearer <SERVICE_SECRET>` and the body
// `{ userId, organizationId, ...Attempt }` (docs/harness-auth-plan.md, "Interfaces").
// Repository sandbox prep progress arrives on the same route with
// `kind: "repo-prep"` (repoPrepProtocol.ts), harness session runs with
// `kind: "run"` (runProtocol.ts, up to 64KB; everything else stays at 16KB),
// and a run's to-do list sent ahead of its callback with `kind: "run-todos"`.
//
// Imported by http.ts for every HTTP request: keep this module's imports
// small (no auth, no thread model), it is on the path of every agent's
// live progress.

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status });

const handleRun = async (
  ctx: Pick<ActionCtx, "runMutation">,
  json: unknown
) => {
  const event = parseRunEvent(json);
  if (!event) {
    return errorResponse(400, "invalid_body", "Invalid run payload.");
  }
  const { todos, ...rest } = event;
  let result: "ignored" | "not_found" | "ok";
  try {
    // The to-do list first, in its own small transaction (sessionTodoWrites.ts):
    // it shows even while the thread is too busy for the rest, and a retry
    // of this callback (same seq) doesn't write it twice.
    if (todos) {
      await ctx.runMutation(internal.sessionTodoWrites.apply, {
        organizationId: event.organizationId,
        sessionId: event.sessionId,
        seq: event.seq,
        turn: event.turn,
        todos,
      });
    }
    result = await ctx.runMutation(internal.sessions.applyRunEvent, rest);
  } catch (error) {
    // A 500 makes the runtime keep the event and retry it.
    console.error(
      `run callback for ${event.sessionId} (${event.event}) failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return errorResponse(500, "apply_failed", "The run event wasn't applied.");
  }
  if (result === "not_found") {
    return errorResponse(404, "not_found", "Unknown session.");
  }
  return Response.json({ ok: true, result });
};

/** A to-do list ahead of its run callback: only the list, never the event. */
const handleRunTodos = async (
  ctx: Pick<ActionCtx, "runMutation">,
  json: unknown
) => {
  const event = parseRunTodos(json);
  if (!event) {
    return errorResponse(400, "invalid_body", "Invalid run-todos payload.");
  }
  const result = await ctx.runMutation(internal.sessionTodoWrites.apply, event);
  if (result === "not_found") {
    return errorResponse(404, "not_found", "Unknown session.");
  }
  return Response.json({ ok: true, result });
};

const handleRepoPrep = async (
  ctx: Pick<ActionCtx, "runMutation">,
  json: unknown
) => {
  const event = parseRepoPrepEvent(json);
  if (!event) {
    return errorResponse(400, "invalid_body", "Invalid repo-prep payload.");
  }
  const result = await ctx.runMutation(internal.repoPrep.applyEvent, event);
  if (result === "not_found") {
    return errorResponse(404, "not_found", "Unknown prep.");
  }
  return Response.json({ ok: true });
};

export const handleHarnessCallback = async (
  ctx: Pick<ActionCtx, "runMutation">,
  request: Request
): Promise<Response> => {
  const secret = env.SERVICE_SECRET;
  if (!secret) {
    return errorResponse(
      503,
      "not_configured",
      "SERVICE_SECRET is not set on this deployment."
    );
  }
  if (
    !(await isAuthorizedBearer(request.headers.get("Authorization"), secret))
  ) {
    return errorResponse(401, "unauthorized", "Invalid bearer token.");
  }
  const declaredLength = Number(request.headers.get("Content-Length") ?? 0);
  if (declaredLength > MAX_RUN_CALLBACK_BYTES) {
    return errorResponse(413, "too_large", "Body too large.");
  }
  const text = await request.text();
  if (text.length > MAX_RUN_CALLBACK_BYTES) {
    return errorResponse(413, "too_large", "Body too large.");
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return errorResponse(400, "invalid_body", "Body must be JSON.");
  }
  if (isRunCallback(json)) {
    return await handleRun(ctx, json);
  }
  if (isRunTodosCallback(json)) {
    return await handleRunTodos(ctx, json);
  }
  if (text.length > MAX_CALLBACK_BYTES) {
    return errorResponse(413, "too_large", "Body too large.");
  }
  if (isRepoPrepCallback(json)) {
    return await handleRepoPrep(ctx, json);
  }
  const body = parseCallbackBody(json);
  if (!body) {
    return errorResponse(400, "invalid_body", "Invalid attempt payload.");
  }
  const { attemptId, ...attempt } = body.attempt;
  const result = await ctx.runMutation(internal.harnesses.applyAttempt, {
    attemptId,
    userId: body.userId,
    organizationId: body.organizationId,
    ...attempt,
  });
  if (result === "not_found") {
    return errorResponse(404, "not_found", "Unknown attempt.");
  }
  return Response.json({ ok: true });
};
