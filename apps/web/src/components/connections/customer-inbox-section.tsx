import { api } from "@handoff/backend/convex/_generated/api";
import {
  Add01Icon,
  MoreHorizontalIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useAction, useMutation } from "convex/react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { ConnectionSection } from "#/components/connections/connection-list.tsx";
import type { WebhookSetup } from "#/components/connections/customer-connect-dialog.tsx";
import {
  CustomerConnectDialog,
  WebhookSteps,
} from "#/components/connections/customer-connect-dialog.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { CustomerConnection } from "#/lib/customer-inbox.ts";
import {
  connectionStatusLine,
  customerConnectionsQuery,
  PROVIDER_ICON,
  PROVIDER_LABEL,
} from "#/lib/customer-inbox.ts";
import { errorMessage } from "#/lib/repositories.ts";

// Settings > Apps & folders > Customer messages (docs/inbox-connectors.md):
// the Gmail, WhatsApp Business and Instagram accounts agents answer. Each
// row says whether it works and whether agents draft replies by themselves;
// sending always waits for a person's yes on that exact reply.

const STATUS_VARIANT: Record<
  CustomerConnection["status"],
  "amber" | "default" | "green" | "red"
> = {
  active: "green",
  connecting: "default",
  "auth-expired": "amber",
  error: "red",
};

const metaOf = (connection: CustomerConnection): string => {
  const label = PROVIDER_LABEL[connection.provider];
  if (connection.error && connection.status !== "active") {
    return `${label} · ${connection.error}`;
  }
  const address = connection.account.address || connection.account.name;
  return `${label} · ${address}`;
};

const ConnectionActions = ({
  connection,
}: {
  connection: CustomerConnection;
}) => {
  const syncNow = useMutation(api.customerInbox.syncNow);
  const disconnect = useMutation(api.customerInbox.disconnect);
  const webhookSetup = useAction(api.customerInboxSync.webhookSetup);
  const [setup, setSetup] = useState<WebhookSetup | null>(null);
  const check = useCallback(() => {
    syncNow({ connectionId: connection.id })
      .then(() => toast.success("Checking for new messages"))
      .catch((error: unknown) =>
        toast.error(errorMessage(error, "Couldn't check now."))
      );
  }, [connection.id, syncNow]);
  const showWebhook = useCallback(() => {
    webhookSetup({ connectionId: connection.id })
      .then(setSetup)
      .catch((error: unknown) =>
        toast.error(errorMessage(error, "Couldn't load the webhook."))
      );
  }, [connection.id, webhookSetup]);
  const remove = useCallback(() => {
    disconnect({ connectionId: connection.id })
      .then(() =>
        toast.success(`Disconnected ${PROVIDER_LABEL[connection.provider]}`)
      )
      .catch((error: unknown) =>
        toast.error(errorMessage(error, "Couldn't disconnect."))
      );
  }, [connection.id, connection.provider, disconnect]);
  const closeSetup = useCallback((open: boolean) => {
    if (!open) {
      setSetup(null);
    }
  }, []);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={`More for ${connection.account.name}`}
            disabled={!connection.canManage}
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={MoreHorizontalIcon} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {connection.delivery === "poll" ? (
            <DropdownMenuItem onSelect={check}>
              <Icon icon={Refresh01Icon} />
              Check now
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={showWebhook}>
              Webhook setup
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={remove} variant="destructive">
            Disconnect
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog onOpenChange={closeSetup} open={setup !== null}>
        <DialogContent className="max-w-[min(560px,calc(100%-2rem))]">
          <DialogTitle>Point WhatsApp at Handoff</DialogTitle>
          <DialogDescription className="sr-only">
            The callback URL and verify token for your Meta app.
          </DialogDescription>
          {setup ? <WebhookSteps setup={setup} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
};

const ConnectionItem = ({ connection }: { connection: CustomerConnection }) => {
  const setAutoDraft = useMutation(api.customerInbox.setAutoDraft);
  const switchId = useId();
  const toggle = useCallback(
    (autoDraft: boolean) => {
      setAutoDraft({ connectionId: connection.id, autoDraft }).catch(
        (error: unknown) =>
          toast.error(errorMessage(error, "Couldn't change that."))
      );
    },
    [connection.id, setAutoDraft]
  );
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-3 px-3.5 py-2">
      <span className="bg-surface-2 text-fg-2 flex size-8 shrink-0 items-center justify-center rounded-lg border">
        <Icon icon={PROVIDER_ICON[connection.provider]} />
      </span>
      <span className="flex min-w-0 flex-1 basis-48 flex-col">
        <span className="truncate text-base font-medium">
          {connection.account.name}
        </span>
        <span className="text-fg-3 truncate text-sm">{metaOf(connection)}</span>
      </span>
      <Badge variant={STATUS_VARIANT[connection.status]}>
        {connectionStatusLine(connection)}
      </Badge>
      <span className="flex items-center gap-2">
        <Switch
          aria-describedby={`${switchId}-hint`}
          checked={connection.autoDraft}
          disabled={!connection.canManage}
          id={switchId}
          onCheckedChange={toggle}
        />
        <label className="text-fg-2 text-sm" htmlFor={switchId}>
          Agents draft replies
        </label>
        <span className="sr-only" id={`${switchId}-hint`}>
          Every reply still waits for your OK before it's sent.
        </span>
      </span>
      <ConnectionActions connection={connection} />
    </li>
  );
};

export const CustomerInboxSection = ({ canManage }: { canManage: boolean }) => {
  const { data: connections } = useQuery(customerConnectionsQuery);
  const isPending = connections === undefined;
  const [connecting, setConnecting] = useState(false);
  const openConnect = useCallback(() => setConnecting(true), []);
  let body = (
    <div className="bg-card text-fg-2 rounded-xl border px-3.5 py-4 text-sm">
      No accounts yet. Connect Gmail, WhatsApp Business or Instagram and agents
      draft replies to your customers for you to approve.
    </div>
  );
  if (isPending) {
    body = <Skeleton className="h-14 w-full rounded-xl" />;
  } else if (connections && connections.length > 0) {
    body = (
      <ul
        aria-label="Customer message accounts"
        className="bg-card divide-divider divide-y overflow-hidden rounded-xl border"
      >
        {connections.map((connection) => (
          <ConnectionItem connection={connection} key={connection.id} />
        ))}
      </ul>
    );
  }
  return (
    <ConnectionSection
      action={
        <Button
          disabled={!canManage}
          onClick={openConnect}
          size="sm"
          variant="secondary"
        >
          <Icon icon={Add01Icon} />
          Connect an account
        </Button>
      }
      description="Agents read what customers send you and draft replies. Nothing is sent until you approve that exact reply."
      id="customer-messages"
      title="Customer messages"
    >
      {body}
      <CustomerConnectDialog onOpenChange={setConnecting} open={connecting} />
    </ConnectionSection>
  );
};
