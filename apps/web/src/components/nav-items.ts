import {
  BotIcon,
  CircleUserIcon,
  CpuIcon,
  FolderGit2Icon,
  HouseIcon,
  InboxIcon,
  MessagesSquareIcon,
  PlugIcon,
  RadioIcon,
  SettingsIcon,
  SquareTerminalIcon,
} from "lucide-react";
import type { ComponentType } from "react";
import { toast } from "sonner";
import { LogoMark } from "#/components/brand/logo.tsx";

/** Settings sub-pages (DESIGN.md 10.2). */
export type SettingsPath =
  | "/settings/profile"
  | "/settings/preferences"
  | "/settings/appearance"
  | "/settings/security"
  | "/settings/workspace"
  | "/settings/members"
  | "/settings/permissions"
  | "/settings/api-tokens"
  | "/settings/mcp-server";

/** Routes under the `_app` layout. Keep in sync with `routes/_app/*.tsx`. */
export type AppPath =
  | "/dashboard"
  | "/inbox"
  | "/my-threads"
  | "/threads"
  | "/signals"
  | "/sessions"
  | "/repositories"
  | "/agents"
  | "/harnesses"
  | "/mcps"
  | "/orchestrators"
  | "/settings"
  | SettingsPath;

export type NavIcon = ComponentType<{ className?: string }>;

export interface NavItem {
  /** Second key of the `G`-then-key chord (DESIGN.md 8.3). */
  goKey?: string;
  /** A lucide icon, or the brand mark for Orchestrators (the lead is Handoff). */
  icon: NavIcon;
  label: string;
  to: AppPath;
}

/** Top of the sidebar, no group header. */
export const primaryNav: NavItem[] = [
  { label: "Home", icon: HouseIcon, to: "/dashboard", goKey: "d" },
  { label: "Inbox", icon: InboxIcon, to: "/inbox", goKey: "i" },
  { label: "My threads", icon: CircleUserIcon, to: "/my-threads", goKey: "m" },
];

export const workspaceNav: NavItem[] = [
  { label: "Threads", icon: MessagesSquareIcon, to: "/threads", goKey: "t" },
  { label: "Signals", icon: RadioIcon, to: "/signals", goKey: "a" },
  { label: "Sessions", icon: SquareTerminalIcon, to: "/sessions", goKey: "e" },
];

export const configureNav: NavItem[] = [
  { label: "Agent roles", icon: BotIcon, to: "/agents", goKey: "g" },
  { label: "Harnesses", icon: CpuIcon, to: "/harnesses", goKey: "h" },
  { label: "MCPs", icon: PlugIcon, to: "/mcps", goKey: "n" },
  { label: "Orchestrators", icon: LogoMark, to: "/orchestrators", goKey: "o" },
  {
    label: "Repositories",
    icon: FolderGit2Icon,
    to: "/repositories",
    goKey: "r",
  },
];

export const settingsNav: NavItem = {
  label: "Settings",
  icon: SettingsIcon,
  to: "/settings/workspace",
  goKey: "s",
};

/** Every `G`-chord target, used by the shortcut hook and the hint toast. */
export const goTargets: NavItem[] = [
  ...primaryNav,
  ...workspaceNav,
  ...configureNav,
  settingsNav,
];

/** Page titles for breadcrumbs, keyed by path. */
export const pageTitle: Record<AppPath, string> = {
  "/dashboard": "Home",
  "/inbox": "Inbox",
  "/my-threads": "My threads",
  "/threads": "Threads",
  "/signals": "Signals",
  "/sessions": "Sessions",
  "/repositories": "Repositories",
  "/agents": "Agent roles",
  "/harnesses": "Harnesses",
  "/mcps": "MCPs",
  "/orchestrators": "Orchestrators",
  "/settings": "Settings",
  "/settings/profile": "Profile",
  "/settings/preferences": "Preferences",
  "/settings/appearance": "Appearance",
  "/settings/security": "Security",
  "/settings/workspace": "General",
  "/settings/members": "Members",
  "/settings/permissions": "Permissions",
  "/settings/api-tokens": "API tokens",
  "/settings/mcp-server": "MCP server",
};

/** Placeholder action for things that don't exist yet. */
export const notBuiltYet = (label: string) => {
  toast(`${label} isn't built yet`);
};
