import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { createContext, Fragment, useContext, useMemo } from "react";
import { WorkerAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { AppIconTile } from "#/components/apps/app-icon.tsx";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { FadingText } from "#/components/thread/fade-words.tsx";
import {
  THREAD_REF,
  ThreadRefInline,
} from "#/components/thread/thread-refs.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { markStateOf } from "#/lib/agent-marks.ts";
import { useApps } from "#/lib/artifacts.ts";
import type { MessageMention } from "#/lib/entity-mentions.ts";
import { useAgentRoles } from "#/lib/team.ts";
import type {
  AgentParticipant,
  AgentState,
  Participant,
} from "#/lib/thread-types.ts";
import {
  useViewer,
  withViewerHuman,
  withViewerMentions,
} from "#/lib/viewer.ts";

// `@handle` not glued to a word, path or email: `@repo/utils:lint` and
// `me@host` are not mentions.
const MENTION = /(?<![\w/@.])@(?<handle>[\w-]+)(?![\w/-])/gu;

const mentionTarget = (
  participant: Participant,
  slugByRoleId: ReadonlyMap<string, string>
): MentionTarget | null => {
  if (participant.kind === "human") {
    return null;
  }
  if (participant.kind === "orchestrator") {
    return participant.slug
      ? { kind: "orchestrator", slug: participant.slug }
      : null;
  }
  const slug = participant.roleId
    ? slugByRoleId.get(participant.roleId)
    : undefined;
  return slug ? { kind: "role", slug } : null;
};

const MENTION_CHIP = "text-brand bg-brand-soft rounded-sm px-[3px] font-medium";
const MENTION_LINK = `${MENTION_CHIP} transition-colors outline-none hover:bg-brand/15 hover:underline focus-visible:shadow-[0_0_0_2px_var(--ring)]`;

const MentionChip = ({
  label,
  target,
}: {
  label: string;
  target: MentionTarget | null | undefined;
}) => {
  if (target?.kind === "orchestrator") {
    return (
      <Link
        className={MENTION_LINK}
        params={{ orchestratorId: target.slug }}
        to="/orchestrators/$orchestratorId"
      >
        {label}
      </Link>
    );
  }
  if (target?.kind === "role") {
    return (
      <Link
        className={MENTION_LINK}
        params={{ roleSlug: target.slug }}
        to="/agents/$roleSlug"
      >
        {label}
      </Link>
    );
  }
  return <span className={MENTION_CHIP}>{label}</span>;
};

/** A message's @mentioned apps by handle (its stored mentions): app chips. */
const EntityMentionsContext = createContext<ReadonlyMap<
  string,
  MessageMention
> | null>(null);

/** Renders `@handle` tokens of a message's mentioned apps as chips that open them. */
export const MessageMentionsScope = ({
  children,
  mentions,
}: {
  children: ReactNode;
  mentions: readonly MessageMention[] | undefined;
}) => {
  const byHandle = useMemo(
    () =>
      mentions && mentions.length > 0
        ? new Map(
            mentions.map((mention) => [mention.handle.toLowerCase(), mention])
          )
        : null,
    [mentions]
  );
  if (!byHandle) {
    return children;
  }
  return (
    <EntityMentionsContext.Provider value={byHandle}>
      {children}
    </EntityMentionsContext.Provider>
  );
};

const APP_CHIP =
  "bg-brand-soft text-foreground inline-flex translate-y-[-1px] items-center gap-1 rounded-sm px-1 align-middle font-medium leading-[1.3]";

/**
 * A mentioned app in a sent message: its icon and its name, opening it. A
 * deleted app keeps its name, struck through, and opens nothing.
 */
const AppMentionChip = ({ mention }: { mention: MessageMention }) => {
  const { apps, isPending } = useApps();
  const live = apps.find((app) => app._id === mention.id);
  const gone = !(live || isPending);
  if (gone) {
    return (
      <span
        className={cn(APP_CHIP, "text-fg-3 bg-surface-2 line-through")}
        data-app-mention={mention.handle}
        title="This app was deleted"
      >
        {mention.label}
      </span>
    );
  }
  return (
    <Link
      className={cn(
        APP_CHIP,
        "hover:bg-brand/15 transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      )}
      data-app-mention={mention.handle}
      params={{ artifactId: mention.id }}
      title={`Open ${live?.title ?? mention.label}`}
      to="/artifacts/$artifactId"
    >
      <AppIconTile
        accent={live?.app?.accent}
        className="size-3.5 rounded-[4px] [&_svg]:size-2.5"
        icon={live?.app?.icon}
        size="sm"
      />
      {live?.title ?? mention.label}
    </Link>
  );
};

/** Where a mention chip links; null = a person or an unresolved agent (plain chip). */
type MentionTarget =
  | { kind: "orchestrator"; slug: string }
  | { kind: "role"; slug: string };

/** Handles that may render as mention chips; null = any (no thread context). */
const MentionHandlesContext = createContext<ReadonlyMap<
  string,
  MentionTarget | null
> | null>(null);

/**
 * Scopes mention chips to the handles of the thread's agents and people, so
 * other `@` text (npm scopes, decorators) stays plain. Orchestrators link to
 * their page by slug; workers link to their agent role by `roleId`.
 */
export const MentionHandlesProvider = ({
  children,
  participants,
}: {
  children: ReactNode;
  participants: ReadonlyMap<string, Participant>;
}) => {
  const { roles } = useAgentRoles();
  const handles = useMemo(() => {
    const slugByRoleId = new Map(roles.map((role) => [role._id, role.slug]));
    const map = new Map<string, MentionTarget | null>();
    for (const participant of participants.values()) {
      map.set(
        participant.handle.toLowerCase(),
        mentionTarget(participant, slugByRoleId)
      );
    }
    return map;
  }, [participants, roles]);
  return (
    <MentionHandlesContext.Provider value={handles}>
      {children}
    </MentionHandlesContext.Provider>
  );
};

export const agentStateLabel: Record<AgentState, string> = {
  working: "Working",
  "needs-you": "Needs you",
  done: "Done",
  error: "Error",
  paused: "Paused",
};

const agentStateVariant = {
  working: "amber",
  "needs-you": "brand",
  done: "green",
  error: "red",
  paused: "default",
} as const;

/** DESIGN.md 5.9 tinted badge with a leading dot; pulses while working. */
export const AgentStateChip = ({
  state,
  className,
}: {
  className?: string;
  state: AgentState;
}) => (
  <Badge className={className} variant={agentStateVariant[state]}>
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 rounded-full bg-current",
        state === "working" && "animate-pulse"
      )}
    />
    {agentStateLabel[state]}
  </Badge>
);

/** Five tones shared by agent and session states (panel rows, rails, session rows). */
export type PipTone = "working" | "attention" | "done" | "error" | "idle";

export const agentPipTone: Record<AgentState, PipTone> = {
  working: "working",
  "needs-you": "attention",
  done: "done",
  error: "error",
  paused: "idle",
};

/** Label and tone an agent shows: a recalled specialist reads "Recalled", not "Paused". */
export const agentDisplay = (
  agent: Pick<AgentParticipant, "activity" | "isLead" | "kind" | "status">
): { label: string; tone: PipTone } => {
  if (
    agent.kind === "orchestrator" &&
    !agent.isLead &&
    agent.status === "paused" &&
    agent.activity === "Recalled"
  ) {
    return { label: "Recalled", tone: "idle" };
  }
  return {
    label: agentStateLabel[agent.status],
    tone: agentPipTone[agent.status],
  };
};

/** "No CI" when the repo has none configured, else checks just haven't started. */
export const noChecksLabel = (pr: { ciNone?: boolean }) =>
  pr.ciNone ? "No CI" : "No checks yet";

const pipColor: Record<PipTone, string> = {
  working: "bg-st-progress motion-safe:animate-pulse",
  attention: "bg-brand",
  done: "bg-green",
  error: "bg-red",
  idle: "bg-fg-4",
};

/** A 6px status dot in a tone (run lists, compact rows). */
export const PipDot = ({ tone }: { tone: PipTone }) => (
  <span
    aria-hidden="true"
    className={cn("size-1.5 shrink-0 rounded-full", pipColor[tone])}
  />
);

/** Tinted badge variant for a tone (DESIGN.md 5.9). */
export const pipBadgeVariant = {
  working: "amber",
  attention: "brand",
  done: "green",
  error: "red",
  idle: "default",
} as const satisfies Record<PipTone, string>;

/**
 * An avatar with an 8px status pip at the bottom-right, ringed by the surface
 * behind it (`--pip-ring`, defaults to the background) so it reads as cut out.
 */
export const AvatarWithPip = ({
  children,
  className,
  label,
  tone,
}: {
  children: ReactNode;
  className?: string;
  /** Screen-reader state, e.g. "Working". */
  label?: string;
  tone: PipTone | undefined;
}) => (
  <span className={cn("group/pip relative inline-grid shrink-0", className)}>
    {children}
    {tone ? (
      <span
        aria-hidden="true"
        className={cn(
          // Clear of the mark, so it never covers the part that moves.
          "absolute -right-[5px] -bottom-[5px] size-2 rounded-full shadow-[0_0_0_2px_var(--pip-ring,var(--background))] transition-[box-shadow]",
          pipColor[tone]
        )}
      />
    ) : null}
    {label ? <span className="sr-only">{label}</span> : null}
  </span>
);

/** People are round photos or gradients, agents are marks. */
export const ParticipantAvatar = ({
  participant,
  showState = false,
  size = 22,
  state: heldState,
  className,
}: {
  className?: string;
  participant: Participant | undefined;
  /** Let an agent's mark show what it is doing (live lists, not history). */
  showState?: boolean;
  size?: number;
  /** A state to hold whatever the agent does now, such as an open question. */
  state?: MarkState;
}) => {
  const viewer = useViewer();
  if (!participant) {
    return null;
  }
  if (participant.kind === "human") {
    const human = withViewerHuman(participant, viewer);
    return (
      <UserAvatar
        className={className}
        color={human.color}
        image={human.image}
        name={human.name}
        size={size}
      />
    );
  }
  const state = heldState ?? (showState ? markStateOf(participant) : undefined);
  // An agent role a Home chat talks to directly: the role's own mark.
  if (participant.kind === "orchestrator" && participant.roleId) {
    return (
      <WorkerAvatar
        className={className}
        name={participant.name}
        roleId={participant.roleId}
        size={size}
        state={state}
      />
    );
  }
  if (participant.kind === "orchestrator" || !participant.harness) {
    const lead = participant.kind === "orchestrator" && participant.isLead;
    return (
      <OrchestratorAvatar
        className={className}
        icon={participant.icon}
        isLead={lead === true}
        name={participant.name}
        size={size}
        slug={participant.slug ?? participant.handle}
        state={state}
      />
    );
  }
  return (
    <WorkerAvatar
      className={className}
      name={participant.name}
      roleId={participant.roleId}
      roleLabel={participant.role}
      size={size}
      state={state}
    />
  );
};

/** Plain text with `HND-12` thread keys as links (plain when unresolved). */
const withThreadRefs = (text: string, keyPrefix: string): ReactNode[] => {
  const parts: ReactNode[] = [];
  const plain = (from: number, to: number) => (
    <FadingText key={`${keyPrefix}-text-${from}`} text={text.slice(from, to)} />
  );
  let cursor = 0;
  for (const match of text.matchAll(THREAD_REF)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      parts.push(plain(cursor, start));
    }
    parts.push(
      <ThreadRefInline
        key={`${keyPrefix}-ref-${start}`}
        label={match[0]}
        refKey={`HND-${match.groups?.n ?? ""}`}
      />
    );
    cursor = start + match[0].length;
  }
  if (cursor < text.length) {
    parts.push(plain(cursor, text.length));
  }
  return parts;
};

const withMentions = (
  text: string,
  keyPrefix: string,
  known: ReadonlyMap<string, MentionTarget | null> | null,
  apps: ReadonlyMap<string, MessageMention> | null = null
): ReactNode[] => {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(MENTION)) {
    const handle = (match.groups?.handle ?? "").toLowerCase();
    const app = apps?.get(handle);
    if (!app && known && !known.has(handle)) {
      continue;
    }
    const start = match.index ?? 0;
    if (start > cursor) {
      parts.push(
        ...withThreadRefs(text.slice(cursor, start), `${keyPrefix}-${cursor}`)
      );
    }
    parts.push(
      app ? (
        <AppMentionChip key={`${keyPrefix}-${start}`} mention={app} />
      ) : (
        <MentionChip
          key={`${keyPrefix}-${start}`}
          label={match[0]}
          target={known?.get(handle)}
        />
      )
    );
    cursor = start + match[0].length;
  }
  if (cursor < text.length) {
    parts.push(...withThreadRefs(text.slice(cursor), `${keyPrefix}-${cursor}`));
  }
  return parts;
};

const MARKDOWN_BOLD = /(?<mark>\*\*|__)(?<text>\S(?:.*?\S)?)\k<mark>/gu;
const MARKDOWN_LINK = /\[(?<text>[^\]]+)\]\([^)\s]+\)/gu;

/** One-line text shows no formatting, so its markers go too. */
const withoutMarkdown = (text: string): string =>
  text.replace(MARKDOWN_BOLD, "$<text>").replace(MARKDOWN_LINK, "$<text>");

/** `@handle` tokens render as DESIGN.md 5.9 mentions, `code` as inline mono. */
export const MessageBody = ({ body }: { body: string }) => {
  const viewer = useViewer();
  const known = useContext(MentionHandlesContext);
  const apps = useContext(EntityMentionsContext);
  // Odd segments sit between backticks.
  const segments = withViewerMentions(body, viewer).split("`");
  return (
    <>
      {segments.map((segment, index) =>
        index % 2 === 1 ? (
          <code
            className="bg-surface-2 rounded-sm px-1 font-mono text-[0.92em] tracking-[-0.01em]"
            // biome-ignore lint/suspicious/noArrayIndexKey: segments of a static string never reorder
            key={index}
          >
            {segment}
          </code>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: segments of a static string never reorder
          <Fragment key={index}>
            {withMentions(withoutMarkdown(segment), String(index), known, apps)}
          </Fragment>
        )
      )}
    </>
  );
};

/** 11px uppercase eyebrow used for panel and sheet sections. */
export const Eyebrow = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <h2
    className={cn(
      "text-fg-3 text-2xs flex items-center gap-2 font-semibold tracking-[0.06em] uppercase",
      className
    )}
  >
    {children}
  </h2>
);

export const formatUsd = (value: number) => `$${value.toFixed(2)}`;
