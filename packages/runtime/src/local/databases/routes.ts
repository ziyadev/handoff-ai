/**
 * `/databases/*` on the desktop runtime (service secret), for app database
 * sources (packages/backend databases.ts):
 * - `POST /databases/connect` `{ id, orgId, config }`: tries the details and
 *   keeps them on this computer, encrypted; answers the server version and
 *   whether the user could write (to suggest a read-only one);
 * - `POST /databases/forget` `{ id }`;
 * - `POST /databases/query` `{ id, orgId, sql, params, limit, timeoutMs,
 *   cacheSeconds }`: one guarded read;
 * - `POST /databases/schema` `{ id, orgId, tables?, samples? }`: tables,
 *   columns, row estimates and a few sample rows;
 * - `GET /databases/discover`: databases listening on this computer's usual
 *   ports (nothing is read from them).
 * A database problem is an answer `{ ok: false, code, message }` (HTTP
 * 200); a bad request is a 400.
 */
import { createConnection } from "node:net";
import { errorResponse, isAuthorized, readJson } from "../../http.ts";
import type { DatabaseConfig, DatabaseKind, ParamValue } from "./model.ts";
import { DatabaseError, isDatabaseKind } from "./model.ts";
import type { DatabaseService } from "./service.ts";

export const DATABASES_PREFIX = "/databases/";

const PROBE_TIMEOUT_MS = 400;
const TEXT_MAX = 500;

/** Where each kind usually listens on a computer. */
export const USUAL_PORTS: { kind: DatabaseKind; port: number }[] = [
  { kind: "postgres", port: 5432 },
  { kind: "postgres", port: 5433 },
  { kind: "mysql", port: 3306 },
  { kind: "mysql", port: 3307 },
  { kind: "sqlserver", port: 1433 },
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0
    ? value.slice(0, TEXT_MAX)
    : undefined;

/** The connection details in a request, or why they can't be used. */
export const configOf = (raw: unknown): DatabaseConfig | string => {
  if (!(isRecord(raw) && isDatabaseKind(raw.kind))) {
    return "config.kind must be postgres, mysql, sqlite or sqlserver.";
  }
  const port =
    typeof raw.port === "number" && Number.isInteger(raw.port)
      ? raw.port
      : undefined;
  if (port !== undefined && (port < 1 || port > 65_535)) {
    return "config.port must be 1-65535.";
  }
  const config: DatabaseConfig = { kind: raw.kind };
  for (const key of ["host", "database", "user", "password", "file"] as const) {
    const value = text(raw[key]);
    if (value !== undefined) {
      config[key] = value;
    }
  }
  if (port !== undefined) {
    config.port = port;
  }
  if (raw.ssl === true) {
    config.ssl = true;
  }
  if (config.kind === "sqlite" && !config.file) {
    return "config.file: the SQLite file's full path.";
  }
  return config;
};

const paramsOf = (raw: unknown): Record<string, ParamValue> => {
  const out: Record<string, ParamValue> = {};
  if (!isRecord(raw)) {
    return out;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      out[key] = typeof value === "string" ? value.slice(0, TEXT_MAX) : value;
    }
  }
  return out;
};

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const failure = (error: unknown): Response => {
  if (error instanceof DatabaseError) {
    return Response.json({
      ok: false,
      code: error.code,
      message: error.message.slice(0, TEXT_MAX),
    });
  }
  return Response.json({
    ok: false,
    code: "failed",
    message: (error instanceof Error ? error.message : String(error)).slice(
      0,
      TEXT_MAX
    ),
  });
};

/** Whether something accepts connections on localhost:port. */
const listening = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(PROBE_TIMEOUT_MS, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });

export const discoverDatabases = async (
  ports = USUAL_PORTS
): Promise<{ host: string; kind: DatabaseKind; port: number }[]> => {
  const open = await Promise.all(ports.map((each) => listening(each.port)));
  return ports
    .filter((_, index) => open[index])
    .map((each) => ({ ...each, host: "localhost" }));
};

const ids = (
  body: Record<string, unknown>
): { id: string; orgId: string } | null => {
  const id = text(body.id);
  const orgId = text(body.orgId);
  return id && orgId ? { id, orgId } : null;
};

const handlePost = async (
  name: string,
  body: Record<string, unknown>,
  service: DatabaseService
): Promise<Response> => {
  if (name === "forget") {
    const id = text(body.id);
    if (!id) {
      return errorResponse(400, "bad_request", "Give id.");
    }
    await service.forget(id);
    return Response.json({ ok: true });
  }
  const target = ids(body);
  if (!target) {
    return errorResponse(400, "bad_request", "Give id and orgId.");
  }
  if (name === "connect") {
    const config = configOf(body.config);
    if (typeof config === "string") {
      return errorResponse(400, "bad_request", config);
    }
    const info = await service.connect(target.id, target.orgId, config);
    return Response.json({ ok: true, info });
  }
  if (name === "query") {
    if (typeof body.sql !== "string") {
      return errorResponse(400, "bad_request", "Give sql.");
    }
    const answer = await service.query({
      ...target,
      sql: body.sql,
      params: paramsOf(body.params),
      limit: num(body.limit),
      timeoutMs: num(body.timeoutMs),
      cacheSeconds: num(body.cacheSeconds),
    });
    return Response.json({ ok: true, ...answer });
  }
  if (name === "schema") {
    const tables = Array.isArray(body.tables)
      ? body.tables.filter((each): each is string => typeof each === "string")
      : undefined;
    const answer = await service.schema({
      ...target,
      ...(tables ? { tables } : {}),
      samples: body.samples !== false,
    });
    return Response.json({ ok: true, ...answer });
  }
  return errorResponse(404, "not_found", "No such database route.");
};

/** `/databases/*`, or undefined for any other path. */
export const handleDatabaseRoute = async (
  request: Request,
  options: { service: () => DatabaseService; serviceSecret: string }
): Promise<Response | undefined> => {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith(DATABASES_PREFIX)) {
    return undefined;
  }
  if (!isAuthorized(request, options.serviceSecret)) {
    return errorResponse(401, "unauthorized", "Missing or invalid token.");
  }
  const name = pathname.slice(DATABASES_PREFIX.length);
  if (name === "discover") {
    return Response.json({ ok: true, found: await discoverDatabases() });
  }
  if (request.method !== "POST") {
    return errorResponse(405, "bad_request", "Use POST.");
  }
  const body = await readJson(request);
  if (!isRecord(body)) {
    return errorResponse(400, "bad_request", "Send a JSON object.");
  }
  try {
    return await handlePost(name, body, options.service());
  } catch (error) {
    return failure(error);
  }
};
