import type { api } from "@handoff/backend/convex/_generated/api";
import {
  OWNER_ROLE,
  parseRoleList,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from "@handoff/backend/convex/permissions";
import {
  ArrowDown01Icon,
  CrownIcon,
  Mail01Icon,
  MoreHorizontalIcon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { cn } from "cn";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import {
  SettingsPage,
  SettingsPanel,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import type { RoleOption } from "#/components/settings/workspace/invite-dialog.tsx";
import { InviteDialog } from "#/components/settings/workspace/invite-dialog.tsx";
import { OwnershipSheet } from "#/components/settings/workspace/ownership-sheet.tsx";
import { useRoleOptions } from "#/components/settings/workspace/workspace-invite-dialog.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { useFormatDate } from "#/lib/format-date.ts";
import type { SpendTotal } from "#/lib/member-spend.ts";
import {
  formatUsd,
  sessionsText,
  totalsByUser,
  USAGE_LABEL,
  useCurrentMonth,
  workspaceSpendQuery,
} from "#/lib/member-spend.ts";
import { availabilityLabel } from "#/lib/ownership.ts";
import { seo } from "#/lib/seo.ts";
import type { ActiveWorkspace } from "#/lib/workspace.ts";
import {
  activeWorkspaceQuery,
  membersQuery,
  useActiveWorkspace,
} from "#/lib/workspace.ts";

export const Route = createFileRoute("/_app/settings/members")({
  validateSearch: z.object({ invite: z.boolean().optional() }),
  head: () => ({ meta: seo({ title: "Members" }) }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(activeWorkspaceQuery),
      context.queryClient.ensureQueryData(membersQuery),
    ]),
  component: MembersPage,
});

type MembersData = NonNullable<
  FunctionReturnType<typeof api.workspaces.members>
>;
type Member = MembersData["members"][number];
type Ownership = NonNullable<Member["ownership"]>;
type Invitation = NonNullable<MembersData["invitations"]>[number];

const roleLabel = (role: string) =>
  parseRoleList(role)
    .map((name) => ROLE_LABELS[name] ?? name)
    .join(", ");

const DAY_MS = 24 * 60 * 60 * 1000;

const expiryText = (expiresAt: number) => {
  const days = Math.ceil((expiresAt - Date.now()) / DAY_MS);
  if (days <= 0) {
    return "expired";
  }
  return days === 1 ? "expires in 1 day" : `expires in ${days} days`;
};

const RolePicker = ({
  member,
  roleOptions,
  organizationId,
}: {
  member: Member;
  organizationId: string;
  roleOptions: RoleOption[];
}) => {
  const changeRole = useCallback(
    async (value: string) => {
      if (value === member.role) {
        return;
      }
      const { error } = await authClient.organization.updateMemberRole({
        memberId: member.memberId,
        role: value as "owner",
        organizationId,
      });
      if (error) {
        toast.error(authErrorMessage(error));
        return;
      }
      toast.success(`${member.name} is now ${roleLabel(value)}`);
    },
    [member.memberId, member.name, member.role, organizationId]
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Change role for ${member.name}`}
        className="hover:bg-surface-2 data-[state=open]:bg-surface-2 inline-flex h-6.5 items-center gap-1.5 rounded-md border px-[7px] text-sm transition-colors"
      >
        {roleLabel(member.role)}
        <Icon className="text-fg-4 size-3" icon={ArrowDown01Icon} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[260px]">
        <DropdownMenuRadioGroup onValueChange={changeRole} value={member.role}>
          {roleOptions.map((option) => (
            <DropdownMenuRadioItem
              className="h-auto items-start py-1.5"
              key={option.value}
              value={option.value}
            >
              <span className="flex flex-col">
                <span>{option.label}</span>
                <span className="text-fg-3 text-xs">
                  {ROLE_DESCRIPTIONS[option.value] ?? "Custom role"}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const MAX_CHIPS = 3;

const OwnershipChips = ({ ownership }: { ownership: Ownership }) => {
  const shown = ownership.owns.slice(0, MAX_CHIPS);
  const extra = ownership.owns.length - shown.length;
  if (shown.length === 0) {
    return <span className="text-fg-3">Owns nothing yet</span>;
  }
  return (
    <>
      {shown.map((chip) => (
        <span
          className="bg-surface-2 max-w-[180px] truncate rounded-md px-1.5 py-px font-mono text-[11px]"
          key={chip}
          title={chip}
        >
          {chip}
        </span>
      ))}
      {extra > 0 ? <span className="text-fg-3">+{extra}</span> : null}
    </>
  );
};

const availabilityText = (ownership: Ownership) => {
  if (ownership.away) {
    return "Away";
  }
  return ownership.availability === "limited"
    ? availabilityLabel.limited
    : null;
};

const MemberMeta = ({ ownership }: { ownership: Ownership }) => {
  const state = availabilityText(ownership);
  return (
    <div className="text-fg-2 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      <OwnershipChips ownership={ownership} />
      <span
        className={cn(
          "text-fg-3 tabular-nums",
          ownership.overloaded && "text-red"
        )}
        title="Open assigned threads against capacity"
      >
        Load {ownership.loadText}
      </span>
      {state ? <Badge variant="amber">{state}</Badge> : null}
    </div>
  );
};

const UsageCell = ({ spend }: { spend: SpendTotal | undefined }) => (
  <span
    className="text-fg-2 w-[128px] shrink-0 text-right text-sm tabular-nums max-sm:hidden"
    title={spend ? sessionsText(spend.sessions) : "No runs this month"}
  >
    {spend ? formatUsd(spend.costUsd) : "–"}
  </span>
);

interface MemberRowProps {
  canManage: boolean;
  member: Member;
  onEditOwnership: (userId: string) => void;
  roleOptions: RoleOption[];
  spend: SpendTotal | undefined;
  viewerIsOwner: boolean;
  workspace: ActiveWorkspace;
}

// DESIGN.md 10.3 panel list row: avatar, name + email, role pill, "…" menu.
const MemberRow = ({
  member,
  workspace,
  canManage,
  viewerIsOwner,
  roleOptions,
  spend,
  onEditOwnership,
}: MemberRowProps) => {
  const format = useFormatDate();
  const isOwner = parseRoleList(member.role).includes(OWNER_ROLE);
  // Owners can only be changed by owners; nobody edits their own role here.
  const canEditThis =
    canManage && !member.isViewer && (!isOwner || viewerIsOwner);
  const canLeave = member.isViewer && !workspace.personal;

  const remove = useCallback(async () => {
    const { error } = await authClient.organization.removeMember({
      memberIdOrEmail: member.memberId,
      organizationId: workspace.id,
    });
    if (error) {
      toast.error(authErrorMessage(error));
      return;
    }
    toast.success(`Removed ${member.name}`);
  }, [member.memberId, member.name, workspace.id]);

  const leave = useCallback(async () => {
    const { error } = await authClient.organization.leave({
      organizationId: workspace.id,
    });
    if (error) {
      toast.error(authErrorMessage(error));
      return;
    }
    toast.success(`You left ${workspace.name}`);
  }, [workspace.id, workspace.name]);

  let rolePill = (
    <span className="text-fg-2 inline-flex h-6.5 items-center px-[7px] text-sm">
      {roleLabel(member.role)}
    </span>
  );
  if (isOwner && !canEditThis) {
    rolePill = (
      <span className="text-fg-2 inline-flex h-6.5 items-center gap-1.5 px-[7px] text-sm">
        <Icon className="text-amber size-[13px]" icon={CrownIcon} />
        Owner
      </span>
    );
  } else if (canEditThis) {
    rolePill = (
      <RolePicker
        member={member}
        organizationId={workspace.id}
        roleOptions={roleOptions}
      />
    );
  }

  // Guests have no profile (ownership is null); members edit their own.
  const canEditOwnership =
    member.ownership !== null && (canManage || member.isViewer);
  const hasMenu = canEditThis || canLeave || canEditOwnership;
  const editOwnership = useCallback(
    () => onEditOwnership(member.userId),
    [member.userId, onEditOwnership]
  );

  return (
    <li className="group/member border-divider hover:bg-surface-2 flex min-h-[52px] items-center gap-2.5 border-t px-3.5 py-2 first:border-t-0">
      <UserAvatar image={member.image} name={member.name} size={26} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-base font-medium">
          {member.name || member.email}
          {member.isViewer ? (
            <span className="text-fg-3 font-normal"> (you)</span>
          ) : null}
        </div>
        <div className="text-fg-3 truncate text-xs">
          {member.email} · joined{" "}
          {format.date(member.createdAt, { withYear: true })}
        </div>
        {member.ownership ? <MemberMeta ownership={member.ownership} /> : null}
        {spend ? (
          <div className="text-fg-3 mt-0.5 text-xs sm:hidden">
            {formatUsd(spend.costUsd)} this month
          </div>
        ) : null}
      </div>
      <UsageCell spend={spend} />
      <div className="flex min-w-[132px] justify-end max-sm:min-w-0">
        {rolePill}
      </div>
      {hasMenu ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={`Options for ${member.name}`}
              className="opacity-60 group-hover/member:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
              size="icon-sm"
              variant="ghost"
            >
              <Icon icon={MoreHorizontalIcon} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              {canEditOwnership ? (
                <DropdownMenuItem onSelect={editOwnership}>
                  Edit ownership
                </DropdownMenuItem>
              ) : null}
              {canLeave ? (
                <DropdownMenuItem onSelect={leave} variant="destructive">
                  Leave workspace
                </DropdownMenuItem>
              ) : null}
              {canEditThis ? (
                <DropdownMenuItem onSelect={remove} variant="destructive">
                  Remove from workspace
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="size-6.5" />
      )}
    </li>
  );
};

const InviteRow = ({
  invitation,
  organizationId,
}: {
  invitation: Invitation;
  organizationId: string;
}) => {
  const [pending, setPending] = useState<"resend" | "cancel" | null>(null);
  const resend = useCallback(async () => {
    setPending("resend");
    const { error } = await authClient.organization.inviteMember({
      email: invitation.email,
      role: invitation.role as "owner",
      organizationId,
      resend: true,
    });
    setPending(null);
    if (error) {
      toast.error(authErrorMessage(error));
      return;
    }
    toast.success(`Invitation re-sent to ${invitation.email}`);
  }, [invitation.email, invitation.role, organizationId]);
  const cancel = useCallback(async () => {
    setPending("cancel");
    const { error } = await authClient.organization.cancelInvitation({
      invitationId: invitation.id,
    });
    setPending(null);
    if (error) {
      toast.error(authErrorMessage(error));
      return;
    }
    toast.success(`Cancelled the invitation for ${invitation.email}`);
  }, [invitation.email, invitation.id]);
  const expired = invitation.expiresAt <= Date.now();

  return (
    <li className="border-divider flex min-h-[52px] flex-wrap items-center gap-2.5 border-t px-3.5 py-2 first:border-t-0">
      <span className="border-border-strong text-fg-4 grid size-[26px] place-items-center rounded-full border-[1.3px] border-dashed">
        <Icon className="size-3" icon={Mail01Icon} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-base font-medium">{invitation.email}</div>
        <div className="text-fg-3 truncate text-xs">
          {roleLabel(invitation.role)} · invited by {invitation.inviterName} ·{" "}
          {expiryText(invitation.expiresAt)}
        </div>
      </div>
      {/* Below 640px the actions wrap under the email, aligned to its text. */}
      <div className="flex items-center gap-2 max-sm:basis-full max-sm:pl-9">
        <Badge variant="amber">{expired ? "Expired" : "Invited"}</Badge>
        <Button
          disabled={pending !== null}
          onClick={resend}
          size="sm"
          variant="secondary"
        >
          {pending === "resend" ? "Sending…" : "Resend"}
        </Button>
        <Button
          disabled={pending !== null}
          onClick={cancel}
          size="sm"
          variant="ghost"
        >
          Cancel
        </Button>
      </div>
    </li>
  );
};

function MembersPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { workspace } = useActiveWorkspace();
  const { data } = useQuery(membersQuery);
  const roleOptions = useRoleOptions(workspace);
  const month = useCurrentMonth();
  const { data: spendRows } = useQuery(workspaceSpendQuery(month));
  const spendByUser = useMemo(() => totalsByUser(spendRows ?? []), [spendRows]);
  const [ownershipUserId, setOwnershipUserId] = useState<string | null>(null);
  const [ownershipOpen, setOwnershipOpen] = useState(false);
  const editOwnership = useCallback((userId: string) => {
    setOwnershipUserId(userId);
    setOwnershipOpen(true);
  }, []);
  const [inviteOpen, setInviteOpen] = useState(false);
  const open = inviteOpen || search.invite === true;
  const setOpen = useCallback(
    (next: boolean) => {
      setInviteOpen(next);
      if (!next && search.invite) {
        navigate({ search: {}, replace: true });
      }
    },
    [navigate, search.invite]
  );
  const openInvite = useCallback(() => setInviteOpen(true), []);

  if (!(workspace && data)) {
    return (
      <SettingsPage
        description="People with access to this workspace."
        title="Members"
      >
        <Skeleton className="h-40 w-full" />
      </SettingsPage>
    );
  }

  const canInvite = workspace.capabilities.includes("member:invite");
  const canManage = workspace.capabilities.includes("member:manage");
  const viewerIsOwner = parseRoleList(workspace.role).includes(OWNER_ROLE);
  const count = data.members.length;
  const inviteRoleOptions = roleOptions.filter(
    (option) => option.value !== OWNER_ROLE || viewerIsOwner
  );

  return (
    <SettingsPage
      actions={
        canInvite ? (
          <Button onClick={openInvite}>
            <Icon icon={UserAdd01Icon} />
            Invite member
          </Button>
        ) : null
      }
      description={`${count} ${count === 1 ? "person has" : "people have"} access to ${workspace.name}.`}
      title="Members"
    >
      <SettingsSection title="People">
        <SettingsPanel>
          <div className="text-fg-3 border-divider flex items-center gap-2.5 border-b px-3.5 py-1.5 text-xs max-sm:hidden">
            <span className="flex-1">Person</span>
            <span
              className="w-[128px] text-right"
              title="This month. Cost the harness reports for runs; not money charged for subscription logins."
            >
              {USAGE_LABEL}
            </span>
            <span aria-hidden="true" className="w-[178px] shrink-0" />
          </div>
          <ul>
            {data.members.map((member) => (
              <MemberRow
                canManage={canManage}
                key={member.memberId}
                member={member}
                onEditOwnership={editOwnership}
                roleOptions={roleOptions}
                spend={spendByUser.get(member.userId)}
                viewerIsOwner={viewerIsOwner}
                workspace={workspace}
              />
            ))}
          </ul>
        </SettingsPanel>
      </SettingsSection>

      {data.invitations ? (
        <SettingsSection
          description="Invites expire after 7 days. Resending extends them."
          title={`Pending invites (${data.invitations.length})`}
        >
          {data.invitations.length > 0 ? (
            <SettingsPanel>
              <ul>
                {data.invitations.map((invitation) => (
                  <InviteRow
                    invitation={invitation}
                    key={invitation.id}
                    organizationId={workspace.id}
                  />
                ))}
              </ul>
            </SettingsPanel>
          ) : (
            <p className="text-fg-3 mt-3 text-sm">No pending invites.</p>
          )}
        </SettingsSection>
      ) : null}

      <OwnershipSheet
        onOpenChange={setOwnershipOpen}
        open={ownershipOpen}
        userId={ownershipUserId ?? undefined}
      />

      {canInvite ? (
        <InviteDialog
          onOpenChange={setOpen}
          open={open}
          organizationId={workspace.id}
          roleOptions={inviteRoleOptions}
          workspaceName={workspace.name}
        />
      ) : null}
    </SettingsPage>
  );
}
