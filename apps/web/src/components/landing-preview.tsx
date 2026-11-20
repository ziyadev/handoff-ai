import { cn } from "cn";
import {
  ActivityIcon,
  BotIcon,
  CircleUserIcon,
  FolderKanbanIcon,
  GitPullRequestIcon,
  InboxIcon,
  LayersIcon,
  MessagesSquareIcon,
  TerminalSquareIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  AgentAvatar,
  HarnessPill,
  UserAvatar,
  WorkspaceTile,
} from "#/components/entity-avatars.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import type { EntityColor, MockThread, ThreadStatus } from "#/lib/mock-data.ts";
import { agents, harnessHue } from "#/lib/mock-data.ts";

// Marketing illustration only (the real app shows the active workspace).
const currentWorkspace: { color: EntityColor; name: string } = {
  name: "Acme Robotics",
  color: "indigo",
};

// Static, scaled-down mock of the app shell for the landing hero frame
// (DESIGN.md 9). Uses the same tokens as the real shell; nothing is interactive.

const MiniRow = ({
  active,
  children,
  icon: Icon,
  trailing,
}: {
  active?: boolean;
  children: ReactNode;
  icon: typeof InboxIcon;
  trailing?: ReactNode;
}) => (
  <div
    className={cn(
      "text-sidebar-foreground flex h-6 items-center gap-2 rounded-[5px] px-1.5 text-[11px]",
      active &&
        "bg-background text-foreground dark:bg-sidebar-accent font-medium shadow-[0_1px_2px_rgba(0,0,0,.05),0_0_0_1px_var(--border)] dark:shadow-none"
    )}
  >
    <Icon className="text-fg-4 size-3" />
    <span className="flex-1 truncate">{children}</span>
    {trailing}
  </div>
);

const Pill = ({ children }: { children: ReactNode }) => (
  <span className="bg-primary text-primary-foreground grid h-3.5 min-w-3.5 place-items-center rounded-full px-1 text-[9px] font-semibold tabular-nums">
    {children}
  </span>
);

const Eyebrow = ({ children }: { children: ReactNode }) => (
  <div className="text-fg-3 mt-2.5 px-1.5 pb-0.5 text-[9px] font-semibold tracking-[0.06em] uppercase">
    {children}
  </div>
);

const groups: { status: ThreadStatus; threads: MockThread[]; title: string }[] =
  [
    {
      title: "Running",
      status: "progress",
      threads: [
        {
          key: "HND-42",
          title: "Fix OAuth refresh loop",
          status: "progress",
          time: "now",
          harness: "Claude Code",
          cost: "$0.41",
        },
        {
          key: "HND-57",
          title: "Add workspace switcher",
          status: "progress",
          time: "4m",
          harness: "Claude Code",
          cost: "$0.08",
        },
      ],
    },
    {
      title: "Needs review",
      status: "review",
      threads: [
        {
          key: "HND-39",
          title: "Rate-limit the webhook endpoint",
          status: "review",
          time: "2h",
          harness: "Codex",
          cost: "$1.12",
        },
        {
          key: "HND-35",
          title: "Migrate avatars to tinted tiles",
          status: "review",
          time: "3h",
          harness: "Cursor",
          cost: "$0.52",
        },
        {
          key: "HND-33",
          title: "Add run cost to thread header",
          status: "review",
          time: "5h",
          harness: "Codex",
          cost: "$0.77",
        },
      ],
    },
    {
      title: "Done",
      status: "done",
      threads: [
        {
          key: "HND-31",
          title: "Dense table density pass",
          status: "done",
          time: "1d",
          harness: "Cursor",
          cost: "$0.66",
        },
      ],
    },
  ];

const feed = [
  { who: "web-builder", what: "started run on HND-42", when: "4m" },
  {
    who: "web-builder",
    what: "read 12 files in apps/web/src/auth",
    when: "3m",
  },
  { who: "web-builder", what: "edited refresh-token.ts", when: "1m" },
];

export const LandingPreview = () => (
  <div
    aria-hidden="true"
    className="grid h-full grid-cols-[168px_minmax(0,1fr)] text-[11px] select-none max-sm:grid-cols-1"
  >
    <aside className="bg-sidebar flex flex-col border-r p-1.5 max-sm:hidden">
      <div className="flex items-center gap-1.5 px-1 py-1">
        <WorkspaceTile
          color={currentWorkspace.color}
          name={currentWorkspace.name}
          size={16}
        />
        <span className="text-foreground text-xs font-semibold">
          {currentWorkspace.name}
        </span>
      </div>
      <MiniRow icon={InboxIcon} trailing={<Pill>4</Pill>}>
        Inbox
      </MiniRow>
      <MiniRow
        icon={CircleUserIcon}
        trailing={<span className="text-fg-3 text-[9px]">12</span>}
      >
        My threads
      </MiniRow>
      <MiniRow active icon={GitPullRequestIcon} trailing={<Pill>3</Pill>}>
        Needs review
      </MiniRow>
      <MiniRow
        icon={ActivityIcon}
        trailing={
          <span className="text-fg-3 flex items-center gap-1 text-[9px]">
            <span className="bg-st-progress size-1 animate-pulse rounded-full" />
            5
          </span>
        }
      >
        Active runs
      </MiniRow>
      <Eyebrow>Workspace</Eyebrow>
      <MiniRow icon={MessagesSquareIcon}>Threads</MiniRow>
      <MiniRow icon={FolderKanbanIcon}>Projects</MiniRow>
      <MiniRow
        icon={BotIcon}
        trailing={<span className="text-fg-3 text-[9px]">8</span>}
      >
        Agents
      </MiniRow>
      <MiniRow icon={TerminalSquareIcon}>Harnesses</MiniRow>
      <MiniRow icon={LayersIcon}>Views</MiniRow>
      <Eyebrow>Agents</Eyebrow>
      {agents.slice(0, 3).map((agent) => (
        <div className="flex h-6 items-center gap-2 px-1.5" key={agent.id}>
          <AgentAvatar
            harness={agent.harness}
            hue={harnessHue[agent.harness]}
            size={14}
            status={agent.status}
          />
          <span className="text-sidebar-foreground flex-1 truncate">
            {agent.name}
          </span>
          {agent.unread ? <Pill>{agent.unread}</Pill> : null}
        </div>
      ))}
      <div className="mt-auto flex items-center gap-1.5 border-t px-1 pt-1.5">
        <UserAvatar
          name="Yuzu Malik"
          presence="online"
          ringClassName="ring-sidebar"
          size={16}
        />
        <span className="text-foreground">Yuzu Malik</span>
      </div>
    </aside>

    <div className="bg-background grid min-w-0 grid-rows-[28px_minmax(0,1fr)]">
      <div className="text-fg-2 flex items-center gap-2 border-b px-3">
        <span>{currentWorkspace.name}</span>
        <span className="text-fg-4 text-[9px]">/</span>
        <span className="text-foreground font-medium">Needs review</span>
        <span className="bg-sunken ml-auto h-4 w-24 rounded-[4px] border max-sm:hidden" />
      </div>
      <div className="max-nav:grid-cols-1 grid min-h-0 grid-cols-[minmax(0,1fr)_200px]">
        <div className="min-w-0 overflow-hidden px-3 pt-1">
          {groups.map((group) => (
            <div key={group.title}>
              <div className="text-foreground flex h-6 items-center gap-1.5 border-b font-semibold">
                <StatusIcon className="size-3" status={group.status} />
                {group.title}
                <span className="text-fg-3 font-medium">
                  {group.threads.length}
                </span>
              </div>
              {group.threads.map((thread) => (
                <div
                  className="border-divider flex h-[26px] items-center gap-2 border-b"
                  key={thread.key}
                >
                  <StatusIcon className="size-3" status={thread.status} />
                  <span className="text-fg-3 font-mono text-[9px]">
                    {thread.key}
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate font-[450]",
                      thread.status === "done" && "text-fg-3 line-through"
                    )}
                  >
                    {thread.title}
                  </span>
                  {thread.harness ? (
                    <span className="scale-[0.8] max-sm:hidden">
                      <HarnessPill
                        hue={harnessHue[thread.harness]}
                        name={thread.harness}
                      />
                    </span>
                  ) : null}
                  <span className="text-fg-3 w-8 text-right text-[9px] tabular-nums">
                    {thread.cost}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="bg-background max-nav:hidden flex flex-col gap-2 border-l px-3 pt-2 shadow-[-18px_0_40px_-24px_rgba(0,0,0,.25)]">
          <div className="text-fg-3 flex items-center gap-1.5 text-[9px]">
            <span className="bg-blue size-1.5 rounded-[2px]" />
            Web app <span className="font-mono">HND-42</span>
          </div>
          <div className="text-foreground text-xs font-semibold tracking-[-0.01em]">
            Fix OAuth refresh loop
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="origin-left scale-[0.85]">
              <HarnessPill hue={harnessHue["Claude Code"]} name="Claude Code" />
            </span>
            <span className="text-fg-3 flex items-center gap-1 font-mono text-[9px]">
              <span className="bg-st-progress size-1 animate-pulse rounded-full" />
              00:04:12
            </span>
            <span className="text-fg-3 text-[9px]">$0.41</span>
          </div>
          <div className="text-foreground mt-1 font-semibold">Agent run</div>
          <ul className="before:bg-divider relative flex flex-col gap-1.5 before:absolute before:top-1 before:bottom-1 before:left-[5px] before:w-px">
            {feed.map((item) => (
              <li className="flex items-start gap-2" key={item.what}>
                <AgentAvatar
                  className="relative z-[1]"
                  harness="Claude Code"
                  hue={harnessHue["Claude Code"]}
                  size={11}
                />
                <span className="text-fg-2 min-w-0 flex-1 text-[10px]">
                  <b className="text-foreground font-medium">{item.who}</b>{" "}
                  {item.what}
                </span>
                <span className="text-fg-3 text-[9px]">{item.when}</span>
              </li>
            ))}
          </ul>
          <pre className="bg-sunken text-fg-2 rounded-md border p-2 font-mono text-[9px] leading-[1.5]">
            {
              "$ bun test auth\n✓ refresh token rotates\n✓ expired session redirects"
            }
          </pre>
        </div>
      </div>
    </div>
  </div>
);
