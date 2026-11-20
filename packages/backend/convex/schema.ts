import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { storedPreferenceFields } from "./preferenceFields";

// App tables. Better Auth's tables (user, session, organization, member,
// invitation, organizationRole, ...) live in the local betterAuth component
// (convex/betterAuth/schema.ts). Ids of those records are stored here as
// strings (`userId`, `organizationId`).
export default defineSchema({
  // Placeholder: the product data model isn't defined yet.
  threads: defineTable({
    title: v.string(),
    status: v.string(),
    createdAt: v.number(),
  }),
  // Profile pictures uploaded to Convex file storage, one row per user.
  // `userId` is the Better Auth user id (component `user._id`). Rows and files
  // are removed when the avatar is replaced/removed and when the user is
  // deleted (user.onDelete trigger in auth.ts).
  userAvatars: defineTable({
    userId: v.string(),
    storageId: v.id("_storage"),
  }).index("by_userId", ["userId"]),
  // Workspace icons (Convex file storage), one row per workspace. Removed
  // with the icon and when the workspace is deleted (auth.ts hooks).
  workspaceIcons: defineTable({
    organizationId: v.string(),
    storageId: v.id("_storage"),
  }).index("by_organizationId", ["organizationId"]),
  // Per-user preferences + appearance (server source of truth; the web app
  // caches appearance in localStorage only for a flash-free first paint).
  userPreferences: defineTable({
    userId: v.string(),
    ...storedPreferenceFields,
    updatedAt: v.number(),
  }).index("by_userId", ["userId"]),
});
