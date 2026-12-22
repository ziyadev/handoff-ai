import { createAccessControl } from "better-auth/plugins/access";
import {
  defaultStatements,
  ownerAc,
} from "better-auth/plugins/organization/access";

// Workspace access control, shared by the backend (Better Auth organization
// plugin, Convex permission checks) and the web app (UI gating, Permissions
// matrix). Pure module: no Convex imports, safe to import from the browser as
// `@handoff/backend/convex/permissions`.
//
// Model:
// - `owner` is the only static role (code-defined, always full access, not
//   editable). It is Better Auth's `creatorRole`.
// - `admin`, `member` and `guest` are dynamic roles (Better Auth dynamic access
//   control, `organizationRole` table), seeded per workspace on creation from
//   DEFAULT_ROLE_CAPABILITIES and editable in Settings > Permissions.
// - The matrix edits *capabilities*. Each capability grants a bundle of
//   statements: our own (workspace:update, thread:create, ...) plus the Better
//   Auth built-ins its routes check (organization:update, invitation:create,
//   member:update, ac:update, ...), so Better Auth enforces the same rules.

export const statement = {
  ...defaultStatements,
  workspace: ["update"],
  member: [...defaultStatements.member, "invite", "manage"],
  thread: ["create", "handoff"],
  harness: ["manage"],
  integration: ["manage"],
  agent: ["manage"],
  signal: ["manage"],
  role: ["manage"],
} as const;

export const ac = createAccessControl(statement);

export type Statements = {
  [K in keyof typeof statement]?: (typeof statement)[K][number][];
};

/** A loose permission map, as stored in `organizationRole.permission`. */
export type PermissionMap = Record<string, string[]>;

export const CAPABILITY_IDS = [
  "workspace:update",
  "member:invite",
  "member:manage",
  "role:manage",
  "thread:create",
  "thread:handoff",
  "harness:manage",
  "integration:manage",
  "agent:manage",
  "signal:manage",
] as const;
export type Capability = (typeof CAPABILITY_IDS)[number];

export interface CapabilityInfo {
  description: string;
  /** Statements written to the role when the capability is granted. */
  grants: PermissionMap;
  id: Capability;
  label: string;
}

export const CAPABILITIES: readonly CapabilityInfo[] = [
  {
    id: "workspace:update",
    label: "Edit workspace settings",
    description: "Name, URL and icon.",
    grants: { workspace: ["update"], organization: ["update"] },
  },
  {
    id: "member:invite",
    label: "Invite members",
    description: "Send and cancel invitations.",
    grants: { member: ["invite"], invitation: ["create", "cancel"] },
  },
  {
    id: "member:manage",
    label: "Manage members",
    description: "Change roles and remove people.",
    grants: { member: ["manage", "create", "update", "delete"] },
  },
  {
    id: "role:manage",
    label: "Manage roles",
    description: "Edit this permissions matrix.",
    grants: { role: ["manage"], ac: ["create", "read", "update", "delete"] },
  },
  {
    id: "thread:create",
    label: "Create threads",
    description: "Start new threads.",
    grants: { thread: ["create"] },
  },
  {
    id: "thread:handoff",
    label: "Hand off to agents",
    description: "Send a thread to an agent run.",
    grants: { thread: ["handoff"] },
  },
  {
    id: "harness:manage",
    label: "Manage harnesses",
    description: "Connect and configure harnesses and runners.",
    grants: { harness: ["manage"] },
  },
  {
    id: "integration:manage",
    label: "Manage MCPs and repositories",
    description:
      "Connect and configure MCP servers shared with the workspace, connect GitHub and manage repositories.",
    grants: { integration: ["manage"] },
  },
  {
    id: "agent:manage",
    label: "Manage agents and orchestrators",
    description: "Create, edit and archive agent roles and orchestrators.",
    grants: { agent: ["manage"] },
  },
  {
    id: "signal:manage",
    label: "Manage signal sources",
    description:
      "Connect, pause, rotate and remove the webhooks and vendors signals come from.",
    grants: { signal: ["manage"] },
  },
];

/** Granted to every dynamic role regardless of capabilities. */
const BASE_GRANTS: PermissionMap = { ac: ["read"] };

export const OWNER_ROLE = "owner";
export const DYNAMIC_ROLES = ["admin", "member", "guest"] as const;
export type DynamicRole = (typeof DYNAMIC_ROLES)[number];
/** Role given to invitees unless another is picked. */
export const DEFAULT_INVITE_ROLE: DynamicRole = "member";

export const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  guest: "Guest",
};

export const ROLE_DESCRIPTIONS: Record<string, string> = {
  owner: "Full access, including deleting the workspace",
  admin: "Manage members, roles, harnesses and workspace settings",
  member: "Create threads and hand work off to agents",
  guest: "Create threads, but not hand them off to agents",
};

export const DEFAULT_ROLE_CAPABILITIES: Record<
  DynamicRole,
  readonly Capability[]
> = {
  admin: CAPABILITY_IDS,
  member: ["thread:create", "thread:handoff"],
  guest: ["thread:create"],
};

const capabilityParts = (capability: Capability) => {
  const [resource, action] = capability.split(":") as [string, string];
  return { resource, action };
};

/** Statement map for a set of capabilities (what a dynamic role stores). */
export const permissionsFromCapabilities = (
  capabilities: readonly Capability[]
): PermissionMap => {
  const merged = new Map<string, Set<string>>();
  const add = (grants: PermissionMap) => {
    for (const [resource, actions] of Object.entries(grants)) {
      const set = merged.get(resource) ?? new Set<string>();
      for (const action of actions) {
        set.add(action);
      }
      merged.set(resource, set);
    }
  };
  add(BASE_GRANTS);
  for (const info of CAPABILITIES) {
    if (capabilities.includes(info.id)) {
      add(info.grants);
    }
  }
  return Object.fromEntries(
    [...merged.entries()].map(([resource, actions]) => [resource, [...actions]])
  );
};

/** Whether a permission map holds a capability (its primary statement). */
export const hasCapability = (
  permissions: PermissionMap,
  capability: Capability
): boolean => {
  const { resource, action } = capabilityParts(capability);
  return permissions[resource]?.includes(action) ?? false;
};

export const capabilitiesFromPermissions = (
  permissions: PermissionMap
): Capability[] =>
  CAPABILITY_IDS.filter((capability) => hasCapability(permissions, capability));

const allStatements = Object.fromEntries(
  Object.entries(statement).map(([resource, actions]) => [
    resource,
    [...actions],
  ])
) as PermissionMap;

export const owner = ac.newRole({
  ...ownerAc.statements,
  ...(allStatements as Statements),
});

/** Static roles. Only `owner`; the rest are dynamic (see above). */
export const roles = { owner };

/** Full permission map of the static owner role. */
export const OWNER_PERMISSIONS: PermissionMap = allStatements;

/** Splits Better Auth's comma-separated `member.role`. */
export const parseRoleList = (role: string): string[] =>
  role
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

/** Parses a stored `organizationRole.permission` JSON string (junk -> {}). */
export const parsePermission = (json: string): PermissionMap => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(parsed).map(([resource, actions]) => [
      resource,
      Array.isArray(actions)
        ? actions.filter(
            (action): action is string => typeof action === "string"
          )
        : [],
    ])
  );
};

/**
 * Effective permissions for a member, mirroring Better Auth's hasPermission:
 * the static role's statements merged with the stored dynamic role rows.
 */
export const effectivePermissions = (
  role: string,
  dynamicRoles: readonly { permission: string; role: string }[]
): PermissionMap => {
  const names = parseRoleList(role);
  if (names.includes(OWNER_ROLE)) {
    return OWNER_PERMISSIONS;
  }
  const merged = new Map<string, Set<string>>();
  for (const row of dynamicRoles) {
    if (!names.includes(row.role)) {
      continue;
    }
    for (const [resource, actions] of Object.entries(
      parsePermission(row.permission)
    )) {
      const set = merged.get(resource) ?? new Set<string>();
      for (const action of actions) {
        set.add(action);
      }
      merged.set(resource, set);
    }
  }
  return Object.fromEntries(
    [...merged.entries()].map(([resource, actions]) => [resource, [...actions]])
  );
};

/** A stored role's statements, or null when any of them is malformed. */
const strictStatements = (json: string): PermissionMap | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const valid = Object.values(parsed).every(
    (actions) =>
      Array.isArray(actions) &&
      actions.every((action) => typeof action === "string")
  );
  return valid ? (parsed as PermissionMap) : null;
};

/**
 * Whether a member may do everything in `wanted`: the write guard's check
 * (workspaces.requirePermission). Same decision as Better Auth's
 * `hasPermission`, with its own `authorize`: one of the member's roles must
 * grant all of `wanted` by itself (two roles don't add up), and an empty
 * request is refused. A role whose stored permissions are malformed grants
 * nothing.
 */
export const roleAuthorizes = (
  role: string,
  dynamicRoles: readonly { permission: string; role: string }[],
  wanted: PermissionMap
): boolean =>
  parseRoleList(role).some((name) => {
    if (name === OWNER_ROLE) {
      return owner.authorize(wanted as Statements).success;
    }
    return dynamicRoles.some((row) => {
      const statements =
        row.role === name ? strictStatements(row.permission) : null;
      return (
        statements !== null &&
        ac
          .newRole(statements as Statements)
          .authorize(wanted as Statements as never).success
      );
    });
  });

/** Workspace slugs: lowercase letters, digits and single dashes. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const SLUG_MIN = 2;
export const SLUG_MAX = 48;
export const WORKSPACE_NAME_MAX = 64;

const NON_SLUG_CHARS = /[^a-z0-9]+/gu;
const EDGE_DASHES = /^-+|-+$/gu;

/** Best-effort slug from a name ("Acme Robotics" -> "acme-robotics"). */
export const slugify = (value: string): string =>
  value
    .normalize("NFKD")
    .toLowerCase()
    .replace(NON_SLUG_CHARS, "-")
    .replace(EDGE_DASHES, "")
    .slice(0, SLUG_MAX);

export const isValidSlug = (slug: string): boolean =>
  slug.length >= SLUG_MIN && slug.length <= SLUG_MAX && SLUG_PATTERN.test(slug);

/** Parses organization.metadata (Better Auth stores it as a JSON string). */
export const isPersonalMetadata = (metadata: unknown): boolean => {
  if (typeof metadata === "string") {
    try {
      return isPersonalMetadata(JSON.parse(metadata));
    } catch {
      return false;
    }
  }
  return (
    typeof metadata === "object" &&
    metadata !== null &&
    (metadata as { personal?: unknown }).personal === true
  );
};
