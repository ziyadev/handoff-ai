import { Link } from "@tanstack/react-router";
import {
  BellIcon,
  ExternalLinkIcon,
  PlusIcon,
  ShieldAlertIcon,
  XIcon,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  formatDate,
  SheetSection,
} from "#/components/harnesses/harness-ui.tsx";
import { IntegrationConnectFlow } from "#/components/integrations/integration-connect-flow.tsx";
import { IntegrationConnectedPanel } from "#/components/integrations/integration-connected-panel.tsx";
import { IntegrationGallery } from "#/components/integrations/integration-gallery.tsx";
import { IntegrationToolsSection } from "#/components/integrations/integration-tools-browser.tsx";
import {
  authIcon,
  IntegrationStatusBadge,
  IntegrationTile,
  transportIcon,
  VerifiedMark,
} from "#/components/integrations/integration-ui.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import type {
  IntegrationConnection,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import {
  authLabel,
  categoryLabel,
  isServerUrl,
  transportLabel,
} from "#/lib/integration-types.ts";
import { useIntegration, useIntegrations } from "#/lib/integrations.ts";
import { useCan } from "#/lib/workspace.ts";

const RELATED_COUNT = 4;

const stagger = (index: number) => ({ animationDelay: `${index * 40}ms` });

const isConnected = (
  integration: IntegrationWithConnection
): integration is IntegrationWithConnection & {
  connection: IntegrationConnection;
} => integration.connection !== null;

/** Parses an ISO date as local midnight so it never shifts a day. */
const addedOn = (iso: string) => {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  return formatDate(new Date(year, month - 1, day).getTime());
};

const ExternalLink = ({
  href,
  children,
}: {
  children: ReactNode;
  href: string;
}) => (
  <a
    className="hover:text-foreground text-fg-2 inline-flex items-center gap-1 underline-offset-3 hover:underline"
    href={href}
    rel="noopener noreferrer"
    target="_blank"
  >
    {children}
    <ExternalLinkIcon aria-hidden="true" className="text-fg-4 size-3" />
  </a>
);

const HeroActions = ({
  integration,
  onConnect,
}: {
  integration: IntegrationWithConnection;
  onConnect: () => void;
}) => {
  const notify = useCallback(
    () =>
      toast.success(`We'll let you know when ${integration.name} is ready.`),
    [integration.name]
  );
  const docs = (
    <Button asChild variant="secondary">
      <a href={integration.docsUrl} rel="noopener noreferrer" target="_blank">
        Docs
        <ExternalLinkIcon />
      </a>
    </Button>
  );
  if (integration.status === "coming-soon") {
    return (
      <div className="flex flex-wrap gap-2">
        <Button onClick={notify}>
          <BellIcon />
          Notify me
        </Button>
        {docs}
      </div>
    );
  }
  if (integration.connection) {
    return <div className="flex flex-wrap gap-2">{docs}</div>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={onConnect}>
        <PlusIcon />
        Connect
      </Button>
      {docs}
    </div>
  );
};

const MetaRow = ({
  label,
  children,
}: {
  children: ReactNode;
  label: string;
}) => (
  <div className="flex flex-col gap-1">
    <dt className="text-fg-3 text-xs">{label}</dt>
    <dd className="min-w-0 text-sm">{children}</dd>
  </div>
);

const Metadata = ({
  integration,
}: {
  integration: IntegrationWithConnection;
}) => {
  const AuthIcon = authIcon[integration.auth];
  const TransportIcon = transportIcon[integration.transport];
  return (
    <dl className="flex flex-col gap-3.5">
      <MetaRow label="Made by">
        <ExternalLink href={integration.vendorUrl}>
          {integration.vendor}
        </ExternalLink>
      </MetaRow>
      <MetaRow label="Categories">
        <ul className="flex flex-wrap gap-1">
          {integration.categories.map((category) => (
            <li
              className="bg-background text-fg-2 inline-flex h-5 items-center rounded-[5px] border px-1.5 text-xs"
              key={category}
            >
              {categoryLabel[category]}
            </li>
          ))}
        </ul>
      </MetaRow>
      <MetaRow label="Authentication">
        <span className="inline-flex items-center gap-1.5">
          <AuthIcon aria-hidden="true" className="text-fg-3 size-3.5" />
          {integration.auth === "api-key"
            ? (integration.keyLabel ?? authLabel["api-key"])
            : authLabel[integration.auth]}
        </span>
      </MetaRow>
      <MetaRow label="Transport">
        <span className="inline-flex items-center gap-1.5">
          <TransportIcon aria-hidden="true" className="text-fg-3 size-3.5" />
          {transportLabel[integration.transport]}
        </span>
      </MetaRow>
      <MetaRow
        label={isServerUrl(integration.serverUrl) ? "Server URL" : "Command"}
      >
        <code className="bg-sunken text-fg-2 block rounded-md border px-1.5 py-1 font-mono text-[11px] leading-snug break-all">
          {integration.serverUrl}
        </code>
      </MetaRow>
      <MetaRow label="Added">
        <span className="tabular-nums">{addedOn(integration.addedAt)}</span>
      </MetaRow>
      <MetaRow label="Links">
        <span className="flex flex-col gap-1">
          <ExternalLink href={integration.docsUrl}>Documentation</ExternalLink>
          <ExternalLink href={integration.supportUrl}>Support</ExternalLink>
          <ExternalLink href={integration.privacyUrl}>
            Privacy policy
          </ExternalLink>
        </span>
      </MetaRow>
    </dl>
  );
};

const RelatedIntegrations = ({
  integration,
}: {
  integration: IntegrationWithConnection;
}) => {
  const all = useIntegrations();
  const related = useMemo(
    () =>
      all
        .filter(
          (candidate) =>
            candidate.id !== integration.id &&
            candidate.categories.some((category) =>
              integration.categories.includes(category)
            )
        )
        .sort(
          (a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured))
        )
        .slice(0, RELATED_COUNT),
    [all, integration]
  );
  if (related.length === 0) {
    return null;
  }
  return (
    <SheetSection title="Related integrations">
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {related.map((item) => (
          <li key={item.id}>
            <Link
              className="hover:border-border-strong hover:bg-surface-2 focus-visible:border-ring flex items-center gap-2.5 rounded-lg border p-2.5 transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
              resetScroll={false}
              search={{ integration: item.id }}
              to="/integrations"
            >
              <IntegrationTile icon={item.icon} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {item.name}
                </span>
                <span className="text-fg-3 block truncate text-xs">
                  {item.tagline}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </SheetSection>
  );
};

const IntegrationDetail = ({
  integration,
  canManage,
  onConnect,
}: {
  canManage: boolean;
  integration: IntegrationWithConnection;
  onConnect: () => void;
}) => {
  return (
    <div className="flex flex-col">
      <header className="animate-rise-in" style={stagger(0)}>
        <div className="flex items-start gap-3.5">
          <IntegrationTile icon={integration.icon} size={48} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <SheetTitle className="truncate text-xl leading-[1.3] font-semibold tracking-[-0.018em]">
                {integration.name}
              </SheetTitle>
              <VerifiedMark integration={integration} size={16} />
            </div>
            <div className="text-fg-2 mt-1 flex flex-wrap items-center gap-1.5 text-sm">
              <span>by {integration.vendor}</span>
              {integration.official ? null : (
                <>
                  <span aria-hidden="true" className="text-fg-4">
                    ·
                  </span>
                  <span>Community</span>
                </>
              )}
              <IntegrationStatusBadge integration={integration} />
            </div>
          </div>
        </div>
        <SheetDescription className="text-fg-2 mt-3.5 text-base leading-[1.55]">
          {integration.description}
        </SheetDescription>
        <div className="mt-4">
          <HeroActions integration={integration} onConnect={onConnect} />
        </div>
      </header>

      {isConnected(integration) ? (
        <div className="animate-rise-in" style={stagger(1)}>
          <IntegrationConnectedPanel
            canManage={canManage}
            integration={integration}
            onReconnect={onConnect}
          />
        </div>
      ) : null}

      <div className="animate-rise-in mt-6" style={stagger(2)}>
        <IntegrationGallery integration={integration} />
      </div>

      <div
        className="animate-rise-in grid gap-x-8 sm:grid-cols-[minmax(0,1fr)_168px]"
        style={stagger(3)}
      >
        <div className="min-w-0">
          <SheetSection title="Overview">
            <p className="text-base leading-[1.6]">{integration.overview}</p>
          </SheetSection>

          {/* Connected: the panel above lists the tools with their switches. */}
          {isConnected(integration) ? null : (
            <IntegrationToolsSection integration={integration} />
          )}

          <Alert className="mt-[26px] items-start" variant="default">
            <ShieldAlertIcon className="mt-0.5" />
            <AlertDescription className="text-fg-2 leading-[1.5]">
              <span className="text-foreground font-medium">
                Only connect servers you trust.
              </span>{" "}
              {integration.official
                ? `This server is published by ${integration.vendor}.`
                : "This is a community server, not published by the vendor."}{" "}
              Agents can read anything the connected account can, and write
              tools act as that account. Turn off tools you don't want agents to
              use.
            </AlertDescription>
          </Alert>
        </div>

        <aside
          aria-label="Details"
          className="border-divider mt-[26px] max-sm:border-t max-sm:pt-5"
        >
          <Metadata integration={integration} />
        </aside>
      </div>

      <div className="animate-rise-in" style={stagger(4)}>
        <RelatedIntegrations integration={integration} />
      </div>
    </div>
  );
};

const ConnectView = ({
  integration,
  canManage,
  onExit,
}: {
  canManage: boolean;
  integration: IntegrationWithConnection;
  onExit: () => void;
}) => {
  // Fixed on open: finishing the flow flips the integration to connected.
  const [isReconnect] = useState(() => integration.connection !== null);
  return (
    <IntegrationConnectFlow
      canManage={canManage}
      integration={integration}
      isReconnect={isReconnect}
      onExit={onExit}
    />
  );
};

const SheetBody = ({
  integration,
  connecting,
  onConnectChange,
}: {
  connecting: boolean;
  integration: IntegrationWithConnection;
  onConnectChange: (next: boolean) => void;
}) => {
  // Workspace-wide connections need the manage capability; anyone may add a
  // personal one. (No integration capability exists yet; reuse harness:manage.)
  const canManage = useCan("harness:manage");
  const connect = useCallback(() => onConnectChange(true), [onConnectChange]);
  const exit = useCallback(() => onConnectChange(false), [onConnectChange]);
  const showFlow = connecting && integration.status !== "coming-soon";

  return (
    <>
      <div className="flex h-[46px] shrink-0 items-center gap-1 border-b pr-2.5 pl-4">
        <nav
          aria-label="Breadcrumb"
          className="text-fg-2 flex min-w-0 flex-1 items-center gap-1.5 text-sm"
        >
          <SheetClose className="hover:text-foreground shrink-0 rounded-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
            Integrations
          </SheetClose>
          <span aria-hidden="true" className="text-fg-4">
            /
          </span>
          <IntegrationIcon name={integration.icon} size={14} />
          <span className="text-foreground truncate font-medium">
            {integration.name}
          </span>
          {showFlow ? (
            <>
              <span aria-hidden="true" className="text-fg-4">
                /
              </span>
              <span className="text-foreground">Connect</span>
            </>
          ) : null}
        </nav>
        <Button asChild size="icon-sm" variant="ghost">
          <a
            aria-label={`${integration.name} docs (opens in a new tab)`}
            href={integration.docsUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            <ExternalLinkIcon />
          </a>
        </Button>
        <SheetClose asChild>
          <Button aria-label="Close" size="icon-sm" variant="ghost">
            <XIcon />
          </Button>
        </SheetClose>
      </div>
      <div className="relative isolate min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-8 max-sm:px-4">
        {/* Restrained brand-colour wash behind the header, echoing the hero. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-[1] h-[240px] bg-[radial-gradient(70%_100%_at_0%_0%,color-mix(in_oklab,var(--brand-c)_14%,transparent),transparent_70%),radial-gradient(50%_80%_at_100%_0%,color-mix(in_oklab,var(--brand-c)_7%,transparent),transparent_70%)] dark:bg-[radial-gradient(70%_100%_at_0%_0%,color-mix(in_oklab,var(--brand-c)_22%,transparent),transparent_70%),radial-gradient(50%_80%_at_100%_0%,color-mix(in_oklab,var(--brand-c)_10%,transparent),transparent_70%)]"
          style={{ "--brand-c": integration.brandColor } as CSSProperties}
        />
        {showFlow ? (
          <ConnectView
            canManage={canManage}
            integration={integration}
            onExit={exit}
          />
        ) : (
          <IntegrationDetail
            canManage={canManage}
            integration={integration}
            onConnect={connect}
          />
        )}
      </div>
    </>
  );
};

interface IntegrationSheetProps {
  /** From `?connect=true`: open straight into the connect flow. */
  connecting: boolean;
  /** From `?integration=`; undefined closes the sheet. */
  integrationId: string | undefined;
  onClose: () => void;
  onConnectChange: (next: boolean) => void;
}

/** Right-side detail drawer (DESIGN.md 5.16), full-screen below 640px. */
export const IntegrationSheet = ({
  integrationId,
  connecting,
  onClose,
  onConnectChange,
}: IntegrationSheetProps) => {
  // Keep rendering the last integration while the sheet animates closed.
  const [shownId, setShownId] = useState(integrationId);
  if (integrationId && integrationId !== shownId) {
    setShownId(integrationId);
  }
  const integration = useIntegration(shownId);
  const open = Boolean(integrationId) && integration !== undefined;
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
        className="ease-drawer w-full gap-0 p-0 shadow-[-18px_0_40px_-24px_rgba(0,0,0,.25)] outline-none data-[state=closed]:duration-200 data-[state=open]:duration-[340ms] max-sm:border-l-0 sm:w-[min(620px,100vw)] sm:max-w-none"
        overlayClassName="bg-transparent"
        showCloseButton={false}
      >
        {integration ? (
          <SheetBody
            connecting={connecting}
            integration={integration}
            key={integration.id}
            onConnectChange={onConnectChange}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
};
