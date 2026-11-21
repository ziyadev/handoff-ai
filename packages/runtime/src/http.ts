import type { ErrorCode, HarnessId, Owner, Result } from "./types.ts";
import { HARNESS_IDS } from "./types.ts";

const BEARER_PREFIX = "Bearer ";
const encoder = new TextEncoder();

/** Timing-safe bearer check against `SERVICE_SECRET`. */
export const isAuthorized = (request: Request, secret: string): boolean => {
  const header = request.headers.get("authorization") ?? "";
  if (!(secret && header.startsWith(BEARER_PREFIX))) {
    return false;
  }
  const given = encoder.encode(header.slice(BEARER_PREFIX.length));
  const expected = encoder.encode(secret);
  if (given.byteLength !== expected.byteLength) {
    return false;
  }
  return crypto.subtle.timingSafeEqual(given, expected);
};

export const errorResponse = (
  status: number,
  code: ErrorCode,
  message: string
): Response => Response.json({ error: { code, message } }, { status });

export const badRequest = (message: string): Response =>
  errorResponse(400, "bad_request", message);

export const respond = <T>(result: Result<T>): Response =>
  result.ok
    ? Response.json(result.value)
    : Response.json({ error: result.error }, { status: result.status });

export interface Body {
  attemptId: string;
  code: string;
  harnessId: HarnessId;
  owner: Owner;
  /** `/connection/token` only. Never logged or echoed. */
  token: string;
}

type Field = "attemptId" | "code" | "harnessId" | "token";

type BodyResult<F extends Field> =
  | { ok: true; value: Pick<Body, F | "owner"> }
  | { ok: false; message: string };

const isHarnessId = (value: string): value is HarnessId =>
  (HARNESS_IDS as readonly string[]).includes(value);

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

/** Parses `{ userId, organizationId, ...fields }`; all must be strings. */
export const readBody = async <F extends Field>(
  request: Request,
  fields: F[]
): Promise<BodyResult<F>> => {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return { ok: false, message: "Body must be JSON." };
  }
  if (typeof json !== "object" || json === null) {
    return { ok: false, message: "Body must be a JSON object." };
  }
  const body = json as Record<string, unknown>;
  const required = ["userId", "organizationId", ...fields];
  const missing = required.filter((field) => !nonEmpty(body[field]));
  if (missing.length > 0) {
    return { ok: false, message: `Missing ${missing.join(", ")}.` };
  }
  if ("harnessId" in body && !isHarnessId(String(body.harnessId))) {
    return { ok: false, message: "Unknown harnessId." };
  }
  const value = {
    ...body,
    owner: {
      organizationId: String(body.organizationId),
      userId: String(body.userId),
    },
  } as Pick<Body, F | "owner">;
  return { ok: true, value };
};
