import {
  ChromeIcon,
  Download04Icon,
  LinkSquare02Icon,
} from "@hugeicons/core-free-icons";
import { useCallback } from "react";
import { ConnectionSection } from "#/components/connections/connection-list.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { BrowserStatus } from "#/lib/browser.ts";
import { useBrowserActions, useBrowserStatus } from "#/lib/browser.ts";

// Settings > Connections > Web browser (desktop app, docs/browser.md):
// which browser agents use right now. There is nothing to choose: Handoff
// uses the person's own Chrome when it allows it, and its own window
// otherwise (opened here to log into sites once; Chromium is downloaded on
// the first need when the computer has no Chrome or Edge).

const Dot = () => (
  <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
);

const StatusBadge = ({ status }: { status: BrowserStatus | undefined }) => {
  if (!status) {
    return <Badge>Checking…</Badge>;
  }
  if (status.installing) {
    return (
      <Badge variant="blue">
        <Spinner className="size-2.5 border-[1.5px]" />
        Installing…
      </Badge>
    );
  }
  if (!status.available) {
    return <Badge variant="amber">Starting…</Badge>;
  }
  if (status.yours) {
    return (
      <Badge variant="green">
        <Dot />
        Your {status.yours}
      </Badge>
    );
  }
  return status.running ? (
    <Badge variant="green">
      <Dot />
      Open
    </Badge>
  ) : (
    <Badge>
      <Dot />
      Ready
    </Badge>
  );
};

const metaOf = (status: BrowserStatus | undefined): string => {
  if (!status?.available) {
    return "Opens when an agent first needs it.";
  }
  if (status.yours) {
    return `Agents use your ${status.yours}, with your logins.`;
  }
  if (!status.browserName) {
    return "No Chrome or Edge here: Handoff downloads Chromium the first time an agent needs a browser.";
  }
  return status.running
    ? `${status.browserName} · open now. Logins you make here stay.`
    : `${status.browserName} · opens when an agent needs it. Logins you make here stay.`;
};

export const BrowserSection = ({ canManage }: { canManage: boolean }) => {
  const { data: status } = useBrowserStatus();
  const { install, open, pending } = useBrowserActions();
  const openWindow = useCallback(() => {
    open().catch(() => undefined);
  }, [open]);
  const installChromium = useCallback(() => {
    install().catch(() => undefined);
  }, [install]);
  const needsInstall =
    status?.available === true &&
    status.browserName === null &&
    status.yours === null;
  const action = needsInstall ? (
    <Button
      disabled={!canManage || pending !== undefined || status?.installing}
      onClick={installChromium}
      size="sm"
      variant="secondary"
    >
      <Icon icon={Download04Icon} />
      Download now
    </Button>
  ) : (
    <Button
      disabled={pending !== undefined || Boolean(status?.yours)}
      onClick={openWindow}
      size="sm"
      variant="secondary"
    >
      {pending === "open" ? (
        <Spinner className="size-3 border-[1.5px]" />
      ) : (
        <Icon icon={LinkSquare02Icon} />
      )}
      Open browser
    </Button>
  );
  return (
    <ConnectionSection
      description="Every agent can open sites, read pages, fill in forms and take screenshots when a task needs it, in a browser you can watch. Before anything on your “Ask me first” list, like paying or posting, it asks you."
      id="browser"
      title="Web browser"
    >
      <div className="bg-card overflow-hidden rounded-xl border">
        <div className="flex min-h-14 flex-wrap items-center gap-3 px-3.5 py-2">
          <span className="bg-surface-2 text-fg-2 flex size-8 shrink-0 items-center justify-center rounded-lg border">
            <Icon icon={ChromeIcon} />
          </span>
          <span className="flex min-w-0 flex-1 basis-48 flex-col">
            <span className="flex items-center gap-2 text-base font-medium">
              {status?.yours ? "Your browser" : "Handoff browser"}
              <StatusBadge status={status} />
            </span>
            <span className="text-fg-3 text-sm">{metaOf(status)}</span>
          </span>
          {action}
        </div>
        {status?.error ? (
          <p
            className="text-red border-divider border-t px-3.5 py-2.5 text-sm"
            role="status"
          >
            {status.error}
          </p>
        ) : null}
      </div>
    </ConnectionSection>
  );
};
