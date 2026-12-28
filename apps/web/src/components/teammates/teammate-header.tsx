import { MessageMultiple01Icon, SentIcon } from "@hugeicons/core-free-icons";
import { Link, useParams } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { WorkingAgent } from "#/components/teammates/teammate-data.ts";
import { workingSummary } from "#/components/teammates/teammate-data.ts";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useCan } from "#/lib/workspace.ts";

// Header shared by every teammate page (orchestrators and agent roles):
// avatar, name with status badges, a meta line (kind · model · harness) and
// the page actions. DESIGN.md 4.1 page header, with the avatar of 5.11.

/** "Working on HND-42" (amber, pulsing dot) or "Idle" (neutral). */
export const WorkingBadge = ({
  agents,
}: {
  agents: readonly WorkingAgent[] | undefined;
}) => {
  const working = (agents?.length ?? 0) > 0;
  return (
    <Badge variant={working ? "amber" : "default"}>
      <span
        aria-hidden="true"
        className={
          working
            ? "size-1.5 rounded-full bg-current motion-safe:animate-pulse"
            : "bg-fg-4 size-1.5 rounded-full"
        }
      />
      {workingSummary(agents)}
    </Badge>
  );
};

/**
 * Opens the Home composer with this teammate preselected:
 * `/dashboard?compose=1&orchestrator=<slug>` on an orchestrator's page,
 * `&role=<slug>` on a role's page (the composer picks the role's owner).
 */
export const HandOffButton = ({ label }: { label: string }) => {
  const canCreate = useCan("thread:create");
  const { orchestratorId, roleSlug } = useParams({ strict: false });
  if (!canCreate) {
    return null;
  }
  return (
    <Button asChild title={label} variant="secondary">
      <Link
        search={{
          compose: 1,
          ...(orchestratorId ? { orchestrator: orchestratorId } : {}),
          ...(roleSlug ? { role: roleSlug } : {}),
        }}
        to="/dashboard"
      >
        <Icon icon={SentIcon} />
        Hand off work
      </Link>
    </Button>
  );
};

/**
 * "Chat": a new Home chat that talks to this orchestrator or agent directly
 * (`/dashboard?with=role:<slug>`, chats.create talkTo).
 */
export const ChatWithButton = ({
  kind,
  name,
  slug,
}: {
  kind: "orchestrator" | "role";
  name: string;
  slug: string;
}) => {
  const canCreate = useCan("thread:create");
  if (!canCreate) {
    return null;
  }
  return (
    <Button asChild title={`Chat with ${name}`} variant="secondary">
      <Link search={{ with: `${kind}:${slug}` }} to="/dashboard">
        <Icon icon={MessageMultiple01Icon} />
        Chat
      </Link>
    </Button>
  );
};

interface TeammateHeaderProps {
  actions?: ReactNode;
  avatar: ReactNode;
  /** Badges after the name (Lead, Online, Working…). */
  badges?: ReactNode;
  /** Short facts: kind, model, harness. */
  meta: ReactNode[];
  name: string;
  subtitle?: ReactNode;
}

export const TeammateHeader = ({
  actions,
  avatar,
  badges,
  meta,
  name,
  subtitle,
}: TeammateHeaderProps) => (
  <div className="mb-5 flex flex-wrap items-start gap-3">
    <div className="mt-0.5 shrink-0">{avatar}</div>
    <div className="min-w-0 flex-1 basis-[280px]">
      <h1 className="flex flex-wrap items-center gap-2 text-2xl leading-[1.2] font-semibold tracking-[-0.022em] text-balance max-sm:text-xl">
        {name}
        {badges}
      </h1>
      <ul
        aria-label="About"
        className="text-fg-3 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm"
      >
        {meta.map((item, index) => (
          <li
            className="flex items-center gap-2"
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed, ordered facts
            key={index}
          >
            {index > 0 ? (
              <span aria-hidden="true" className="text-fg-4">
                ·
              </span>
            ) : null}
            {item}
          </li>
        ))}
      </ul>
      {subtitle ? (
        <p className="text-fg-2 mt-1.5 text-base">{subtitle}</p>
      ) : null}
    </div>
    {actions ? (
      <div className="ml-auto flex flex-wrap gap-1.5 max-sm:w-full">
        {actions}
      </div>
    ) : null}
  </div>
);

/** Now + Recent work on the left, Stats (and extras) in a side column. */
export const TeammateLayout = ({
  main,
  aside,
  stack = false,
}: {
  aside: ReactNode;
  main: ReactNode;
  /** One column, the stats last (a profile's side column). */
  stack?: boolean;
}) => (
  <div
    className={
      stack
        ? "flex min-w-0 flex-col gap-4"
        : "wide:grid-cols-[minmax(0,1fr)_320px] grid grid-cols-1 items-start gap-4"
    }
  >
    <div className="flex min-w-0 flex-col gap-4">{main}</div>
    <aside
      aria-label="Stats"
      className={
        stack
          ? "flex min-w-0 flex-col gap-4"
          : "wide:sticky wide:top-4 flex min-w-0 flex-col gap-4"
      }
    >
      {aside}
    </aside>
  </div>
);
