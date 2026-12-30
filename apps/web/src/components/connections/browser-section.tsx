import {
  ChromeIcon,
  Download04Icon,
  LinkSquare02Icon,
} from "@hugeicons/core-free-icons";
import { useCallback } from "react";
import { BrowserExtensionCard } from "#/components/connections/browser-extension-card.tsx";
import { ConnectionSection } from "#/components/connections/connection-list.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { BrowserStatus } from "#/lib/browser.ts";
import { useBrowserActions, useBrowserStatus } from "#/lib/browser.ts";

// Settings > Connections > Web browser (desktop app, docs/browser.md):
// which browser agents use right now. The person's own browser once they
// connect it with Handoff's extension (BrowserExtensionCard); else their
// Chrome when it allows remote debugging; else Handoff's own window (opened
// here to log into sites once; Chromium is downloaded on the first need
// when the computer has no Chrome or Edge).

const Dot = () => (
  <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
);

/** Ready (open, or the person's own Chrome), or not open yet. */
const isReady = (status: BrowserStatus | undefined): boolean =>
  Boolean(status?.yours) || status?.running === true;

const StatusBadge = ({ status }: { status: BrowserStatus | undefined }) => {
  if (!status?.available) {
    return <Badge>Checking…</Badge>;
  }
  if (status.installing) {
    return (
      <Badge variant="blue">
        <Spinner className="size-2.5 border-[1.5px]" />
        Getting it ready…
      </Badge>
    );
  }
  return isReady(status) ? (
    <Badge variant="green">
      <Dot />
      Ready
    </Badge>
  ) : (
    <Badge>
      <Dot />
      Not open
    </Badge>
  );
};

/** One plain line: can agents use it now, and what happens otherwise. */
const metaOf = (status: BrowserStatus | undefined): string => {
  if (!status?.available) {
    return "Checking the browser on this computer…";
  }
  if (status.installing) {
    return "Downloading a browser for agents. This happens once.";
  }
  if (status.extension.connected) {
    return "Used when your browser isn't connected.";
  }
  if (status.yours) {
    return `Ready: agents can use your ${status.yours}, where you're already signed in.`;
  }
  if (status.running) {
    return "Ready: agents can use this browser. Sites you sign in to there stay signed in.";
  }
  return "Not open: opens by itself when an agent needs it. Open it now to sign in to sites.";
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
      description="Agents can open websites, read them, fill in forms and take screenshots, in a browser you can watch. Before paying, posting or sending anything there, they ask you first."
      id="browser"
      title="Web browser"
    >
      <div className="flex flex-col gap-3">
        <BrowserExtensionCard canManage={canManage} status={status} />
        <div className="bg-card overflow-hidden rounded-xl border">
          <div className="flex min-h-14 flex-wrap items-center gap-3 px-3.5 py-2">
            <span className="bg-surface-2 text-fg-2 flex size-8 shrink-0 items-center justify-center rounded-lg border">
              <Icon icon={ChromeIcon} />
            </span>
            <span className="flex min-w-0 flex-1 basis-48 flex-col">
              <span className="flex items-center gap-2 text-base font-medium">
                {status?.yours && !status.extension.connected
                  ? "Your browser"
                  : "Handoff browser"}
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
      </div>
    </ConnectionSection>
  );
};
