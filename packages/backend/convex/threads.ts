import { v } from "convex/values";
import { query } from "./_generated/server";

const LIST_LIMIT = 50;

export const list = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("threads"),
      _creationTime: v.number(),
      title: v.string(),
      status: v.string(),
      createdAt: v.number(),
    })
  ),
  handler: async (ctx) =>
    await ctx.db.query("threads").order("desc").take(LIST_LIMIT),
});
