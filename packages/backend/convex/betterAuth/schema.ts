import { defineSchema } from "convex/server";
import { tables } from "./generatedSchema";

// Better Auth component schema. `generatedSchema.ts` is written by the Better
// Auth CLI (docs/development.md "Better Auth schema"); extra indexes for our own component
// queries (workspace.ts) are added here so regeneration never drops them.
const schema = defineSchema({
  ...tables,
  member: tables.member.index("organizationId_userId", [
    "organizationId",
    "userId",
  ]),
  organizationRole: tables.organizationRole.index("organizationId_role", [
    "organizationId",
    "role",
  ]),
  invitation: tables.invitation
    .index("organizationId_status", ["organizationId", "status"])
    .index("email_status", ["email", "status"]),
});

export default schema;
