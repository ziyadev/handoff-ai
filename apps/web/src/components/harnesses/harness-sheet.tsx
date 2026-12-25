import {
  Brain02Icon,
  Cancel01Icon,
  CubeIcon,
  GitPullRequestIcon,
  Globe02Icon,
  LaptopIcon,
  LinkSquare02Icon,
  Plug01Icon,
  Pulse01Icon,
  SecurityCheckIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { useCallback, useState } from "react";
import { ProviderIcon } from "#/components/brand-icons/brand-icon.tsx";
import { ConnectFlow } from "#/components/harnesses/connect-flow.tsx";
import { ConnectedPanel } from "#/components/harnesses/connected-panel.tsx";
import { useConnector } from "#/components/harnesses/connector.ts";
import {
  HarnessLogo,
  HarnessStatusBadge,
  HarnessTile,
  RuntimePill,
} from "#/components/harnesses/harness-badges.tsx";
import { HarnessGallery } from "#/components/harnesses/harness-gallery.tsx";
import {
  AuthMethodIcon,
  SheetSection,
} from "#/components/harnesses/harness-ui.tsx";
import { HostLoginPanel } from "#/components/harnesses/host-login-panel.tsx";
import { ReplaceConnectionDialog } from "#/components/harnesses/replace-connection-dialog.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { featureInfo } from "#/lib/harness-catalog.ts";
import type {
  HarnessConnection,
  HarnessFeatureId,
  HarnessWithConnection,
} from "#/lib/harness-types.ts";
import { useHarness } from "#/lib/harnesses.ts";
import { useCan } from "#/lib/workspace.ts";

const featureIcon: Record<HarnessFeatureId, AppIcon> = {
  sandbox: CubeIcon,
  "pull-requests": GitPullRequestIcon,
  "streaming-logs": Pulse01Icon,
  "local-files": LaptopIcon,
  mcp: Plug01Icon,
  "web-search": Globe02Icon,
  reasoning: Brain02Icon,
};

const stagger = (index: number) => ({ animationDelay: `${index * 40}ms` });

const isConnected = (
  harness: HarnessWithConnection
): harness is HarnessWithConnection & { connection: HarnessConnection } =>
  harness.connection !== null;

const HeroActions = ({
  canManage,
  harness,
  onConnect,
}: {
  canManage: boolean;
  harness: HarnessWithConnection;
  onConnect: () => void;
}) => {
  const docs = (
    <Button asChild variant="secondary">
      <a href={harness.docsUrl} rel="noopener noreferrer" target="_blank">
        Docs
        <Icon icon={LinkSquare02Icon} />
      </a>
    </Button>
  );
  if (harness.status === "coming-soon") {
    return (
      <div className="flex flex-wrap gap-2">
        <Button disabled>Coming soon</Button>
        {docs}
      </div>
    );
  }
  // Desktop: the login is on this computer (HostLoginPanel), nothing to connect.
  if (harness.connection || IS_DESKTOP) {
    return <div className="flex flex-wrap gap-2">{docs}</div>;
  }
  if (!canManage) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {docs}
        <p className="text-fg-2 text-sm">
          Ask an admin to connect {harness.name}.
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={onConnect}>Connect {harness.name}</Button>
      {docs}
    </div>
  );
};

/** The workspace's connection; on the desktop app, the computer's login. */
const ConnectionPanel = ({
  harness,
  onConnect,
}: {
  harness: HarnessWithConnection;
  onConnect: () => void;
}) => {
  if (IS_DESKTOP && harness.status !== "coming-soon") {
    return (
      <div className="animate-rise-in" style={stagger(1)}>
        <HostLoginPanel harness={harness} />
      </div>
    );
  }
  if (!isConnected(harness)) {
    return null;
  }
  return (
    <div className="animate-rise-in" style={stagger(1)}>
      <ConnectedPanel harness={harness} onReconnect={onConnect} />
    </div>
  );
};

const HarnessDetail = ({
  canManage,
  harness,
  onConnect,
}: {
  canManage: boolean;
  harness: HarnessWithConnection;
  onConnect: () => void;
}) => (
  <div className="flex flex-col">
    <header className="animate-rise-in" style={stagger(0)}>
      <div className="flex items-start gap-3.5">
        <HarnessTile icon={harness.icon} size={48} />
        <div className="min-w-0 flex-1">
          <SheetTitle className="text-xl leading-[1.3] font-semibold tracking-[-0.018em]">
            {harness.name}
          </SheetTitle>
          <div className="text-fg-2 mt-1 flex flex-wrap items-center gap-1.5 text-sm">
            <span>{harness.vendor}</span>
            <span aria-hidden="true" className="text-fg-4">
              ·
            </span>
            {harness.runtimes.map((runtime) => (
              <RuntimePill key={runtime} runtime={runtime} />
            ))}
            <HarnessStatusBadge harness={harness} />
          </div>
        </div>
      </div>
      <SheetDescription className="text-fg-2 mt-3.5 text-base leading-[1.55]">
        {harness.description}
      </SheetDescription>
      <div className="mt-4">
        <HeroActions
          canManage={canManage}
          harness={harness}
          onConnect={onConnect}
        />
      </div>
    </header>

    <ConnectionPanel harness={harness} onConnect={onConnect} />

    {/* Desktop: no product-tour gallery, just the facts. */}
    {IS_DESKTOP ? null : (
      <div className="animate-rise-in mt-6" style={stagger(2)}>
        <HarnessGallery harness={harness} />
      </div>
    )}

    <div className="animate-rise-in" style={stagger(3)}>
      <SheetSection title="Overview">
        <p className="text-base leading-[1.6]">{harness.overview}</p>
      </SheetSection>

      <SheetSection
        meta={harness.models.length > 0 ? harness.models.length : undefined}
        title="Models"
      >
        {harness.models.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {harness.models.map((model) => (
              <li
                className="bg-background inline-flex h-6.5 items-center gap-1.5 rounded-md border px-2 text-sm"
                key={`${model.provider}-${model.id}`}
              >
                <ProviderIcon provider={model.provider} size={13} />
                {model.name}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-2 text-sm">
            Uses whatever model the agent is configured with.
          </p>
        )}
      </SheetSection>

      <SheetSection title="Capabilities">
        <ul className="grid gap-2 sm:grid-cols-2">
          {harness.features.map((feature) => {
            const info = featureInfo[feature];
            return (
              <li
                className="flex gap-2.5 rounded-lg border p-2.5"
                key={feature}
              >
                <Icon
                  className="text-fg-3 mt-0.5 size-3.5 shrink-0"
                  icon={featureIcon[feature]}
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium">{info.label}</p>
                  <p className="text-fg-2 text-xs leading-normal">
                    {info.description}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </SheetSection>

      <SheetSection meta={harness.authMethods.length} title="Sign-in options">
        <ul className="overflow-hidden rounded-xl border">
          {harness.authMethods.map((method) => (
            <li
              className="border-divider flex items-start gap-2.5 border-t px-3.5 py-2.5 first:border-t-0"
              key={method.kind}
            >
              <AuthMethodIcon
                className="text-fg-3 mt-0.5 shrink-0"
                kind={method.kind}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{method.label}</p>
                <p className="text-fg-2 text-xs">{method.description}</p>
              </div>
              {method.envVar ? (
                <code className="text-fg-3 hidden font-mono text-[12px] sm:block">
                  {method.envVar}
                </code>
              ) : null}
            </li>
          ))}
        </ul>
      </SheetSection>

      <SheetSection title="Requirements">
        <ul className="flex flex-col gap-1.5">
          {harness.requirements.map((requirement) => (
            <li className="flex items-start gap-2 text-sm" key={requirement}>
              <Icon
                className="text-fg-3 mt-0.5 size-3.5 shrink-0"
                icon={Tick02Icon}
              />
              {requirement}
            </li>
          ))}
        </ul>
      </SheetSection>

      <SheetSection title="Permissions it needs">
        <ul className="flex flex-col gap-2">
          {harness.permissions.map((permission) => (
            <li className="flex items-start gap-2" key={permission.label}>
              <Icon
                className="text-fg-3 mt-0.5 size-3.5 shrink-0"
                icon={SecurityCheckIcon}
              />
              <div>
                <p className="text-sm">{permission.label}</p>
                <p className="text-fg-3 text-xs">{permission.description}</p>
              </div>
            </li>
          ))}
        </ul>
      </SheetSection>

      <footer className="border-divider text-fg-3 mt-[26px] flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t pt-3.5 text-xs">
        {harness.packageName && !IS_DESKTOP ? (
          <span>
            Adapter <code className="font-mono">{harness.packageName}</code>
          </span>
        ) : null}
        <a
          className="hover:text-foreground inline-flex items-center gap-1 underline-offset-3 hover:underline"
          href={harness.sourceUrl}
          rel="noopener noreferrer"
          target="_blank"
        >
          Source
          <Icon className="size-3" icon={LinkSquare02Icon} />
        </a>
        <a
          className="hover:text-foreground inline-flex items-center gap-1 underline-offset-3 hover:underline"
          href={harness.docsUrl}
          rel="noopener noreferrer"
          target="_blank"
        >
          {harness.vendor} docs
          <Icon className="size-3" icon={LinkSquare02Icon} />
        </a>
      </footer>
    </div>
  </div>
);

/** Whether `?connect=true` has something to do: not connected, or broken. */
const canStartConnect = (harness: HarnessWithConnection): boolean => {
  if (IS_DESKTOP) {
    return false; // Nothing to connect: the sheet shows the computer's login.
  }
  const health = harness.connection?.health;
  return harness.connection
    ? health === "auth-expired" || health === "error"
    : harness.status === "available";
};

const SheetBody = ({
  connecting: startConnecting,
  harness,
  onConnected,
}: {
  connecting: boolean;
  harness: HarnessWithConnection;
  onConnected: (() => void) | undefined;
}) => {
  const canManage = useCan("harness:manage");
  const { connection } = harness;
  const connector = useConnector(connection?.connectedBy ?? null);
  // Connecting over someone else's connection switches every run: ask first.
  const othersConnection = connection !== null && !connector?.isViewer;
  const startNow = startConnecting && canManage && canStartConnect(harness);
  const [view, setView] = useState<"detail" | "connect" | "reconnect">(() => {
    if (!startNow || othersConnection) {
      return "detail";
    }
    return connection ? "reconnect" : "connect";
  });
  const [confirmReplace, setConfirmReplace] = useState(
    startNow && othersConnection
  );
  const startConnect = useCallback(
    () => setView(connection ? "reconnect" : "connect"),
    [connection]
  );
  const connect = useCallback(() => {
    if (IS_DESKTOP) {
      return;
    }
    if (othersConnection) {
      setConfirmReplace(true);
      return;
    }
    startConnect();
  }, [othersConnection, startConnect]);
  const exit = useCallback(() => setView("detail"), []);
  const connecting = view !== "detail";

  return (
    <>
      <div className="flex h-(--topbar-h) shrink-0 items-center gap-1 border-b pr-2.5 pl-4">
        <nav
          aria-label="Breadcrumb"
          className="text-fg-2 flex min-w-0 flex-1 items-center gap-1.5 text-sm"
        >
          <SheetClose className="hover:text-foreground shrink-0 rounded-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
            Coding agents
          </SheetClose>
          <span aria-hidden="true" className="text-fg-4">
            /
          </span>
          <HarnessLogo icon={harness.icon} size={14} />
          <span className="text-foreground truncate font-medium">
            {harness.name}
          </span>
          {connecting ? (
            <>
              <span aria-hidden="true" className="text-fg-4">
                /
              </span>
              <span className="text-foreground">
                {view === "reconnect" ? "Reconnect" : "Connect"}
              </span>
            </>
          ) : null}
        </nav>
        <Button asChild size="icon-sm" variant="ghost">
          <a
            aria-label={`${harness.name} docs (opens in a new tab)`}
            href={harness.docsUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            <Icon icon={LinkSquare02Icon} />
          </a>
        </Button>
        <SheetClose asChild>
          <Button aria-label="Close" size="icon-sm" variant="ghost">
            <Icon icon={Cancel01Icon} />
          </Button>
        </SheetClose>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-8 max-sm:px-4">
        {connecting ? (
          <ConnectFlow
            harness={harness}
            isReconnect={view === "reconnect"}
            onConnected={onConnected}
            onExit={exit}
          />
        ) : (
          <HarnessDetail
            canManage={canManage}
            harness={harness}
            onConnect={connect}
          />
        )}
      </div>
      {connection ? (
        <ReplaceConnectionDialog
          connection={connection}
          harnessName={harness.name}
          onConfirm={startConnect}
          onOpenChange={setConfirmReplace}
          open={confirmReplace}
        />
      ) : null}
    </>
  );
};

interface HarnessSheetProps {
  /** Open in the connect steps instead of the details. */
  connecting?: boolean;
  /** From `?harness=`; undefined closes the sheet. */
  harnessId: string | undefined;
  onClose: () => void;
  /** Called once the connect steps connected the agent. */
  onConnected?: () => void;
}

/** Right-side detail drawer (DESIGN.md 5.16), full-screen below 640px. */
export const HarnessSheet = ({
  connecting = false,
  harnessId,
  onClose,
  onConnected,
}: HarnessSheetProps) => {
  // Keep rendering the last harness while the sheet animates closed.
  const [shownId, setShownId] = useState(harnessId);
  if (harnessId && harnessId !== shownId) {
    setShownId(harnessId);
  }
  const harness = useHarness(shownId);
  const open = Boolean(harnessId) && harness !== undefined;
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        onClose();
      }
    },
    [onClose]
  );

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="ease-drawer shadow-pop w-full gap-0 p-0 outline-none data-[state=closed]:duration-200 data-[state=open]:duration-[340ms] max-sm:border-l-0 sm:w-[min(620px,100vw)] sm:max-w-none"
        overlayClassName="bg-transparent"
        showCloseButton={false}
      >
        {harness ? (
          <SheetBody
            connecting={connecting}
            harness={harness}
            key={harness.id}
            onConnected={onConnected}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
};
