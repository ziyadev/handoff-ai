import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { FakeDb } from "./fake-db";

// Task numbers (threadNumbers.ts): a number reserved outside the create's
// transaction is the one the task gets, only its holder can use it, an
// unused one is handed back out to the same person, and creating without
// one still numbers in order.

const ORG = "org_1";
const DANA = "user_dana";
const SAM = "user_sam";
const OLA = "user_ola";

const MEMBERS = [
  { userId: DANA, role: "owner", name: "Dana Lee" },
  { userId: SAM, role: "member", name: "Sam Ortiz" },
  // "viewer" is a custom role without thread:create.
  { userId: OLA, role: "viewer", name: "Ola Berg" },
].map((member, index) => ({
  ...member,
  memberId: `m${index}`,
  createdAt: index + 1,
  email: `${member.name.split(" ")[0]?.toLowerCase()}@example.com`,
  image: null,
}));

const ROLES = [
  {
    role: "member",
    permission: JSON.stringify({ thread: ["create", "handoff"] }),
  },
  { role: "viewer", permission: JSON.stringify({ thread: [] }) },
];

let viewer = DANA;
const active = () => ({
  userId: viewer,
  access: { organization: { id: ORG } },
  permissions: { thread: ["create", "handoff"] },
  isFallback: false,
});

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const threads = await import("../convex/threads");
const threadNumbers = await import("../convex/threadNumbers");
const { RESERVATION_REUSE_MS } = threadNumbers;

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
type Row = Record<string, unknown> & { _id: string };

let db: FakeDb;
let ctx: Record<string, unknown>;

const REFERENCE_PATH = Symbol.for("toReferencePath");

/** Function name of an app reference, or the path of a component one. */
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

const callRef = (ref: unknown, args: unknown) => {
  const name = refName(ref);
  if (name.endsWith("listRoles")) {
    return Promise.resolve(ROLES);
  }
  if (name.endsWith("listMembers")) {
    return Promise.resolve(MEMBERS);
  }
  if ((args as { config?: unknown } | undefined)?.config !== undefined) {
    // Rate limiter: always allow.
    return Promise.resolve({ ok: true, retryAfter: undefined });
  }
  // Wakes, rate limits and other component calls don't matter here.
  return Promise.resolve(null);
};

const makeCtx = (fakeDb: FakeDb) => ({
  db: fakeDb,
  runQuery: callRef,
  runMutation: callRef,
  scheduler: { runAfter: () => Promise.resolve("job") },
});

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const reserve = async (as: string) => {
  viewer = as;
  return (await run<{ number: number }>(threadNumbers.reserve)).number;
};

const create = async (as: string, number?: number) => {
  viewer = as;
  return (
    await run<{ key: string }>(threads.create, {
      title: "Quarterly report",
      brief: "Draft the quarterly report.",
      ...(number === undefined ? {} : { number }),
    })
  ).key;
};

beforeEach(() => {
  db = new FakeDb();
  ctx = makeCtx(db);
  viewer = DANA;
});

describe("task numbers", () => {
  test("a reserved number is the one the task gets, and is used up", async () => {
    const first = await reserve(DANA);
    const second = await reserve(SAM);
    expect([first, second]).toEqual([1, 2]);
    // Sam's task starts first: numbers follow the reservations.
    expect(await create(SAM, second)).toBe("HND-2");
    expect(await create(DANA, first)).toBe("HND-1");
    expect(db.rows("threadNumberReservations")).toHaveLength(0);
    // Reusing a spent number takes the next one inline.
    expect(await create(DANA, first)).toBe("HND-3");
  });

  test("only the holder can use a reservation", async () => {
    const held = await reserve(DANA);
    expect(await create(SAM, held)).toBe("HND-2");
    expect(await create(DANA, held)).toBe("HND-1");
  });

  test("without a reservation, numbers are taken in order", async () => {
    expect(await create(DANA)).toBe("HND-1");
    expect(await create(SAM)).toBe("HND-2");
  });

  test("an abandoned reservation goes back to the same person, not a new number", async () => {
    const abandoned = await reserve(DANA);
    // Still fresh: a second create in flight gets its own.
    expect(await reserve(DANA)).toBe(abandoned + 1);
    for (const row of db.rows("threadNumberReservations") as Row[]) {
      // biome-ignore lint/performance/noAwaitInLoops: two rows.
      await db.patch("threadNumberReservations", row._id, {
        reservedAt: Date.now() - RESERVATION_REUSE_MS - 1,
      });
    }
    expect(await reserve(DANA)).toBe(abandoned);
    expect(await reserve(SAM)).toBe(abandoned + 2);
  });
});
