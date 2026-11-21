import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  ChevronDownIcon,
  FilePenLineIcon,
  ListChecksIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { Fragment, useCallback } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";

// Composer permission-mode picker (DESIGN.md 12 Composer). Modes follow Claude
// Code's permission modes (default / acceptEdits / plan / bypassPermissions,
// https://code.claude.com/docs/en/permission-modes). The value is the thread's
// mode (threads.setPermissionMode); the orchestrator's tools enforce it
// (packages/backend/convex/threadPermissions.ts).

export const PERMISSION_MODES = [
  "default",
  "acceptEdits",
  "plan",
  "bypassPermissions",
] as const satisfies readonly PermissionMode[];

interface ModeInfo {
  /** Destructive styling and a warning (bypass). */
  danger?: boolean;
  description: string;
  icon: LucideIcon;
  label: string;
  /** Compact trigger label. */
  short: string;
}

export const permissionModeInfo: Record<PermissionMode, ModeInfo> = {
  default: {
    label: "Ask before edits",
    short: "Ask",
    description:
      "Asks before delegating work, opening or merging PRs and changing tools.",
    icon: ShieldCheckIcon,
  },
  acceptEdits: {
    label: "Auto-accept edits",
    short: "Auto-edit",
    description:
      "Delegates and edits without asking; still asks before PRs, merges and tool changes.",
    icon: FilePenLineIcon,
  },
  plan: {
    label: "Plan mode",
    short: "Plan",
    description:
      "Investigates read-only and proposes a plan; changes nothing until you switch modes.",
    icon: ListChecksIcon,
  },
  bypassPermissions: {
    label: "Bypass permissions",
    short: "Bypass",
    description:
      "Never asks. Delegates, opens and merges PRs and changes tools unchecked.",
    icon: ShieldAlertIcon,
    danger: true,
  },
};

const isPermissionMode = (value: unknown): value is PermissionMode =>
  typeof value === "string" &&
  (PERMISSION_MODES as readonly string[]).includes(value);

export type PermissionModePickerSize = "default" | "strip";

// "default" sits in a card toolbar and drops its label below md; "strip" sits
// in the composer's docked footer strip: smaller, and always labelled.
const triggerSize: Record<PermissionModePickerSize, string> = {
  default: "h-6.5 gap-1.5 px-[7px] text-sm",
  strip: "h-6 gap-1 px-1.5 text-xs",
};
const labelSize: Record<PermissionModePickerSize, string> = {
  default: "max-md:hidden",
  strip: "",
};
const neutralHover: Record<PermissionModePickerSize, string> = {
  default: "hover:bg-surface-3 data-[state=open]:bg-surface-3",
  strip: "hover:bg-surface-2 data-[state=open]:bg-surface-2",
};

interface PermissionModePickerProps {
  /** Shows the picker disabled with this tooltip (the mode isn't applied there). */
  disabledReason?: string;
  onChange?: (mode: PermissionMode) => void;
  size?: PermissionModePickerSize;
  value: PermissionMode;
}

export const PermissionModePicker = ({
  disabledReason,
  onChange,
  size = "default",
  value: mode,
}: PermissionModePickerProps) => {
  const info = permissionModeInfo[mode];
  const Icon = info.icon;

  const change = useCallback(
    (next: string) => {
      if (!isPermissionMode(next)) {
        return;
      }
      onChange?.(next);
    },
    [onChange]
  );

  if (disabledReason) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-disabled="true"
            aria-label={`Permission mode (${disabledReason.toLowerCase()})`}
            className={cn(
              "text-fg-2 inline-flex min-w-0 cursor-default items-center rounded-md opacity-50 outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
              triggerSize[size]
            )}
            data-slot="permission-mode-picker"
            type="button"
          >
            <Icon className="size-3.5 shrink-0" />
            <span className={cn("truncate", labelSize[size])}>
              {info.short}
            </span>
            <ChevronDownIcon className="text-fg-4 size-3 shrink-0" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{disabledReason}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              aria-label={`Permission mode: ${info.label}`}
              className={cn(
                "inline-flex min-w-0 items-center rounded-md outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
                triggerSize[size],
                info.danger
                  ? "bg-red/10 text-red hover:bg-red/15 data-[state=open]:bg-red/15"
                  : cn("text-fg-2 hover:text-foreground", neutralHover[size])
              )}
              data-slot="permission-mode-picker"
              type="button"
            >
              <Icon className="size-3.5 shrink-0" />
              <span className={cn("truncate", labelSize[size])}>
                {info.short}
              </span>
              <ChevronDownIcon
                className={cn(
                  "size-3 shrink-0",
                  info.danger ? "text-red" : "text-fg-4"
                )}
              />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{info.label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align={size === "strip" ? "start" : "end"}
        className="w-[300px] max-w-[300px]"
      >
        <DropdownMenuLabel>Permission mode</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={change} value={mode}>
          {PERMISSION_MODES.map((id) => {
            const option = permissionModeInfo[id];
            const OptionIcon = option.icon;
            return (
              <Fragment key={id}>
                {option.danger ? <DropdownMenuSeparator /> : null}
                <DropdownMenuRadioItem
                  className="items-start py-1.5"
                  value={id}
                >
                  <OptionIcon
                    className={cn(
                      "mt-0.5",
                      option.danger ? "text-red" : "text-fg-2"
                    )}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span
                      className={cn(
                        "font-medium",
                        option.danger ? "text-red" : undefined
                      )}
                    >
                      {option.label}
                    </span>
                    <span className="text-fg-3 text-xs leading-snug">
                      {option.description}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              </Fragment>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
