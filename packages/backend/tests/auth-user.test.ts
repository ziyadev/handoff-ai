import { expect, test } from "bun:test";
import { sessionUser } from "../convex/betterAuth/workspace";

// Every permission check trusts this read (convex/authUser.ts): the same
// answers as Better Auth's safeGetAuthUser.

const HOUR = 3_600_000;
const rows: Record<string, object> = {
  "session:live": { userId: "user:1", expiresAt: Date.now() + HOUR },
  "session:old": { userId: "user:1", expiresAt: Date.now() - 1 },
  "user:1": { _id: "user:1", email: "dana@example.com", name: "Dana" },
};
const ctx = {
  db: {
    get: (id: string) => Promise.resolve(rows[id] ?? null),
    normalizeId: (table: string, id: string) =>
      id.startsWith(`${table}:`) ? id : null,
  },
};
const read = async (sessionId: string, userId = "user:1") =>
  await (
    sessionUser as unknown as {
      _handler: (context: unknown, args: unknown) => Promise<unknown>;
    }
  )._handler(ctx, { sessionId, userId });

test("only an unexpired session of an account that exists has a user", async () => {
  expect(await read("session:live")).toEqual({
    _id: "user:1",
    email: "dana@example.com",
  });
  expect(await read("session:old")).toBeNull();
  expect(await read("session:revoked")).toBeNull();
  expect(await read("garbage")).toBeNull();
  expect(await read("session:live", "user:deleted")).toBeNull();
});
