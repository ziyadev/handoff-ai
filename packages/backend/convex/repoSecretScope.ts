import type { Doc } from "./_generated/dataModel";

// Which repository secrets a role's run receives (repositorySecrets
// .minPermission). Stub: filled in by workstream G; today every role gets
// every secret.

export const secretsForRole = <T extends { minPermission?: string }>(
  secrets: readonly T[],
  _permission: Doc<"agentRoles">["permission"]
): T[] => [...secrets];
