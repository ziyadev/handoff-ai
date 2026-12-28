import { v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { mutation } from "./_generated/server";
import { requireThreadWriter } from "./threadAccess";

// Task numbers (`HND-N`). One counter row per workspace hands them out in
// order, so every transaction that takes a number conflicts with every other
// one running at the same time. Creating a task is a long transaction (team,
// lead, model pick, first message, wakes): when many tasks start at once,
// each one re-ran from the top for every number taken while it ran.
// `reserve` takes the number in its own tiny transaction first, so the
// create itself never touches the counter; it consumes the reservation
// (threadCore.createThread). Without one (agents, routines, older clients)
// the number is taken inline as before.

/** A reservation not used within this long is handed out again to the same person. */
export const RESERVATION_REUSE_MS = 60_000;

/** The workspace's next number, in the caller's transaction. */
export const nextThreadNumber = async (
  ctx: MutationCtx,
  organizationId: string
): Promise<number> => {
  const counter = await ctx.db
    .query("threadCounters")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .unique();
  if (!counter) {
    await ctx.db.insert("threadCounters", { organizationId, next: 2 });
    return 1;
  }
  await ctx.db.patch("threadCounters", counter._id, {
    next: counter.next + 1,
  });
  return counter.next;
};

/**
 * A number held for `userId`'s next task: one they reserved and never used
 * (a create that failed or was abandoned) when it is old enough, else a new
 * one. Old ones are reused so abandoned reservations neither pile up nor
 * leave gaps.
 */
export const reserveThreadNumber = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string,
  now: number
): Promise<number> => {
  const stale = await ctx.db
    .query("threadNumberReservations")
    .withIndex("by_organizationId_and_userId_and_reservedAt", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("userId", userId)
        .lt("reservedAt", now - RESERVATION_REUSE_MS)
    )
    .first();
  if (stale) {
    await ctx.db.patch("threadNumberReservations", stale._id, {
      reservedAt: now,
    });
    return stale.number;
  }
  const number = await nextThreadNumber(ctx, organizationId);
  await ctx.db.insert("threadNumberReservations", {
    organizationId,
    userId,
    number,
    reservedAt: now,
  });
  return number;
};

/**
 * Uses `number` if `userId` holds it (deleting the reservation); undefined
 * when they don't (never reserved, already used, someone else's).
 */
export const takeReservedNumber = async (
  ctx: MutationCtx,
  organizationId: string,
  userId: string | undefined,
  number: number | undefined
): Promise<number | undefined> => {
  if (number === undefined || !userId) {
    return;
  }
  const held = await ctx.db
    .query("threadNumberReservations")
    .withIndex("by_organizationId_and_number", (q) =>
      q.eq("organizationId", organizationId).eq("number", number)
    )
    .unique();
  if (held?.userId !== userId) {
    return;
  }
  await ctx.db.delete("threadNumberReservations", held._id);
  return number;
};

/**
 * Reserves the caller's next task number; pass it to `threads.create` as
 * `number`. Throttled like any thread write on the web (never on the desktop).
 */
export const reserve = mutation({
  args: {},
  returns: v.object({ number: v.number() }),
  handler: async (ctx) => {
    const actor = await requireThreadWriter(ctx);
    return {
      number: await reserveThreadNumber(
        ctx,
        actor.organizationId,
        actor.userId,
        Date.now()
      ),
    };
  },
});
