import {
  Add01Icon,
  BotIcon,
  KanbanIcon,
  LeftToRightListBulletIcon,
  PencilEdit02Icon,
  Pulse01Icon,
  Search01Icon,
  Settings01Icon,
  UnfoldMoreIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { WorkspaceMark } from "#/components/avatars/workspace-mark.tsx";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import type { MockColumn } from "#/components/landing/mocks/fixtures.ts";
import { BOARD_COLUMNS } from "#/components/landing/mocks/fixtures.ts";
import type { NavIcon, NavItem } from "#/components/nav-items.ts";
import { isAppIcon, primaryNav, workspaceNav } from "#/components/nav-items.ts";
import { LeadMark } from "#/components/orchestrator/lead-mark.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import {
  CARD_CLASS,
  ThreadCardBody,
} from "#/components/threads/board/thread-card.tsx";
import { buttonVariants } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// The Threads board at rest (DESIGN.md 4.1 shell, 5.5 sidebar, 5.7 board):
// a static sidebar built from the real nav items, the board top bar, and
// columns of real ThreadCardBody cards. Everything is spans and divs; the
// MockFrame around it makes the tree inert.

const NAV_ROW =
  "flex h-7.5 items-center gap-[9px] rounded-md px-2 text-base font-[450] text-sidebar-foreground [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-fg-4";
const NAV_ACTIVE =
  "bg-background text-foreground font-medium shadow-card dark:bg-sidebar-accent dark:shadow-none [&>svg]:text-fg-2";
const GROUP_LABEL =
  "text-2xs text-fg-3 mt-3.5 flex h-6 items-center px-2 font-semibold tracking-[0.06em] uppercase";

const shownConfigure: NavItem[] = [
  { label: "Agent roles", icon: BotIcon, to: "/settings/agent-roles" },
  { label: "Orchestrators", icon: LeadMark, to: "/settings/orchestrators" },
];

const NavGlyph = ({ icon }: { icon: NavIcon }) => {
  if (isAppIcon(icon)) {
    return <Icon icon={icon} />;
  }
  const Mark = icon;
  return <Mark />;
};

const NavRow = ({
  active = false,
  children,
  icon,
  label,
}: {
  active?: boolean;
  children?: ReactNode;
  icon: NavIcon;
  label: string;
}) => (
  <span className={cn(NAV_ROW, active && NAV_ACTIVE)}>
    <NavGlyph icon={icon} />
    <span className="truncate">{label}</span>
    {children}
  </span>
);

const MockSidebar = () => (
  <div className="bg-sidebar max-nav:hidden flex min-h-0 flex-col border-r">
    <div className="flex items-center gap-0.5 p-2 pb-1">
      <span className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-[5px]">
        <WorkspaceMark color="var(--brand)" seed="Acme" size={22} />
        <span className="truncate text-base font-semibold">Acme</span>
        <Icon className="text-fg-4 size-3.5 shrink-0" icon={UnfoldMoreIcon} />
      </span>
      <span className="text-fg-2 grid size-6.5 place-items-center">
        <Icon className="size-3.5" icon={Search01Icon} />
      </span>
      <span className="text-fg-2 grid size-6.5 place-items-center">
        <Icon className="size-3.5" icon={PencilEdit02Icon} />
      </span>
    </div>
    <div className="flex min-h-0 flex-1 flex-col gap-px overflow-hidden px-2 pt-1">
      {primaryNav.map((item) => (
        <NavRow
          active={item.to === "/threads"}
          icon={item.icon}
          key={item.to}
          label={item.label}
        >
          {item.to === "/inbox" ? (
            <span className="bg-primary text-2xs text-primary-foreground ml-auto grid h-4 min-w-4 place-items-center rounded-full px-1 font-semibold tabular-nums">
              2
            </span>
          ) : null}
        </NavRow>
      ))}
      <NavRow icon={Pulse01Icon} label="Working now">
        <span className="text-2xs text-fg-3 ml-auto flex items-center gap-1.5 tabular-nums">
          <span className="bg-st-progress size-1.5 animate-pulse rounded-full motion-reduce:animate-none" />
          4
        </span>
      </NavRow>
      <span className={GROUP_LABEL}>Workspace</span>
      {workspaceNav.map((item) => (
        <NavRow icon={item.icon} key={item.to} label={item.label} />
      ))}
      <span className={GROUP_LABEL}>Configure</span>
      {shownConfigure.map((item) => (
        <NavRow icon={item.icon} key={item.to} label={item.label} />
      ))}
    </div>
    <div className="border-sidebar-border border-t px-2 pt-1.5 pb-2">
      <NavRow icon={Settings01Icon} label="Settings" />
      <span className="mt-1 flex h-10 items-center gap-2 rounded-md px-1.5">
        <UserAvatar
          color="teal"
          name="Maya Chen"
          presence="online"
          ringClassName="ring-sidebar"
          size={26}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-base font-[450]">Maya Chen</span>
          <span className="text-2xs text-fg-3 truncate">maya@acme.dev</span>
        </span>
        <Icon className="text-fg-4 size-3.5 shrink-0" icon={UnfoldMoreIcon} />
      </span>
    </div>
  </div>
);

const SEGMENT =
  "rounded-pill text-fg-2 inline-flex h-6 items-center gap-[5px] px-[9px] text-xs font-medium [&>svg]:size-3.5";

const TopBar = () => (
  <div className="max-nav:px-4 flex h-[46px] shrink-0 items-center gap-1.5 border-b px-6">
    <span className="flex items-center gap-2 text-sm">
      <span className="text-fg-3 max-sm:hidden">Acme</span>
      <span className="text-fg-4 text-xs max-sm:hidden">/</span>
      <span className="text-foreground font-medium">Threads</span>
    </span>
    <span className="bg-surface-3 ml-auto inline-flex gap-0.5 rounded-md p-0.5">
      <span
        className={cn(SEGMENT, "bg-background text-foreground shadow-card")}
      >
        <Icon icon={KanbanIcon} />
        Board
      </span>
      <span className={SEGMENT}>
        <Icon icon={LeftToRightListBulletIcon} />
        List
      </span>
    </span>
    <span
      className={cn(buttonVariants({ size: "sm" }), "ml-1.5 max-sm:px-1.5")}
    >
      <Icon icon={Add01Icon} />
      <span className="max-sm:hidden">New thread</span>
    </span>
  </div>
);

const Column = ({ column }: { column: MockColumn }) => (
  <div className="border-divider bg-sunken wide:w-[calc((100cqw_-_24px)/3)] flex w-[100cqw] shrink-0 flex-col rounded-xl border sm:w-[calc(50cqw_-_6px)]">
    <div className="flex items-center gap-[7px] pt-2.5 pr-2 pb-1.5 pl-3 text-sm font-semibold">
      <StatusIcon status={column.status} />
      {column.label}
      <span className="text-fg-3 font-medium tabular-nums">
        {column.cards.length}
      </span>
    </div>
    <div className="flex flex-col gap-1.5 px-2 pt-1 pb-2">
      {column.cards.map((card) => (
        <div className={CARD_CLASS} key={card.key}>
          <ThreadCardBody card={card} />
        </div>
      ))}
    </div>
  </div>
);

export const BoardShellMock = () => (
  <div className="max-nav:grid-cols-1 grid h-full grid-cols-[220px_minmax(0,1fr)]">
    <MockSidebar />
    <div className="flex min-h-0 min-w-0 flex-col">
      <TopBar />
      <div className="max-nav:px-4 flex min-h-0 flex-1 items-start gap-3 overflow-hidden px-6 pt-3.5">
        {/* Whole columns only: one on phones (In progress), two up to 1100px
            (Todo, In progress), three on wide screens; the rest are clipped at
            the gutter as if the board were scrolled. */}
        <div className="@container min-w-0 flex-1 [clip-path:inset(0)]">
          <div className="wide:ml-0 -ml-[calc(200cqw_+_24px)] flex items-start gap-3 sm:-ml-[calc(50cqw_+_6px)]">
            {BOARD_COLUMNS.map((column) => (
              <Column column={column} key={column.status} />
            ))}
          </div>
        </div>
      </div>
    </div>
  </div>
);
