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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import type { BrowserMode, BrowserStatus } from "#/lib/browser.ts";
import {
  BROWSER_MODE_OPTIONS,
  useBrowserActions,
  useBrowserStatus,
} from "#/lib/browser.ts";

// Settings > Connections > Web browser (desktop app, docs/browser.md): the
// Chrome window agents that may browse use. The user opens it to log into
// sites once (the profile keeps the logins), sees which browser it is, and
// picks which browser agents drive.

const isMode = (value: string): value is BrowserMode =>
  BROWSER_MODE_OPTIONS.some((option) => option.value === value);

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
  if (status.mode === "my-chrome") {
    return (
      <Badge variant="blue">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
        Your Chrome
      </Badge>
    );
  }
  if (!status.browserName) {
    return <Badge variant="amber">No browser</Badge>;
  }
  return status.running ? (
    <Badge variant="green">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      Open
    </Badge>
  ) : (
    <Badge>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      Ready
    </Badge>
  );
};

const metaOf = (status: BrowserStatus | undefined): string => {
  if (!status?.available) {
    return "Opens when an agent first needs it.";
  }
  if (status.mode === "my-chrome") {
    return "Agents use your everyday Chrome (remote debugging).";
  }
  if (!status.browserName) {
    return "No Chrome or Edge on this computer. Install Chromium to use the browser.";
  }
  return status.running
    ? `${status.browserName} · open now. Your logins stay in this window.`
    : `${status.browserName} · opens when an agent needs it.`;
};

export const BrowserSection = ({ canManage }: { canManage: boolean }) => {
  const { data: status } = useBrowserStatus();
  const { install, open, pending, setMode } = useBrowserActions();
  const openWindow = useCallback(() => {
    open().catch(() => undefined);
  }, [open]);
  const installChromium = useCallback(() => {
    install().catch(() => undefined);
  }, [install]);
  const changeMode = useCallback(
    (value: string) => {
      if (isMode(value)) {
        setMode(value).catch(() => undefined);
      }
    },
    [setMode]
  );
  const mode = status?.mode ?? "handoff";
  const option =
    BROWSER_MODE_OPTIONS.find((item) => item.value === mode) ??
    BROWSER_MODE_OPTIONS[0];
  const needsInstall =
    status?.available === true &&
    status.browserName === null &&
    mode !== "my-chrome";
  const openButton = needsInstall ? (
    <Button
      disabled={!canManage || pending !== undefined || status?.installing}
      onClick={installChromium}
      size="sm"
    >
      <Icon icon={Download04Icon} />
      Install Chromium
    </Button>
  ) : (
    <Button
      disabled={pending !== undefined || mode === "my-chrome"}
      onClick={openWindow}
      size="sm"
      variant="secondary"
    >
      {pending === "open" ? (
        <Spinner className="size-3 border-[1.5px]" />
      ) : (
        <Icon icon={LinkSquare02Icon} />
      )}
      Open Handoff browser
    </Button>
  );
  return (
    <ConnectionSection
      description="Agents you allow can open sites, read pages, fill in forms and take screenshots in a browser window you can watch. They ask you first before sending, posting or buying anything."
      id="browser"
      title="Web browser"
    >
      <div className="bg-card divide-divider divide-y overflow-hidden rounded-xl border">
        <div className="flex min-h-14 flex-wrap items-center gap-3 px-3.5 py-2">
          <span className="bg-surface-2 text-fg-2 flex size-8 shrink-0 items-center justify-center rounded-lg border">
            <Icon icon={ChromeIcon} />
          </span>
          <span className="flex min-w-0 flex-1 basis-48 flex-col">
            <span className="flex items-center gap-2 text-base font-medium">
              Handoff browser
              <StatusBadge status={status} />
            </span>
            <span className="text-fg-3 text-sm">{metaOf(status)}</span>
          </span>
          {openButton}
        </div>
        <div className="flex flex-col gap-2 px-3.5 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium" id="browser-mode-label">
              Agents use
            </span>
            <Select
              disabled={!canManage || pending !== undefined}
              onValueChange={changeMode}
              value={mode}
            >
              <SelectTrigger
                aria-labelledby="browser-mode-label"
                className="w-auto min-w-64"
                size="sm"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BROWSER_MODE_OPTIONS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="text-fg-3 text-sm">{option?.detail}</p>
          {status?.error ? (
            <p className="text-red text-sm" role="status">
              {status.error}
            </p>
          ) : null}
        </div>
      </div>
    </ConnectionSection>
  );
};
