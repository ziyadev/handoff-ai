import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// Placeholder schema. The product data model isn't defined yet; this table
// only exists so the backend, codegen and web wiring have something real to
// exercise. Replace freely.
export default defineSchema({
  threads: defineTable({
    title: v.string(),
    status: v.string(),
    createdAt: v.number(),
  }),
});
