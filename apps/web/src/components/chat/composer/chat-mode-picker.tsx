import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import {
  ArrowDown01Icon,
  EyeIcon,
  FileEditIcon,
  SecurityCheckIcon,
  SquareUnlock02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { useCan } from "#/lib/workspace.ts";

// How much Handoff and the agents it starts may do in this chat without
// asking, in a chat's words (the thread permission modes underneath,
// threadPermissions.ts). Chats start on Full access when the member may give
// it (chats.create).

interface ChatMode {
  description: string;
  icon: AppIcon;
  id: PermissionMode;
  label: string;
}

/** Most to least permissive: the menu's order. */
export const CHAT_MODES: readonly ChatMode[] = [
  {
    id: "bypassPermissions",
    label: "Full access",
    description:
      "Works on its own start to finish, merging into the folder too.",
    icon: SquareUnlock02Icon,
  },
  {
    id: "acceptEdits",
    label: "Edit, ask to merge",
    description: "Edits on its own. Asks before merging or using other tools.",
    icon: FileEditIcon,
  },
  {
    id: "default",
    label: "Ask before edits",
    description: "Checks with you before every step that changes something.",
    icon: SecurityCheckIcon,
  },
  {
    id: "plan",
    label: "Read-only",
    description: "Looks around and writes a plan. Changes nothing.",
    icon: EyeIcon,
  },
];

const modeOf = (id: PermissionMode): ChatMode =>
  CHAT_MODES.find((mode) => mode.id === id) ?? (CHAT_MODES[0] as ChatMode);

const isMode = (value: string): value is PermissionMode =>
  CHAT_MODES.some((mode) => mode.id === value);

interface ChatModePickerProps {
  onChange: (mode: PermissionMode) => void;
  value: PermissionMode | undefined;
}

export const ChatModePicker = ({ onChange, value }: ChatModePickerProps) => {
  const canFullAccess = useCan("agent:manage");
  const change = useCallback(
    (next: string) => {
      if (isMode(next)) {
        onChange(next);
      }
    },
    [onChange]
  );
  if (!value) {
    return null;
  }
  const mode = modeOf(value);
  const full = value === "bypassPermissions";
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              aria-label={`Permissions: ${mode.label}`}
              className={cn(
                "inline-flex h-7 min-w-0 items-center gap-1.5 rounded-full px-2.5 text-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
                full
                  ? "text-amber bg-amber/10 hover:bg-amber/15 data-[state=open]:bg-amber/15"
                  : "text-fg-2 hover:text-foreground hover:bg-surface-2 data-[state=open]:bg-surface-2"
              )}
              data-slot="composer-mode"
              type="button"
            >
              <Icon className="size-3.5 shrink-0" icon={mode.icon} />
              <span className="truncate max-md:hidden">{mode.label}</span>
              <Icon
                className={cn(
                  "size-3 shrink-0",
                  full ? "text-amber/70" : "text-fg-4"
                )}
                icon={ArrowDown01Icon}
              />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{mode.description}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        className="w-[310px] max-w-[calc(100vw-16px)]"
        collisionPadding={8}
        side="top"
      >
        <DropdownMenuLabel>What Handoff may do in this chat</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={change} value={value}>
          {CHAT_MODES.map((option) => (
            <DropdownMenuRadioItem
              className="items-start py-1.5"
              disabled={option.id === "bypassPermissions" && !canFullAccess}
              key={option.id}
              value={option.id}
            >
              <Icon className="text-fg-2 mt-0.5" icon={option.icon} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium">{option.label}</span>
                <span className="text-fg-3 text-xs leading-snug">
                  {option.description}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
