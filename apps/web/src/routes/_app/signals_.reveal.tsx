import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { Alert02Icon, Key01Icon, ViewIcon } from "@hugeicons/core-free-icons";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useAction } from "convex/react";
import { useCallback, useState } from "react";
import { z } from "zod";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { CodeBlock } from "#/components/settings/code-block.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { errorMessage } from "#/lib/repositories.ts";
import { seo } from "#/lib/seo.ts";

// One-time reveal of a webhook source's signing secret created by an agent
// (`sources_create_webhook` returns this link, never the secret; see
// docs/handoff-mcp-design.md, "Signal source secrets"). The token works once
// and expires after 15 minutes. `revealSecret` (signal:manage) consumes it,
// so it only runs when the member clicks Reveal, never on page load (link
// previews and prefetches can't burn it).

export const Route = createFileRoute("/_app/signals_/reveal")({
  validateSearch: z.object({
    source: z.string().optional().catch(undefined),
    token: z.string().optional().catch(undefined),
  }),
  head: () => ({
    meta: [
      ...seo({ title: "Signing secret" }),
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: RevealSecretPage,
});

type RevealState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "shown"; secret: string }
  | { kind: "failed"; message: string };

const BackToSources = () => (
  <Button asChild size="sm" variant="secondary">
    <Link search={{ tab: "sources" }} to="/signals">
      Back to sources
    </Link>
  </Button>
);

function RevealSecretPage() {
  const { source, token } = Route.useSearch();
  const reveal = useAction(api.signalSources.revealSecret);
  const [state, setState] = useState<RevealState>({ kind: "idle" });
  const show = useCallback(async () => {
    if (!(source && token)) {
      return;
    }
    setState({ kind: "pending" });
    try {
      const { secret } = await reveal({
        id: source as Id<"signalSources">,
        token,
      });
      setState({ kind: "shown", secret });
    } catch (error) {
      setState({
        kind: "failed",
        message: errorMessage(
          error,
          "This reveal link has expired or was already used. Rotate the secret to get a new one."
        ),
      });
    }
  }, [reveal, source, token]);

  const body = () => {
    if (!(source && token)) {
      return (
        <EmptyState
          description="This link is missing its source or token. Open the full link you were given."
          icon={Alert02Icon}
          title="Incomplete link"
          tone="error"
        >
          <BackToSources />
        </EmptyState>
      );
    }
    if (state.kind === "failed") {
      return (
        <EmptyState
          description={state.message}
          icon={Alert02Icon}
          title="Can't show this secret"
          tone="error"
        >
          <BackToSources />
        </EmptyState>
      );
    }
    if (state.kind === "shown") {
      return (
        <div className="flex max-w-[560px] flex-col gap-3">
          <p className="text-fg-2 text-sm">
            Paste it into the sender's webhook settings now. It won't be shown
            again: if you lose it, rotate the secret from the source.
          </p>
          <CodeBlock
            copyLabel="Copy secret"
            label="Signing secret"
            text={state.secret}
          />
          <div>
            <BackToSources />
          </div>
        </div>
      );
    }
    return (
      <EmptyState
        description="An agent created a webhook source for you. Its signing secret can be shown once, to you only, and this link stops working after that."
        icon={Key01Icon}
        title="Show the signing secret"
      >
        <Button disabled={state.kind === "pending"} onClick={show} size="sm">
          {state.kind === "pending" ? <Spinner /> : <Icon icon={ViewIcon} />}
          {state.kind === "pending" ? "Revealing…" : "Reveal secret"}
        </Button>
      </EmptyState>
    );
  };

  return (
    <AppPage
      subtitle="A one-time view of a webhook source's signing secret."
      title="Signing secret"
    >
      {body()}
    </AppPage>
  );
}
