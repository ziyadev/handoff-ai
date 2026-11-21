import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  ChevronDownIcon,
  FilePenLineIcon,
  ListChecksIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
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
import { useCurrentUser } from "#/lib/auth-user.ts";

// Composer permission-mode picker (DESIGN.md 12 Composer). Modes follow Claude
// Code's permission modes (default / acceptEdits / plan / bypassPermissions,
// https://code.claude.com/docs/en/permission-modes). Mock state: the last
// choice is kept per user in localStorage until agents read it from a backend.

export const PERMISSION_MODES = [
  "default",
  "acceptEdits",
  "plan",
  "bypassPermissions",
] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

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
    description: "Asks before editing files or running commands.",
    icon: ShieldCheckIcon,
  },
  acceptEdits: {
    label: "Auto-accept edits",
    short: "Auto-edit",
    description: "Edits files without asking; still asks before commands.",
    icon: FilePenLineIcon,
  },
  plan: {
    label: "Plan mode",
    short: "Plan",
    description: "Reads and proposes a plan; changes nothing until approved.",
    icon: ListChecksIcon,
  },
  bypassPermissions: {
    label: "Bypass permissions",
    short: "Bypass",
    description: "Never asks. Edits, commands and network run unchecked.",
    icon: ShieldAlertIcon,
    danger: true,
  },
};

const DEFAULT_MODE: PermissionMode = "default";
const STORAGE_PREFIX = "handoff:permission-mode";

const isPermissionMode = (value: unknown): value is PermissionMode =>
  typeof value === "string" &&
  (PERMISSION_MODES as readonly string[]).includes(value);

const readMode = (key: string): PermissionMode => {
  try {
    const stored = window.localStorage.getItem(key);
    return isPermissionMode(stored) ? stored : DEFAULT_MODE;
  } catch {
    return DEFAULT_MODE;
  }
};

/** The viewer's last permission mode (mock, localStorage per user). */
export const usePermissionMode = () => {
  const { email } = useCurrentUser();
  const key = `${STORAGE_PREFIX}:${email || "anon"}`;
  const [mode, setModeState] = useState<PermissionMode>(DEFAULT_MODE);

  // Read after mount so server and first client render match.
  useEffect(() => {
    setModeState(readMode(key));
  }, [key]);

  const setMode = useCallback(
    (next: PermissionMode) => {
      setModeState(next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Storage can be blocked; the choice still applies to this page.
      }
    },
    [key]
  );

  return [mode, setMode] as const;
};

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
  /** Controlled value; omit to use the per-user mock state. */
  onChange?: (mode: PermissionMode) => void;
  size?: PermissionModePickerSize;
  value?: PermissionMode;
}

export const PermissionModePicker = ({
  disabledReason,
  onChange,
  size = "default",
  value,
}: PermissionModePickerProps) => {
  const [stored, setStored] = usePermissionMode();
  const mode = value ?? stored;
  const info = permissionModeInfo[mode];
  const Icon = info.icon;

  const change = useCallback(
    (next: string) => {
      if (!isPermissionMode(next)) {
        return;
      }
      setStored(next);
      onChange?.(next);
    },
    [onChange, setStored]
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
