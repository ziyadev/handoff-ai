import { CheckIcon, LockIcon, XIcon } from "lucide-react";
import { useCallback } from "react";
import { LogoTile } from "#/components/brand/logo.tsx";
import { IntegrationTile } from "#/components/integrations/integration-ui.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import type {
  IntegrationAuthRequest,
  IntegrationDefinition,
} from "#/lib/integration-types.ts";
import { mockIntegrationAuth } from "#/lib/integrations-mock.ts";

// MOCK ONLY: stands in for the vendor's OAuth popup so the flow can be demoed
// without a backend. With a real client the connect flow opens `request.url`
// in a popup instead and this never renders.

const hostOf = (integration: IntegrationDefinition) => {
  try {
    return new URL(integration.vendorUrl).host;
  } catch {
    return integration.vendor;
  }
};

interface IntegrationAuthWindowProps {
  integration: IntegrationDefinition;
  loginHint?: string;
  onClose: () => void;
  request: IntegrationAuthRequest;
}

export const IntegrationAuthWindow = ({
  integration,
  loginHint,
  request,
  onClose,
}: IntegrationAuthWindowProps) => {
  const approve = useCallback(
    () => mockIntegrationAuth.respond(request.id, "approve"),
    [request.id]
  );
  const deny = useCallback(
    () => mockIntegrationAuth.respond(request.id, "deny"),
    [request.id]
  );

  return (
    <div
      aria-label={`${integration.name} sign-in window (simulated)`}
      className="bg-popover shadow-pop animate-pop-in w-full max-w-[360px] overflow-hidden rounded-xl text-left"
      role="dialog"
    >
      <div className="bg-sunken border-divider flex h-8 items-center gap-2 border-b pr-1 pl-3">
        <LockIcon aria-hidden="true" className="text-fg-3 size-3 shrink-0" />
        <span className="text-fg-3 min-w-0 flex-1 truncate font-mono text-[11px]">
          {hostOf(integration)}/oauth/authorize
        </span>
        <Badge className="h-[18px] text-[10px]">Simulated</Badge>
        <Button
          aria-label="Close sign-in window"
          onClick={onClose}
          size="icon-xs"
          variant="ghost"
        >
          <XIcon />
        </Button>
      </div>
      <div className="flex flex-col gap-3.5 p-4">
        <div className="flex items-center justify-center gap-2.5">
          <IntegrationTile icon={integration.icon} size={32} />
          <span className="text-fg-4 tracking-[0.2em]">···</span>
          <LogoTile size={32} />
        </div>
        <div className="text-center">
          <p className="text-md font-semibold tracking-[-0.01em] text-balance">
            {integration.name} wants to access Handoff AI
          </p>
          <p className="text-fg-3 mt-0.5 text-xs">
            Signed in to {integration.vendor} as {loginHint ?? "you@acme.dev"}
          </p>
        </div>
        <div className="rounded-lg border">
          <p className="text-fg-3 border-divider border-b px-3 py-1.5 text-xs">
            Handoff AI will be able to
          </p>
          <ul className="flex flex-col gap-1.5 px-3 py-2.5 text-sm">
            {integration.access.map((item) => (
              <li className="text-fg-2 flex items-start gap-2" key={item}>
                <CheckIcon
                  aria-hidden="true"
                  className="text-green mt-0.5 size-3.5 shrink-0"
                />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex gap-2">
          <Button className="flex-1" onClick={deny} variant="secondary">
            Cancel
          </Button>
          <Button className="flex-1" onClick={approve}>
            Authorize
          </Button>
        </div>
        <p className="text-fg-3 text-center text-[11px] leading-snug">
          You can revoke access at any time from {integration.vendor} or from
          Handoff's integration settings.
        </p>
      </div>
    </div>
  );
};
