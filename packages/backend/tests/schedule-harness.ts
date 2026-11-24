import { mock } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Shared harness for routines and scheduled thread starts: handlers run
// against an in-memory db; the workspace guards read `state.viewer` and
// `state.perms` (null = not a member); Better Auth's member list and
// `memberAccess` come from `state.perms`; the rate limiter allows unless
// `state.rateLimited`; scheduled jobs (runAfter / runAt / cancel) are queued
// in `state.jobs` and run by hand.

export const ORG = "org_1";
export const OWNER = "user_dana";
export const MEMBER = "user_sam";
export const ADMIN = "user_ada";

export type Perms = Record<string, string[]>;

export const FULL: Perms = {
  thread: ["create", "handoff"],
  agent: ["manage"],
};
export const WRITER: Perms = { thread: ["create", "handoff"] };
export const READER: Perms = {};

const NAMES: Record<string, string> = {
  [OWNER]: "Dana Lee",
  [MEMBER]: "Sam Ortiz",
  [ADMIN]: "Ada King",
};

export interface Job {
  args: Record<string, unknown>;
  at: number;
  cancelled: boolean;
  id: string;
  name: string;
}

export const state: {
  /** Function names (`module:fn`) whose ctx.runMutation calls throw "boom". */
  failing: Set<string>;
  jobs: Job[];
  perms: Record<string, Perms | null>;
  rateLimited: boolean;
  viewer: string;
} = {
  failing: new Set(),
  jobs: [],
  perms: {},
  rateLimited: false,
  viewer: OWNER,
};

const permsOf = (userId: string) => state.perms[userId] ?? null;

const active = () => {
  const permissions = permsOf(state.viewer);
  return permissions
    ? {
        userId: state.viewer,
        access: { organization: { id: ORG } },
        permissions,
        isFallback: false,
      }
    : null;
};

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    return Promise.resolve(current);
  },
  requirePermission: (_ctx: unknown, wanted: Perms) => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    const allowed = Object.entries(wanted).every(([resource, actions]) =>
      actions.every((item) => current.permissions[resource]?.includes(item))
    );
    if (!allowed) {
      throw new ConvexError("You don't have permission to do that.");
    }
    return Promise.resolve(current);
  },
}));

export const routines = await import("../convex/routines");
export const threads = await import("../convex/threads");
const threadOps = await import("../convex/threadOps");
const orchestratorWake = await import("../convex/orchestratorWake");
const orchestratorRuntime = await import("../convex/orchestratorRuntime");
const threadDispatch = await import("../convex/threadDispatch");
const threadSummaries = await import("../convex/threadSummaries");
export const workspaces = await import("../convex/workspaces");
export const routineCleanup = await import("../convex/routineCleanup");
export const routineNotify = await import("../convex/routineNotify");
export const inbox = await import("../convex/inbox");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  routines,
  threads,
  threadOps,
  orchestratorWake,
  orchestratorRuntime,
  threadDispatch,
  threadSummaries,
};

export const handlerOf = (name: string): Handler => {
  const [module = "", fn = ""] = name.split(":");
  const registered = MODULES[module]?.[fn] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No handler for ${name}`);
  }
  return registered._handler;
};

/** Each member has their own dynamic role carrying `state.perms[userId]`. */
const roleOf = (userId: string) => `role_${userId}`;

const roles = () =>
  Object.entries(state.perms)
    .filter(([, perms]) => perms !== null)
    .map(([userId, perms]) => ({
      id: roleOf(userId),
      role: roleOf(userId),
      permission: JSON.stringify(perms),
    }));

const listMembers = () =>
  Object.entries(state.perms)
    .filter(([, perms]) => perms !== null)
    .map(([userId], index) => ({
      memberId: `m_${userId}`,
      userId,
      role: roleOf(userId),
      createdAt: index,
      name: NAMES[userId] ?? userId,
      email: `${userId}@example.com`,
      image: null,
    }));

const memberAccess = (userId: string) =>
  permsOf(userId) ? { role: roleOf(userId), dynamicRoles: roles() } : null;

const REFERENCE_PATH = Symbol.for("toReferencePath");
/** A function reference's name (component references carry a path). */
const refName = (ref: unknown): string => {
  const path: unknown = Reflect.get(ref as object, REFERENCE_PATH);
  if (typeof path === "string") {
    return path;
  }
  try {
    return getFunctionName(ref as never);
  } catch {
    return "";
  }
};

export let db: FakeDb;
export let ctx: Record<string, unknown>;

const callRef = (ref: unknown, args: unknown) => {
  const record = (args ?? {}) as Record<string, unknown>;
  if (record.config !== undefined) {
    return Promise.resolve(
      state.rateLimited
        ? { ok: false, retryAfter: 30_000 }
        : { ok: true, retryAfter: undefined }
    );
  }
  const keys = Object.keys(record).sort().join(",");
  if (keys === "organizationId") {
    return Promise.resolve(
      refName(ref).endsWith("listRoles") ? roles() : listMembers()
    );
  }
  if (keys === "organizationId,userId") {
    return Promise.resolve(memberAccess(String(record.userId)));
  }
  const name = getFunctionName(ref as never);
  if (state.failing.has(name)) {
    return Promise.reject(new Error("boom"));
  }
  return handlerOf(name)(ctx, args);
};

let jobCounter = 0;
const queue = (at: number, ref: unknown, args: Record<string, unknown>) => {
  jobCounter += 1;
  const id = `_scheduled_functions:${jobCounter}`;
  state.jobs.push({
    id,
    name: getFunctionName(ref as never),
    args,
    at,
    cancelled: false,
  });
  return Promise.resolve(id);
};

/** Fresh db, ctx and state: OWNER and ADMIN have every capability, MEMBER writes. */
export const reset = () => {
  db = new FakeDb();
  state.jobs = [];
  state.failing = new Set();
  state.rateLimited = false;
  state.viewer = OWNER;
  state.perms = { [OWNER]: FULL, [MEMBER]: WRITER, [ADMIN]: FULL };
  ctx = {
    db,
    runQuery: callRef,
    runMutation: callRef,
    scheduler: {
      runAfter: (ms: number, ref: unknown, args: Record<string, unknown>) =>
        queue(Date.now() + ms, ref, args),
      runAt: (at: number | Date, ref: unknown, args: Record<string, unknown>) =>
        queue(typeof at === "number" ? at : at.getTime(), ref, args),
      cancel: (id: string) => {
        const job = state.jobs.find((item) => item.id === id);
        if (job) {
          job.cancelled = true;
        }
        return Promise.resolve();
      },
    },
  };
};

export const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

export const as = (userId: string) => {
  state.viewer = userId;
};

/** Pending (not cancelled) jobs for a function, e.g. `routines:fire`. */
export const pending = (name: string) =>
  state.jobs.filter((job) => job.name === name && !job.cancelled);

/** Runs (and removes) a queued job. */
export const runJob = async (job: Job) => {
  state.jobs = state.jobs.filter((item) => item !== job);
  return await handlerOf(job.name)(ctx, job.args);
};

export type Row = Record<string, unknown> & { _id: string };
export const rows = (table: string) => db.rows(table) as Row[];
export const row = (table: string, id: unknown) =>
  rows(table).find((item) => item._id === id) as Row;

/** A ConvexError's message (thread errors carry `{ code, message }`). */
export const errorText = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      const data = error.data as string | { message: string };
      return typeof data === "string" ? data : data.message;
    }
    return (error as Error).message;
  }
  throw new Error("expected an error");
};
