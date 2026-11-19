import type { LucideIcon } from "lucide-react";
import {
  BotIcon,
  CircleUserIcon,
  InboxIcon,
  ListTodoIcon,
  SettingsIcon,
} from "lucide-react";
import { toast } from "sonner";

export interface NavItem {
  icon: LucideIcon;
  label: string;
  /** Only "/" exists today; the rest are placeholders. */
  to?: "/";
}

export const primaryNav: NavItem[] = [
  { label: "Inbox", icon: InboxIcon },
  { label: "My threads", icon: CircleUserIcon },
];

export const workspaceNav: NavItem[] = [
  { label: "Threads", icon: ListTodoIcon, to: "/" },
  { label: "Agents", icon: BotIcon },
];

export const footerNav: NavItem[] = [{ label: "Settings", icon: SettingsIcon }];

/** Placeholder action for nav items that don't have a route yet. */
export const notBuiltYet = (label: string) => {
  toast(`${label} isn't built yet`);
};
