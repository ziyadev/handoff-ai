import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import { ArrowRight01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useId, useState } from "react";
import { WorkerAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { LiveBar } from "#/components/chat/chat-tasks.tsx";
import { FileKindIcon } from "#/components/files/file-glyph.tsx";
import { useFileOpener } from "#/components/files/file-opener.ts";
import { FilesScope } from "#/components/files/files-scope.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { CardStatus, TaskCardData } from "#/lib/task-cards.ts";
import { taskCardId } from "#/lib/task-cards.ts";
import type { OrchestratorIcon } from "#/lib/team-types.ts";
import { threadParam } from "#/lib/threads.ts";

// One living card per task in the Home chat: what it is, where it stands,
// what's done, what the person got, who works on it and the one next step.
// It updates in place (taskCards.forChat), so the chat needs no message pile.

type Member = TaskCardData["members"][number];
type Team = TaskCardData["teams"][number];
type Action = NonNullable<TaskCardData["action"]>;

const PILL_VARIANT: Record<CardStatus, "amber" | "blue" | "default" | "green"> =
  {
    working: "blue",
    "needs-you": "amber",
    ready: "green",
    done: "default",
    stopped: "default",
  };

const AVATAR_PX = 20;

const MemberMark = ({ member }: { member: Member }) => {
  const state = member.working ? "working" : undefined;
  if (member.kind === "team") {
    return (
      <OrchestratorAvatar
        icon={member.icon as OrchestratorIcon | undefined}
        isLead={member.isLead}
        name={member.name}
        size={AVATAR_PX}
        slug={member.slug}
        state={state}
      />
    );
  }
  return (
    <WorkerAvatar
      name={member.name}
      roleId={member.roleId}
      roleLabel={member.name}
      size={AVATAR_PX}
      state={state}
    />
  );
};

const peekOf = (member: Member) => {
  if (!member.slug || member.isLead) {
    return null;
  }
  return {
    kind: member.kind === "team" ? ("team" as const) : ("role" as const),
    slug: member.slug,
  };
};

/** An agent on the task: its mark, opening its peek when it has one. */
const MemberLink = ({
  member,
  withName,
}: {
  member: Member;
  withName?: boolean;
}) => {
  const peek = peekOf(member);
  const body = (
    <>
      <MemberMark member={member} />
      {withName ? (
        <span className="text-fg-2 truncate text-xs">{member.name}</span>
      ) : null}
    </>
  );
  const className =
    "focus-visible:ring-ring flex min-w-0 items-center gap-1.5 rounded-pill outline-none focus-visible:ring-2";
  if (!peek) {
    return (
      <span className={className} title={member.name}>
        {body}
      </span>
    );
  }
  return (
    <PeekLink
      aria-label={`Meet ${member.name}`}
      className={cn(className, "hover:text-foreground")}
      data-card-member=""
      peek={peek}
      title={member.name}
    >
      {body}
    </PeekLink>
  );
};

const TeamChip = ({ team }: { team: Team }) => (
  <PeekLink
    className="bg-surface-2 hover:bg-surface-3 focus-visible:ring-ring rounded-pill flex h-6 items-center gap-1 px-2 text-xs font-medium outline-none focus-visible:ring-2"
    data-card-team=""
    peek={{ kind: team.kind, slug: team.slug }}
  >
    <Icon className="size-3.5" icon={UserGroupIcon} />
    {team.name}
  </PeekLink>
);

const FileButton = ({ file }: { file: PresentedFile }) => {
  const opener = useFileOpener();
  const open = useCallback(() => opener?.open(file), [file, opener]);
  return (
    <button
      className="bg-surface-2 hover:bg-surface-3 focus-visible:ring-ring rounded-pill flex h-6 max-w-56 items-center gap-1 px-2 text-xs font-medium outline-none focus-visible:ring-2"
      data-card-file=""
      onClick={open}
      title={file.name}
      type="button"
    >
      <FileKindIcon className="size-3.5 shrink-0" kind={file.kind} />
      <span className="truncate">{file.name}</span>
    </button>
  );
};

const OpenFileAction = ({ label, path }: { label: string; path: string }) => {
  const opener = useFileOpener();
  const open = useCallback(() => {
    const file = opener?.fileAt(path);
    if (file) {
      opener?.open(file);
    }
  }, [opener, path]);
  return (
    <Button onClick={open} size="sm">
      {label}
    </Button>
  );
};

/** The card's one button: answer, open the result, meet the team, fix. */
const NextAction = ({
  action,
  taskKey,
}: {
  action: Action;
  taskKey: string;
}) => {
  switch (action.kind) {
    case "open-file":
      return <OpenFileAction label={action.label} path={action.path} />;
    case "peek": {
      const [kind, slug] = action.peek.split(":");
      return (
        <Button asChild size="sm">
          <PeekLink
            peek={{ kind: kind === "role" ? "role" : "team", slug: slug ?? "" }}
          >
            {action.label}
          </PeekLink>
        </Button>
      );
    }
    case "fix":
      return (
        <Button asChild size="sm">
          <Link to={action.href}>{action.label}</Link>
        </Button>
      );
    default:
      return (
        <Button asChild size="sm">
          <ThreadLink threadId={threadParam(taskKey)}>
            {action.label}
          </ThreadLink>
        </Button>
      );
  }
};

/** Sends a message in the chat the card is in (a first job). */
export const ChatSendContext = createContext<
  ((text: string) => Promise<boolean>) | null
>(null);

type Step = TaskCardData["steps"][number];

/** One step only the person can take: a box to tick and its link. */
const StepRow = ({ index, step }: { index: number; step: Step }) => {
  const [done, setDone] = useState(false);
  const toggle = useCallback(() => setDone((current) => !current), []);
  const id = useId();
  return (
    <li className="flex min-w-0 items-center gap-2" data-card-step="">
      <input
        checked={done}
        className="accent-brand size-3.5 shrink-0"
        id={id}
        onChange={toggle}
        type="checkbox"
      />
      <label
        className={cn(
          "min-w-0 flex-1 text-sm",
          done ? "text-fg-3 line-through" : "text-fg-2"
        )}
        htmlFor={id}
      >
        {`${index + 1}. ${step.text}`}
      </label>
      {step.href ? (
        <Button asChild size="xs" variant="secondary">
          <a href={step.href} rel="noopener noreferrer" target="_blank">
            Open
          </a>
        </Button>
      ) : null}
    </li>
  );
};

/** "Your steps": what only the person can do, as a short checklist. */
const YourSteps = ({
  cardKey,
  steps,
}: {
  cardKey: string;
  steps: readonly Step[];
}) => {
  if (steps.length === 0) {
    return null;
  }
  return (
    <section
      aria-label="Your steps"
      className="mx-3.5 mb-3 flex flex-col gap-1.5 rounded-lg border px-3 py-2"
    >
      <h4 className="text-fg-3 text-xs font-medium">Your steps</h4>
      <ol className="flex flex-col gap-1">
        {steps.map((step, index) => (
          <StepRow index={index} key={`${cardKey}-${step.text}`} step={step} />
        ))}
      </ol>
    </section>
  );
};

const StarterButton = ({ job, team }: { job: string; team: string }) => {
  const send = useContext(ChatSendContext);
  const [sent, setSent] = useState(false);
  const start = useCallback(async () => {
    if (!send) {
      return;
    }
    setSent(true);
    const ok = await send(`${job} (${team} team)`);
    if (!ok) {
      setSent(false);
    }
  }, [job, send, team]);
  return (
    <Button
      data-card-starter=""
      disabled={sent || !send}
      onClick={start}
      size="sm"
      variant="secondary"
    >
      {job}
    </Button>
  );
};

/** A team the task made: its agents, what each does, and first jobs. */
const NewTeams = ({
  starters,
  teams,
}: {
  starters: readonly string[];
  teams: readonly Team[];
}) => {
  const made = teams.filter((team) => (team.agents?.length ?? 0) > 0);
  if (made.length === 0) {
    return null;
  }
  return (
    <>
      {made.map((team) => (
        <section
          aria-label={`Your ${team.name} team`}
          className="mx-3.5 mb-3 flex flex-col gap-2 rounded-lg border px-3 py-2.5"
          data-card-new-team=""
          key={team.slug}
        >
          <h4 className="text-sm font-medium">{`Your ${team.name} team`}</h4>
          <ul className="flex flex-col gap-1.5">
            {(team.agents ?? []).map((agent) => (
              <li className="flex min-w-0 items-center gap-2" key={agent.slug}>
                <WorkerAvatar
                  name={agent.name}
                  roleId={agent.roleId}
                  roleLabel={agent.name}
                  size={AVATAR_PX}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{agent.name}</span>
                  <span className="text-fg-3 block truncate text-xs">
                    {agent.purpose}
                  </span>
                </span>
                <Button asChild size="xs" variant="ghost">
                  <PeekLink
                    aria-label={`Open ${agent.name}`}
                    peek={{ kind: "role", slug: agent.slug }}
                  >
                    Open
                  </PeekLink>
                </Button>
              </li>
            ))}
          </ul>
          {starters.length > 0 ? (
            <div className="flex flex-col gap-1.5 border-t pt-2">
              <p className="text-fg-3 text-xs font-medium">Start with</p>
              <div className="flex flex-wrap gap-1.5">
                {starters.map((job) => (
                  <StarterButton job={job} key={job} team={team.name} />
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ))}
    </>
  );
};

/** Files shown on the card itself; the rest are under More. */
const CARD_FILES_SHOWN = 4;

const Section = ({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) => (
  <section className="flex flex-col gap-1.5">
    <h4 className="text-fg-3 text-xs font-medium">{title}</h4>
    {children}
  </section>
);

const CardDetails = ({ card }: { card: TaskCardData }) => {
  const hasResults = card.files.length > 0 || card.teams.length > 0;
  return (
    <div className="flex flex-col gap-3 border-t px-3.5 py-3">
      {card.done.length > 0 ? (
        <Section title="What's done">
          <ul className="text-fg-2 flex flex-col gap-0.5 text-sm">
            {card.done.map((item) => (
              <li className="flex gap-1.5" key={item}>
                <span aria-hidden="true" className="text-green">
                  ✓
                </span>
                {item}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {hasResults ? (
        <Section title="What you get">
          <div className="flex flex-wrap gap-1.5">
            {card.files.map((file) => (
              <FileButton file={file} key={file.path} />
            ))}
            {card.teams.map((team) => (
              <TeamChip key={`${team.kind}:${team.slug}`} team={team} />
            ))}
          </div>
        </Section>
      ) : null}
      {card.members.length > 0 ? (
        <Section title="Your team">
          <div className="flex flex-wrap gap-x-3 gap-y-1.5">
            {card.members.map((member) => (
              <MemberLink key={member.key} member={member} withName />
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );
};

/** The task's living card, in the chat that started it. */
export const TaskStatusCard = ({ card }: { card: TaskCardData }) => {
  const detailsId = useId();
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const working = card.members.some((member) => member.working);
  const hasDetails =
    card.done.length > 0 ||
    card.files.length > 0 ||
    card.teams.length > 0 ||
    card.members.length > 0;
  return (
    <FilesScope files={card.files}>
      <article
        aria-label={`Task ${card.key}: ${card.title}`}
        className="bg-background shadow-card hover:border-border-strong group/task animate-rise-in relative my-2 ml-[34px] scroll-mt-20 overflow-hidden rounded-xl border transition-colors max-sm:ml-0"
        data-task-card={card.key}
        id={taskCardId(card.key)}
      >
        <div className="flex min-w-0 items-center gap-2 px-3.5 pt-3">
          <span
            className="min-w-0 flex-1 truncate text-base font-[450]"
            dir="auto"
          >
            {card.title}
          </span>
          <Badge
            data-card-status={card.status}
            variant={PILL_VARIANT[card.status]}
          >
            {card.statusLabel}
          </Badge>
          <ThreadLink
            aria-label={`Open ${card.key}`}
            className="text-fg-2 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring flex h-6.5 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2"
            threadId={threadParam(card.key)}
          >
            Open
            <Icon
              className="size-3.5 transition-transform duration-140 group-hover/task:translate-x-0.5"
              icon={ArrowRight01Icon}
            />
          </ThreadLink>
        </div>
        <div className="flex min-w-0 items-center gap-3 px-3.5 pt-1.5 pb-3">
          <p className="text-fg-2 min-w-0 flex-1 text-sm" data-card-next="">
            <span className="text-fg-3">Next: </span>
            {card.next}
          </p>
          {card.action ? (
            <NextAction action={card.action} taskKey={card.key} />
          ) : null}
        </div>
        {card.files.length > 0 ? (
          // What the task made, one click from the chat (not behind More).
          <div
            className="flex flex-wrap gap-1.5 px-3.5 pb-3"
            data-card-files=""
          >
            {card.files.slice(0, CARD_FILES_SHOWN).map((file) => (
              <FileButton file={file} key={file.path} />
            ))}
          </div>
        ) : null}
        <YourSteps cardKey={card.key} steps={card.steps} />
        <NewTeams starters={card.starters} teams={card.teams} />
        {hasDetails ? (
          <div className="flex min-w-0 items-center gap-2 px-3.5 pb-2.5">
            <div className="flex items-center -space-x-1">
              {card.members.slice(0, 5).map((member) => (
                <MemberLink key={member.key} member={member} />
              ))}
            </div>
            <Button
              aria-controls={detailsId}
              aria-expanded={open}
              className="text-fg-2 ml-auto"
              onClick={toggle}
              size="xs"
              variant="ghost"
            >
              {open ? "Less" : "More"}
              <Icon
                aria-hidden="true"
                className={cn(
                  "ease-out-quint size-3 transition-transform duration-200",
                  open && "rotate-90"
                )}
                icon={ArrowRight01Icon}
              />
            </Button>
          </div>
        ) : null}
        <Collapse id={detailsId} open={open}>
          <div className="min-h-0 overflow-hidden">
            <CardDetails card={card} />
          </div>
        </Collapse>
        {working ? <LiveBar className="absolute inset-x-0 bottom-0" /> : null}
      </article>
    </FilesScope>
  );
};
