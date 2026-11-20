import { CheckIcon, XIcon } from "lucide-react";
import { useCallback } from "react";
import { LogoTile } from "#/components/brand/logo.tsx";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import type {
  AuthorizationRequest,
  HarnessDefinition,
} from "#/lib/harness-types.ts";
import { mockAuthWindow } from "#/lib/harnesses-mock.ts";

// MOCK ONLY: stands in for the vendor's sign-in popup so the OAuth / GitHub
// App flows can be demoed without a backend. With a real client the connect
// flow opens `request.url` in a popup instead and this never renders.

interface MockAuthWindowProps {
  harness: HarnessDefinition;
  kind: "oauth" | "github";
  loginHint?: string;
  onClose: () => void;
  provider: string;
  request: AuthorizationRequest;
}

const scopesFor = (kind: "oauth" | "github", harness: HarnessDefinition) =>
  kind === "github"
    ? [
        "Read and write code in selected repositories",
        "Open pull requests and read checks",
        "Use your Copilot seat for agent requests",
      ]
    : [
        `Run ${harness.name} on your behalf`,
        "Use your plan's model limits",
        "See your name and email address",
      ];

export const MockAuthWindow = ({
  harness,
  kind,
  provider,
  loginHint,
  request,
  onClose,
}: MockAuthWindowProps) => {
  const approve = useCallback(
    () => mockAuthWindow.respond(request.id, "approve"),
    [request.id]
  );
  const deny = useCallback(
    () => mockAuthWindow.respond(request.id, "deny"),
    [request.id]
  );
  const title =
    kind === "github"
      ? "Install Handoff AI"
      : `Authorize Handoff AI to use ${provider}`;

  return (
    <div
      aria-label={`${provider} sign-in window (simulated)`}
      className="bg-popover shadow-pop animate-pop-in mt-1 w-full max-w-[340px] overflow-hidden rounded-xl text-left"
      role="dialog"
    >
      <div className="bg-sunken border-divider flex h-8 items-center gap-2 border-b pr-1 pl-3">
        <span className="text-fg-3 min-w-0 flex-1 truncate font-mono text-[11px]">
          {provider} · sign in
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
          <LogoTile size={32} />
          <span className="text-fg-4 tracking-[0.2em]">···</span>
          {kind === "github" ? (
            <span className="bg-surface-2 grid size-8 place-items-center rounded-[7px] border">
              <IntegrationIcon name="github" size={18} />
            </span>
          ) : (
            <HarnessTile icon={harness.icon} size={32} />
          )}
        </div>
        <div className="text-center">
          <p className="text-md font-semibold tracking-[-0.01em]">{title}</p>
          {loginHint ? (
            <p className="text-fg-3 mt-0.5 text-xs">Signed in as {loginHint}</p>
          ) : null}
        </div>
        <ul className="flex flex-col gap-1.5 text-sm">
          {scopesFor(kind, harness).map((scope) => (
            <li className="text-fg-2 flex items-start gap-2" key={scope}>
              <CheckIcon
                aria-hidden="true"
                className="text-green mt-0.5 size-3.5 shrink-0"
              />
              {scope}
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button className="flex-1" onClick={deny} variant="secondary">
            Deny
          </Button>
          <Button className="flex-1" onClick={approve}>
            {kind === "github" ? "Install & authorize" : "Authorize"}
          </Button>
        </div>
      </div>
    </div>
  );
};
