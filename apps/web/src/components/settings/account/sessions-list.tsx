import {
  Alert02Icon,
  ComputerIcon,
  SmartPhone01Icon,
  Tablet01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { useFormatDate } from "#/lib/format-date.ts";
import type { DeviceKind } from "#/lib/user-agent.ts";
import { parseUserAgent } from "#/lib/user-agent.ts";

export const SESSIONS_QUERY_KEY = ["auth", "sessions"] as const;

interface SessionItem {
  createdAt: Date;
  id: string;
  ipAddress?: string | null;
  isCurrent: boolean;
  token: string;
  updatedAt: Date;
  userAgent?: string | null;
}

const STALE_TIME_MS = 30_000;

// Better Auth listSessions. Runs in the browser only (the auth client talks to
// the same-origin /api/auth proxy); useQuery doesn't fetch during SSR.
const fetchSessions = async (currentId: string | undefined) => {
  const { data, error } = await authClient.listSessions();
  if (error) {
    throw new Error(authErrorMessage(error));
  }
  return data
    .map(
      (session): SessionItem => ({
        id: session.id,
        token: session.token,
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
        createdAt: new Date(session.createdAt),
        updatedAt: new Date(session.updatedAt),
        isCurrent: session.id === currentId,
      })
    )
    .sort(
      (a, b) =>
        Number(b.isCurrent) - Number(a.isCurrent) ||
        b.updatedAt.getTime() - a.updatedAt.getTime()
    );
};

/**
 * Sessions of the signed-in user. The current session id ("This device")
 * comes from Better Auth's session store, which ConvexBetterAuthProvider
 * already keeps loaded, and is part of the key: changing the password with
 * "sign out other sessions" rotates it, which refetches the list.
 */
export const useSessions = () => {
  const { data: current } = authClient.useSession();
  const currentId = current?.session.id;
  return useQuery({
    queryKey: [...SESSIONS_QUERY_KEY, currentId ?? null],
    queryFn: () => fetchSessions(currentId),
    enabled: Boolean(currentId),
    staleTime: STALE_TIME_MS,
  });
};

const deviceIcon: Record<DeviceKind, AppIcon> = {
  desktop: ComputerIcon,
  mobile: SmartPhone01Icon,
  tablet: Tablet01Icon,
};

const relativeFormat = new Intl.RelativeTimeFormat(undefined, {
  numeric: "auto",
});
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const timeAgo = (date: Date) => {
  const diff = date.getTime() - Date.now();
  const abs = Math.abs(diff);
  if (abs < MINUTE) {
    return "just now";
  }
  if (abs < HOUR) {
    return relativeFormat.format(Math.round(diff / MINUTE), "minute");
  }
  if (abs < DAY) {
    return relativeFormat.format(Math.round(diff / HOUR), "hour");
  }
  return relativeFormat.format(Math.round(diff / DAY), "day");
};

interface SessionRowProps {
  onRevoke: (session: SessionItem) => void;
  revoking: boolean;
  session: SessionItem;
}

const SessionRow = ({ session, onRevoke, revoking }: SessionRowProps) => {
  const { browser, os, device } = parseUserAgent(session.userAgent);
  const format = useFormatDate();
  const handleRevoke = useCallback(
    () => onRevoke(session),
    [onRevoke, session]
  );
  const meta = [
    session.ipAddress,
    `Signed in ${format.dateTime(session.createdAt.getTime(), { withYear: true })}`,
    session.isCurrent ? null : `Last active ${timeAgo(session.updatedAt)}`,
  ].filter(Boolean);

  return (
    <li className="border-divider flex items-center gap-3 border-b py-3 last:border-b-0">
      <span className="bg-surface-2 text-fg-2 grid size-8 shrink-0 place-items-center rounded-lg">
        <Icon className="size-4" icon={deviceIcon[device]} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-base font-[450]">
            {browser} on {os}
          </span>
          {session.isCurrent ? (
            <Badge variant="green">This device</Badge>
          ) : null}
        </div>
        <div className="text-fg-3 mt-0.5 truncate text-xs tabular-nums">
          {meta.join(" · ")}
        </div>
      </div>
      {session.isCurrent ? null : (
        <Button
          disabled={revoking}
          onClick={handleRevoke}
          size="sm"
          variant="ghost"
        >
          {revoking ? "Signing out…" : "Sign out"}
        </Button>
      )}
    </li>
  );
};

const SessionsSkeleton = () => (
  <ul aria-busy="true" aria-label="Loading sessions">
    {[0, 1].map((key) => (
      <li
        className="border-divider flex items-center gap-3 border-b py-3 last:border-b-0"
        key={key}
      >
        <Skeleton className="size-8 rounded-lg" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3.5 w-40" />
          <Skeleton className="rounded-pill h-3 w-64 max-w-full" />
        </div>
      </li>
    ))}
  </ul>
);

/** Active sessions (Better Auth listSessions) with per-session revoke. */
export const SessionsList = () => {
  const queryClient = useQueryClient();
  const { data: sessions, error, isPending, refetch } = useSessions();
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const handleRevoke = useCallback(
    async (session: SessionItem) => {
      setRevokingId(session.id);
      const { error: revokeError } = await authClient.revokeSession({
        token: session.token,
      });
      setRevokingId(null);
      if (revokeError) {
        toast.error(authErrorMessage(revokeError));
        return;
      }
      await queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
      toast.success("Session signed out");
    },
    [queryClient]
  );
  const handleRetry = useCallback(() => refetch(), [refetch]);

  if (isPending) {
    return <SessionsSkeleton />;
  }
  if (error) {
    return (
      <div className="flex items-center gap-2.5 py-3.5 text-sm">
        <Icon className="text-red size-3.5" icon={Alert02Icon} />
        <span className="text-fg-2">Couldn't load your sessions.</span>
        <Button onClick={handleRetry} size="sm" variant="secondary">
          Retry
        </Button>
      </div>
    );
  }
  return (
    <ul>
      {sessions.map((session) => (
        <SessionRow
          key={session.id}
          onRevoke={handleRevoke}
          revoking={revokingId === session.id}
          session={session}
        />
      ))}
    </ul>
  );
};

/** "Sign out other sessions" (Better Auth revokeOtherSessions). */
export const RevokeOtherSessionsButton = () => {
  const queryClient = useQueryClient();
  const { data: sessions } = useSessions();
  const [pending, setPending] = useState(false);
  const otherCount = sessions?.filter((s) => !s.isCurrent).length ?? 0;

  const handleClick = useCallback(async () => {
    setPending(true);
    const { error } = await authClient.revokeOtherSessions();
    setPending(false);
    if (error) {
      toast.error(authErrorMessage(error));
      return;
    }
    await queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
    toast.success("Signed out of all other sessions");
  }, [queryClient]);

  return (
    <Button
      disabled={pending || otherCount === 0}
      onClick={handleClick}
      size="sm"
      variant="secondary"
    >
      {pending ? "Signing out…" : "Sign out others"}
    </Button>
  );
};
