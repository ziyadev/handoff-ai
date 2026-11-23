import { BotIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import type {
  SessionDriverView,
  SessionSheetData,
} from "#/components/sessions/session-types.ts";
import { pipBadgeVariant } from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { SessionDisplayInput, SessionSummary } from "#/lib/sessions.ts";
import {
  isEnded,
  remoteTargetOf,
  sessionControl,
  sessionDisplay,
} from "#/lib/sessions.ts";
import type { Participant, SessionItem } from "#/lib/thread-types.ts";

export { isLive } from "#/lib/sessions.ts";

/** DESIGN.md 5.9 tinted badge with a leading dot; pulses while running. */
export const SessionStateChip = ({
  session,
}: {
  session: SessionDisplayInput;
}) => {
  const { label, tone } = sessionDisplay(session);
  const { state } = session;
  return (
    <Badge variant={pipBadgeVariant[tone]}>
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full bg-current",
          (state === "running" || state === "starting") &&
            "motion-safe:animate-pulse"
        )}
      />
      {label}
    </Badge>
  );
};

export const isHumanDriving = (
  driver: SessionDriverView
): driver is Extract<SessionDriverView, { kind: "human" }> =>
  driver.kind === "human";

/** The signed-in viewer is the one driving (while Remote Control is live, the connected user). */
export const isSelfDriver = (driver: SessionDriverView): boolean =>
  driver.kind === "human" && driver.self;

/** First name of the person driving; "Someone" when nobody is. */
export const driverFirstName = (driver: SessionDriverView): string =>
  driver.kind === "human"
    ? (driver.name.split(" ")[0] ?? driver.name)
    : "Someone";

/** "Agent driving" or "Maya is driving" (a person took over). */
export const DriverLabel = ({
  session,
  className,
}: {
  className?: string;
  session: Pick<SessionSummary, "driver">;
}) => {
  const { driver } = session;
  if (isHumanDriving(driver)) {
    return (
      <span
        className={cn(
          "text-foreground inline-flex min-w-0 items-center gap-1.5 text-xs font-medium",
          className
        )}
      >
        <UserAvatar
          color={driver.color}
          image={driver.image}
          name={driver.name}
          size={16}
        />
        <span className="truncate">{driver.name.split(" ")[0]} is driving</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        "text-fg-3 inline-flex min-w-0 items-center gap-1.5 text-xs",
        className
      )}
    >
      <Icon aria-hidden="true" className="size-3 shrink-0" icon={BotIcon} />
      <span className="truncate">Agent driving</span>
    </span>
  );
};

/** Adapts a session (and its transcript) for the shared session views. */
export const toSessionSheetData = (
  session: SessionSummary,
  transcript: SessionItem[],
  authors?: ReadonlyMap<string, Participant>
): SessionSheetData => {
  const ended = isEnded(session.state);
  return {
    id: session.id,
    sessionId: session.id,
    agent: session.agent,
    authors,
    harness: session.harness,
    role: session.role,
    model: session.model,
    cost: session.cost,
    branch: session.branch,
    pr: session.pr,
    error: session.error,
    task: session.task,
    thread: session.thread,
    transcript,
    live: session.state === "running" || session.state === "starting",
    ended,
    canDrive: !ended,
    control: sessionControl(session.state),
    remote: remoteTargetOf({
      harnessId: session.harnessId,
      remoteControl: session.remoteControl,
      state: session.state,
    }),
    suspended: session.suspended,
    transcriptExpiresAt: session.transcriptExpiresAt,
    state: sessionDisplay(session),
    driver: session.driver,
  };
};
