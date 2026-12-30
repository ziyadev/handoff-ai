import {
  Add01Icon,
  ArrowRight01Icon,
  Key01Icon,
  LinkSquare02Icon,
  SquareLock01Icon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { ClientIcon } from "#/components/brand-icons/brand-icon.tsx";
import { CopyButton } from "#/components/harnesses/connect-steps.tsx";
import { CreateTokenDialog } from "#/components/settings/api-tokens.tsx";
import { CodeBlock } from "#/components/settings/code-block.tsx";
import { SettingsPanel } from "#/components/settings/settings-page.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { McpToolView, RevealedToken } from "#/lib/api-tokens.ts";
import {
  apiTokensQuery,
  clearRevealedToken,
  isLiveToken,
  mcpEndpointQuery,
  mcpToolsQuery,
  TOKEN_PLACEHOLDER,
  useRevealedToken,
} from "#/lib/api-tokens.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { McpClient, McpClientId } from "#/lib/mcp-clients.ts";
import {
  isLoopbackUrl,
  MCP_CLIENTS,
  mcpClientById,
  mcpClientSteps,
} from "#/lib/mcp-clients.ts";

// Settings > MCP server: connecting outside AI clients TO Handoff's own MCP
// server (the opposite of /mcps, the servers orchestrators call). Endpoint,
// a token to fill the snippets, a per-client setup guide and the tools a
// member token reaches.

const TILE = "bg-surface-2 grid shrink-0 place-items-center rounded-lg border";

// ---- Endpoint ----------------------------------------------------------------------

/** The server's address, with what a client needs to know to reach it. */
export const McpEndpointCard = () => {
  const { data: endpoint } = useQuery(mcpEndpointQuery);
  if (!endpoint) {
    return <Skeleton className="mt-3 h-[104px] rounded-xl" />;
  }
  return (
    <div className="bg-card mt-3 rounded-xl border">
      <div className="flex items-center gap-3 px-3.5 pt-3 pb-2.5">
        <span className={cn(TILE, "size-9")}>
          <ClientIcon client="mcp" size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-base font-semibold">Handoff MCP server</div>
          <div className="text-fg-3 text-xs">
            One endpoint for every client in this workspace
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5 max-sm:hidden">
          <Badge>Streamable HTTP</Badge>
          <Badge>Bearer token</Badge>
        </div>
      </div>
      <div className="px-3.5 pb-3.5">
        <div className="bg-surface-2 flex items-center gap-2 rounded-lg border py-1 pr-1 pl-3">
          <code className="text-foreground min-w-0 flex-1 font-mono text-xs leading-5 [overflow-wrap:anywhere]">
            {endpoint.url}
          </code>
          <CopyButton label="Copy endpoint URL" text={endpoint.url} />
        </div>
        {isLoopbackUrl(endpoint.url) ? (
          <p className="text-fg-3 mt-2 text-xs">
            {IS_DESKTOP
              ? "This address works on this computer only: set up AI clients that run here."
              : "This is a local development address: only clients on this machine can reach it."}
          </p>
        ) : null}
      </div>
    </div>
  );
};

// ---- Token -------------------------------------------------------------------------

const activeTokensLabel = (count: number) => {
  if (count === 0) {
    return "You have no active tokens yet.";
  }
  return count === 1
    ? "You have 1 active token; its secret was only shown when you made it."
    : `You have ${count} active tokens; their secrets were only shown when you made them.`;
};

const TokenRowShell = ({
  icon,
  title,
  description,
  children,
}: {
  children: ReactNode;
  description: ReactNode;
  icon: ReactNode;
  title: ReactNode;
}) => (
  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-xl border px-3.5 py-3">
    <span className={cn(TILE, "text-fg-2 size-9")}>{icon}</span>
    <div className="min-w-0 flex-1 basis-[240px]">
      <div className="text-base font-medium">{title}</div>
      <div className="text-fg-2 mt-0.5 text-sm">{description}</div>
    </div>
    <div className="flex items-center gap-1.5">{children}</div>
  </div>
);

/**
 * The token the snippets use: a just-created one (its secret is still in
 * memory) or the `<token>` placeholder with a way to create one here.
 */
export const McpTokenPicker = ({
  client,
  revealed,
}: {
  client: McpClient;
  revealed: RevealedToken | null;
}) => {
  const { data: tokens } = useQuery(apiTokensQuery);
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  const now = Date.now();
  const active = tokens?.filter((token) => isLiveToken(token, now)).length ?? 0;
  const dialog = (
    <CreateTokenDialog
      defaultName={client.tokenName}
      followUp="fill"
      key={client.id}
      onOpenChange={setOpen}
      open={open}
    />
  );
  const icon = <Icon className="size-4" icon={Key01Icon} />;
  if (revealed) {
    return (
      <>
        <TokenRowShell
          description="Its secret is filled into the snippets below until you hide it or leave this page. Copy what you need now."
          icon={icon}
          title={
            <span className="flex flex-wrap items-center gap-2">
              <span className="truncate">{revealed.name}</span>
              <Badge variant="green">In the snippets</Badge>
            </span>
          }
        >
          <CopyButton label="Copy token" text={revealed.token} />
          <Button onClick={clearRevealedToken} size="sm" variant="secondary">
            <Icon icon={ViewOffSlashIcon} />
            Hide
          </Button>
        </TokenRowShell>
        {dialog}
      </>
    );
  }
  return (
    <>
      <TokenRowShell
        description={
          <>
            Create a token to fill it in, or paste one you saved.{" "}
            {activeTokensLabel(active)}{" "}
            <Link
              className="text-brand underline-offset-3 hover:underline"
              to="/settings/api-tokens"
            >
              Manage tokens
            </Link>
          </>
        }
        icon={icon}
        title={
          <>
            Snippets show a{" "}
            <code className="font-mono text-sm">{TOKEN_PLACEHOLDER}</code>{" "}
            placeholder
          </>
        }
      >
        <Button onClick={show} size="sm">
          <Icon icon={Add01Icon} />
          Create token
        </Button>
      </TokenRowShell>
      {dialog}
    </>
  );
};

// ---- Client picker + guide ---------------------------------------------------------

const ClientOption = ({
  client,
  checked,
  onSelect,
}: {
  checked: boolean;
  client: McpClient;
  onSelect: (id: McpClientId) => void;
}) => {
  const select = useCallback(() => onSelect(client.id), [client.id, onSelect]);
  return (
    <label
      className={cn(
        "flex cursor-pointer items-center gap-2.5 rounded-lg border p-2 transition-colors has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:border-border-strong hover:bg-surface-2"
      )}
    >
      <input
        checked={checked}
        className="sr-only"
        name="mcp-client"
        onChange={select}
        type="radio"
        value={client.id}
      />
      <span
        className={cn(
          "bg-background text-foreground grid size-7 shrink-0 place-items-center rounded-md border"
        )}
      >
        <ClientIcon client={client.icon} size={16} />
      </span>
      <span className="min-w-0 text-sm leading-tight font-medium">
        {client.name}
      </span>
    </label>
  );
};

/** Radio cards, one per client, each with its logo. */
export const McpClientPicker = ({
  value,
  onChange,
}: {
  onChange: (id: McpClientId) => void;
  value: McpClientId;
}) => (
  <fieldset className="mt-3">
    <legend className="sr-only">Client</legend>
    <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-2">
      {MCP_CLIENTS.map((client) => (
        <ClientOption
          checked={client.id === value}
          client={client}
          key={client.id}
          onSelect={onChange}
        />
      ))}
    </div>
  </fieldset>
);

/** Numbered setup steps for one client, with the endpoint and token filled in. */
export const McpClientGuide = ({
  client,
  token,
}: {
  client: McpClient;
  token: string;
}) => {
  const { data: endpoint } = useQuery(mcpEndpointQuery);
  if (!endpoint) {
    return <Skeleton className="mt-3 h-40 rounded-xl" />;
  }
  const steps = mcpClientSteps(client.id, endpoint.url, token);
  return (
    <div
      aria-live="polite"
      className="bg-card mt-3 rounded-xl border"
      key={client.id}
    >
      <div className="flex items-center gap-3 border-b px-3.5 py-3">
        <span className={cn(TILE, "text-foreground size-9")}>
          <ClientIcon client={client.icon} size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold">{client.name}</h3>
          <p className="text-fg-3 text-xs">{client.summary}</p>
        </div>
        {client.docs ? (
          <Button asChild size="sm" variant="ghost">
            <a
              aria-label={client.docs.label}
              href={client.docs.href}
              rel="noopener noreferrer"
              target="_blank"
            >
              Docs
              <Icon icon={LinkSquare02Icon} />
            </a>
          </Button>
        ) : null}
      </div>
      <ol className="flex flex-col gap-4 px-3.5 py-3.5">
        {steps.map((step, index) => (
          <li className="flex gap-3" key={step.title}>
            <span
              aria-hidden="true"
              className="bg-surface-2 text-fg-2 tabular mt-px grid size-5 shrink-0 place-items-center rounded-full border text-[12px] font-semibold"
            >
              {index + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div>
                <div className="text-base font-medium">{step.title}</div>
                {step.detail ? (
                  <p className="text-fg-2 mt-0.5 text-sm">{step.detail}</p>
                ) : null}
              </div>
              {step.code ? (
                <CodeBlock
                  copyLabel={step.code.copyLabel}
                  label={step.code.label}
                  text={step.code.text}
                />
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
};

/** The picker and the guide, sharing the token being shown. */
export const McpClientSetup = ({
  clientId,
  onClientChange,
}: {
  clientId: McpClientId;
  onClientChange: (id: McpClientId) => void;
}) => {
  const revealed = useRevealedToken();
  const client = mcpClientById(clientId);
  return (
    <>
      <McpClientPicker onChange={onClientChange} value={clientId} />
      <McpTokenPicker client={client} revealed={revealed} />
      <McpClientGuide
        client={client}
        token={revealed?.token ?? TOKEN_PLACEHOLDER}
      />
    </>
  );
};

// ---- Tools -------------------------------------------------------------------------

const AREA_LABELS: Record<string, string> = {
  workspace: "Workspace",
  members: "Members",
  roles: "Agent roles",
  repos: "Repositories",
  orchestrators: "Orchestrators",
  rules: "Routing rules",
  sources: "Signal sources",
  signals: "Signals",
  threads: "Threads",
  sessions: "Sessions",
  harnesses: "AI agents",
  mcps: "MCPs",
};

interface ToolGroup {
  area: string;
  tools: McpToolView[];
}

const groupByArea = (tools: readonly McpToolView[]): ToolGroup[] => {
  const groups = new Map<string, McpToolView[]>();
  for (const tool of tools) {
    const list = groups.get(tool.area);
    if (list) {
      list.push(tool);
    } else {
      groups.set(tool.area, [tool]);
    }
  }
  return [...groups].map(([area, list]) => ({ area, tools: list }));
};

const countOf = (
  tools: readonly McpToolView[],
  access: McpToolView["access"]
) => tools.filter((tool) => tool.access === access).length;

const ToolAccessBadge = ({ tool }: { tool: McpToolView }) => {
  if (!tool.allowed) {
    return <Badge>Not in your role</Badge>;
  }
  if (tool.access === "read") {
    return <Badge>Read</Badge>;
  }
  if (tool.access === "write") {
    return <Badge variant="brand">Write</Badge>;
  }
  return (
    <Badge variant="amber">
      <Icon icon={SquareLock01Icon} />
      App only
    </Badge>
  );
};

const ToolRow = ({ tool }: { tool: McpToolView }) => (
  <li className="border-divider flex items-start gap-3 border-t py-2 pr-3.5 pl-[38px]">
    <div className={cn("min-w-0 flex-1", !tool.allowed && "opacity-60")}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-medium">{tool.title}</span>
        <code className="text-fg-3 font-mono text-xs">{tool.name}</code>
      </div>
      <p className="text-fg-2 mt-0.5 text-xs leading-normal">
        {tool.description}
      </p>
    </div>
    <ToolAccessBadge tool={tool} />
  </li>
);

const groupSummary = (tools: readonly McpToolView[]) => {
  const read = countOf(tools, "read");
  const changes = tools.length - read;
  return changes === 0 ? `${read} read` : `${read} read · ${changes} write`;
};

const ToolGroupRow = ({ group }: { group: ToolGroup }) => (
  <Collapsible className="border-divider border-t first:border-t-0">
    <CollapsibleTrigger className="group hover:bg-surface-2 focus-visible:bg-surface-2 flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left outline-none">
      <Icon
        className="text-fg-4 size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90"
        icon={ArrowRight01Icon}
      />
      <span className="min-w-0 flex-1 truncate text-base font-medium">
        {AREA_LABELS[group.area] ?? group.area}
      </span>
      <span className="text-fg-3 tabular text-xs">
        {groupSummary(group.tools)}
      </span>
    </CollapsibleTrigger>
    <CollapsibleContent>
      <ul aria-label={`${AREA_LABELS[group.area] ?? group.area} tools`}>
        {group.tools.map((tool) => (
          <ToolRow key={tool.name} tool={tool} />
        ))}
      </ul>
    </CollapsibleContent>
  </Collapsible>
);

const LegendItem = ({
  badge,
  children,
}: {
  badge: ReactNode;
  children: ReactNode;
}) => (
  <li className="flex items-center gap-2">
    {badge}
    <span>{children}</span>
  </li>
);

/** The tools member tokens reach, grouped by area, with how far each goes. */
export const McpToolList = () => {
  const { data: tools } = useQuery(mcpToolsQuery);
  const groups = useMemo(() => groupByArea(tools ?? []), [tools]);
  if (!tools) {
    return <Skeleton className="mt-3 h-40 rounded-xl" />;
  }
  return (
    <>
      <ul className="text-fg-2 mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        <LegendItem badge={<Badge>Read</Badge>}>
          {countOf(tools, "read")} tools, any token
        </LegendItem>
        <LegendItem badge={<Badge variant="brand">Write</Badge>}>
          {countOf(tools, "write")} tools, read-and-write tokens
        </LegendItem>
        <LegendItem
          badge={
            <Badge variant="amber">
              <Icon icon={SquareLock01Icon} />
              App only
            </Badge>
          }
        >
          {countOf(tools, "app")} never run from a client
        </LegendItem>
      </ul>
      <SettingsPanel>
        {groups.map((group) => (
          <ToolGroupRow group={group} key={group.area} />
        ))}
      </SettingsPanel>
    </>
  );
};
