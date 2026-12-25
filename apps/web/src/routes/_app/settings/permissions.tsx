import type { api } from "@handoff/backend/convex/_generated/api";
import type { Capability } from "@handoff/backend/convex/permissions";
import {
  CAPABILITY_IDS,
  permissionsFromCapabilities,
} from "@handoff/backend/convex/permissions";
import {
  MinusSignIcon,
  SquareLock01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { SubmitButton } from "#/components/auth/auth-controls.tsx";
import { PageData } from "#/components/page-data.tsx";
import { webOnlySettingsPage } from "#/components/settings/settings-nav.tsx";
import {
  SettingsNote,
  SettingsPage,
  SettingsPanel,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { prefetch } from "#/lib/route-data.ts";
import { seo } from "#/lib/seo.ts";
import {
  activeWorkspaceQuery,
  rolesQuery,
  useActiveWorkspace,
} from "#/lib/workspace.ts";

const PAGE_QUERIES = [activeWorkspaceQuery, rolesQuery];

export const Route = createFileRoute("/_app/settings/permissions")({
  beforeLoad: () => webOnlySettingsPage(),
  head: () => ({ meta: seo({ title: "Permissions" }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: PermissionsPageRoute,
});

type RolesData = NonNullable<FunctionReturnType<typeof api.workspaces.roles>>;
type RoleRow = RolesData["roles"][number];
/** role name -> granted capabilities (unsaved edits). */
type Draft = Record<string, Capability[]>;

const VOWEL_START = /^[aeiou]/iu;

const isCapability = (value: string): value is Capability =>
  (CAPABILITY_IDS as readonly string[]).includes(value);

const toCapabilities = (values: string[]) => values.filter(isCapability);

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

const Allowed = ({ allowed }: { allowed: boolean }) =>
  allowed ? (
    <Icon
      aria-label="Allowed"
      className="text-green inline size-[16px]"
      icon={Tick02Icon}
    />
  ) : (
    <Icon
      aria-label="Not allowed"
      className="text-fg-4 inline size-[16px]"
      icon={MinusSignIcon}
    />
  );

const MatrixCell = ({
  role,
  capability,
  checked,
  editable,
  onToggle,
}: {
  capability: Capability;
  checked: boolean;
  editable: boolean;
  onToggle: (role: string, capability: Capability, next: boolean) => void;
  role: RoleRow;
}) => {
  const toggle = useCallback(
    (next: boolean | "indeterminate") =>
      onToggle(role.role, capability, next === true),
    [onToggle, role.role, capability]
  );
  if (!editable) {
    return <Allowed allowed={checked} />;
  }
  return (
    <Checkbox
      aria-label={`${role.label}: ${capability}`}
      checked={checked}
      className="align-middle"
      onCheckedChange={toggle}
    />
  );
};

const Matrix = ({
  data,
  organizationId,
}: {
  data: RolesData;
  organizationId: string;
}) => {
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState(false);

  const capabilitiesOf = useCallback(
    (role: RoleRow): Capability[] =>
      draft[role.role] ?? toCapabilities(role.capabilities),
    [draft]
  );

  const changedRoles = useMemo(
    () =>
      data.roles.filter(
        (role) =>
          !role.locked &&
          draft[role.role] !== undefined &&
          !sameSet(draft[role.role] ?? [], role.capabilities)
      ),
    [data.roles, draft]
  );

  const toggle = useCallback(
    (roleName: string, capability: Capability, next: boolean) => {
      setDraft((current) => {
        const role = data.roles.find((row) => row.role === roleName);
        const base =
          current[roleName] ?? toCapabilities(role?.capabilities ?? []);
        const updated = next
          ? [...new Set([...base, capability])]
          : base.filter((value) => value !== capability);
        return { ...current, [roleName]: updated };
      });
    },
    [data.roles]
  );

  const reset = useCallback(() => setDraft({}), []);

  const save = useCallback(async () => {
    setSaving(true);
    const results = await Promise.all(
      changedRoles.map(async (role) => {
        const { error } = await authClient.organization.updateRole({
          roleName: role.role,
          organizationId,
          data: {
            permission: permissionsFromCapabilities(draft[role.role] ?? []),
          },
        });
        return { role, error };
      })
    );
    setSaving(false);
    const failed = results.find((result) => result.error);
    if (failed?.error) {
      toast.error(`${failed.role.label}: ${authErrorMessage(failed.error)}`);
      return;
    }
    setDraft({});
    toast.success("Permissions saved");
  }, [changedRoles, draft, organizationId]);

  return (
    <>
      <SettingsPanel className="overflow-x-auto">
        <Table className="min-w-[440px] text-sm">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="text-fg-2 h-auto py-[9px] pl-3.5 text-xs">
                Capability
              </TableHead>
              {data.roles.map((role) => (
                <TableHead
                  className="text-fg-2 h-auto py-[9px] text-center text-xs"
                  key={role.role}
                  title={role.description}
                >
                  <span className="inline-flex items-center gap-1">
                    {role.label}
                    {role.locked ? (
                      <Icon
                        aria-label="Not editable"
                        className="text-fg-4 size-3"
                        icon={SquareLock01Icon}
                      />
                    ) : null}
                  </span>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.capabilities.map((capability) => {
              const { id } = capability;
              if (!isCapability(id)) {
                return null;
              }
              return (
                <TableRow
                  className="border-divider hover:bg-surface-2"
                  key={id}
                >
                  <TableCell className="min-w-[160px] py-[9px] pl-3.5 whitespace-normal">
                    <div>{capability.label}</div>
                    <div className="text-fg-3 text-xs">
                      {capability.description}
                    </div>
                  </TableCell>
                  {data.roles.map((role) => (
                    <TableCell className="py-[9px] text-center" key={role.role}>
                      <MatrixCell
                        capability={id}
                        checked={capabilitiesOf(role).includes(id)}
                        editable={data.canManage && !role.locked}
                        onToggle={toggle}
                        role={role}
                      />
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </SettingsPanel>
      {data.canManage ? (
        <div className="mt-3 flex items-center gap-2">
          <SubmitButton
            className="w-auto"
            disabled={changedRoles.length === 0}
            onClick={save}
            pending={saving}
            size="default"
            type="button"
          >
            Save permissions
          </SubmitButton>
          {changedRoles.length > 0 ? (
            <Button onClick={reset} type="button" variant="ghost">
              Discard
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
};

function PermissionsPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <PermissionsPage />
    </PageData>
  );
}

function PermissionsPage() {
  const { workspace } = useActiveWorkspace();
  const { data } = useQuery(rolesQuery);

  if (!(workspace && data)) {
    return (
      <SettingsPage
        description="Control what each role can do."
        title="Permissions"
      >
        <Skeleton className="h-64 w-full" />
      </SettingsPage>
    );
  }

  const yours = data.capabilities.filter((capability) =>
    workspace.capabilities.includes(capability.id)
  );

  return (
    <SettingsPage
      description="Control what each role can do in this workspace."
      title="Permissions"
    >
      <SettingsSection
        description={
          data.canManage
            ? "Owners always have every capability. Changes apply to everyone with that role immediately."
            : "Only members who can manage roles can change these."
        }
        title="Role permissions"
      >
        {/* key: drop unsaved edits when switching workspace. */}
        <Matrix data={data} key={workspace.id} organizationId={workspace.id} />
      </SettingsSection>

      <SettingsSection title="Your access">
        <SettingsNote className="mt-3">
          You are {VOWEL_START.test(workspace.roleLabel) ? "an" : "a"}{" "}
          <strong>{workspace.roleLabel}</strong> in {workspace.name}.{" "}
          {yours.length > 0
            ? `You can: ${yours.map((capability) => capability.label.toLowerCase()).join(", ")}.`
            : "You can view this workspace."}
        </SettingsNote>
      </SettingsSection>
    </SettingsPage>
  );
}
