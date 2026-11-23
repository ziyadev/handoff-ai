import { Key01Icon, Link04Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { useFormatDate } from "#/lib/format-date.ts";

const PROVIDER_LABELS: Record<string, string> = {
  credential: "Email and password",
};

const fetchAccounts = async () => {
  const { data, error } = await authClient.listAccounts();
  if (error) {
    throw new Error(authErrorMessage(error));
  }
  return data.map((account) => ({
    id: account.id,
    providerId: account.providerId,
    createdAt: new Date(account.createdAt),
  }));
};

/** Sign-in methods linked to the user (Better Auth listAccounts). */
export const LinkedAccounts = () => {
  const format = useFormatDate();
  const {
    data: accounts,
    isPending,
    error,
  } = useQuery({
    queryKey: ["auth", "accounts"],
    queryFn: fetchAccounts,
    staleTime: 60_000,
  });

  if (isPending) {
    return <Skeleton className="rounded-pill my-3 h-8 w-64" />;
  }
  if (error) {
    return (
      <p className="text-fg-2 py-3.5 text-sm">
        Couldn't load your sign-in methods.
      </p>
    );
  }
  return (
    <ul>
      {accounts.map((account) => {
        const icon =
          account.providerId === "credential" ? Key01Icon : Link04Icon;
        return (
          <li
            className="border-divider flex items-center gap-3 border-b py-3 last:border-b-0"
            key={account.id}
          >
            <span className="bg-surface-2 text-fg-2 grid size-8 shrink-0 place-items-center rounded-lg">
              <Icon className="size-4" icon={icon} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-base font-[450]">
                {PROVIDER_LABELS[account.providerId] ?? account.providerId}
              </div>
              <div className="text-fg-3 mt-0.5 text-xs tabular-nums">
                Added{" "}
                {format.date(account.createdAt.getTime(), { withYear: true })}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
};
