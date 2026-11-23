import { api } from "@handoff/backend/convex/_generated/api";
import { Add01Icon, LinkSquare02Icon } from "@hugeicons/core-free-icons";
import { useMutation } from "convex/react";
import type { MouseEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { AccountAvatar } from "#/components/repositories/repo-parts.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "#/components/ui/alert-dialog.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useSkipConfirm } from "#/lib/confirm-delete.ts";
import type { GithubInstallation } from "#/lib/repositories.ts";
import { errorMessage } from "#/lib/repositories.ts";

/** 11px uppercase group eyebrow with an optional count (as on Harnesses). */
export const SectionEyebrow = ({
  title,
  count,
}: {
  count?: number;
  title: string;
}) => (
  <h2 className="text-fg-3 text-2xs mb-2.5 flex items-center gap-2 font-semibold tracking-[0.06em] uppercase">
    {title}
    {count === undefined ? null : <span className="tabular-nums">{count}</span>}
  </h2>
);

const DisconnectButton = ({
  installation,
}: {
  installation: GithubInstallation;
}) => {
  const disconnect = useMutation(api.repositories.disconnectInstallation);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const confirm = useCallback(
    async (event?: MouseEvent<HTMLButtonElement>) => {
      event?.preventDefault();
      setPending(true);
      try {
        await disconnect({ installationId: installation._id });
        toast.success(`Disconnected ${installation.accountLogin}`);
        setOpen(false);
      } catch (error) {
        toast.error(
          errorMessage(error, "Couldn't disconnect the account. Try again.")
        );
      } finally {
        setPending(false);
      }
    },
    [disconnect, installation]
  );
  const skipConfirm = useSkipConfirm(confirm);
  return (
    <AlertDialog onOpenChange={setOpen} open={open}>
      <AlertDialogTrigger asChild onClick={skipConfirm}>
        <Button size="sm" variant="destructive-ghost">
          Disconnect
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Disconnect {installation.accountLogin}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            Its repositories are removed from this workspace and agents can no
            longer work in them. The Handoff app stays installed on GitHub;{" "}
            <a
              className="text-primary underline-offset-3 hover:underline"
              href={installation.manageUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              uninstall it on GitHub
            </a>{" "}
            to revoke its access completely.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={confirm}>
            {pending ? <Spinner /> : null}
            {pending ? "Disconnecting…" : "Disconnect"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const AccountRow = ({
  installation,
  canManage,
}: {
  canManage: boolean;
  installation: GithubInstallation;
}) => {
  const isOrg = installation.accountType === "Organization";
  const access =
    installation.repositorySelection === "all"
      ? "All repositories"
      : "Selected repositories";
  return (
    <li className="border-divider flex min-h-[52px] flex-wrap items-center gap-x-2.5 gap-y-2 border-t px-3.5 py-2 first:border-t-0">
      <AccountAvatar
        avatarUrl={installation.accountAvatarUrl}
        isOrg={isOrg}
        login={installation.accountLogin}
        size={26}
      />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 truncate text-sm font-medium">
          {installation.accountLogin}
          {installation.suspended ? (
            <Badge variant="amber">Suspended</Badge>
          ) : null}
        </p>
        <p className="text-fg-3 text-xs">
          {isOrg ? "Organization" : "Personal account"} · {access}
        </p>
      </div>
      {canManage ? (
        <div className="flex items-center gap-1.5 max-sm:w-full max-sm:pl-9">
          <Button asChild size="sm" variant="ghost">
            <a
              href={installation.manageUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              Configure on GitHub
              <Icon icon={LinkSquare02Icon} />
            </a>
          </Button>
          <DisconnectButton installation={installation} />
        </div>
      ) : null}
    </li>
  );
};

/** Connected GitHub App installations (DESIGN.md 10.3 panel list). */
export const GithubAccounts = ({
  installations,
  canManage,
  onConnect,
  connecting,
}: {
  canManage: boolean;
  connecting: boolean;
  installations: GithubInstallation[];
  onConnect: () => void;
}) => (
  <section className="mt-8">
    <div className="flex items-start gap-2">
      <SectionEyebrow count={installations.length} title="GitHub accounts" />
      {canManage ? (
        <Button
          className="-mt-1.5 ml-auto"
          disabled={connecting}
          onClick={onConnect}
          size="sm"
          variant="ghost"
        >
          {connecting ? <Spinner /> : <Icon icon={Add01Icon} />}
          Connect another account
        </Button>
      ) : null}
    </div>
    <ul className="bg-card overflow-hidden rounded-xl border">
      {installations.map((installation) => (
        <AccountRow
          canManage={canManage}
          installation={installation}
          key={installation._id}
        />
      ))}
    </ul>
  </section>
);

export const GithubAccountsSkeleton = () => (
  <section className="mt-8">
    <Skeleton className="rounded-pill mb-2.5 h-3 w-28" />
    <div className="bg-card flex min-h-[52px] items-center gap-2.5 rounded-xl border px-3.5">
      <Skeleton className="size-[26px] rounded-md" />
      <div className="flex flex-col gap-1.5">
        <Skeleton className="rounded-pill h-3.5 w-28" />
        <Skeleton className="rounded-pill h-3 w-44" />
      </div>
    </div>
  </section>
);
