import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import {
  PERMISSION_MODE_INFO,
  PERMISSION_MODES,
} from "@handoff/backend/convex/threadPermissions";
import {
  ArrowDown01Icon,
  CheckListIcon,
  FileEditIcon,
  SecurityCheckIcon,
  SecurityWarningIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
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
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";

// Composer permission-mode picker (DESIGN.md 12 Composer). Modes follow Claude
// Code's permission modes (default / acceptEdits / plan / bypassPermissions,
// https://code.claude.com/docs/en/permission-modes). The value is the thread's
// effective mode. With `defaultMode`, a mode picked here is a per-thread
// override and "Use default" clears it (threads.setPermissionMode).

interface ModeStyle {
  /** Destructive styling and a warning (bypass). */
  danger?: boolean;
  icon: AppIcon;
}

// Labels, short labels and descriptions come from the backend's shared copy
// (PERMISSION_MODE_INFO) so this picker and the orchestrator's default-mode
// setting can never disagree; only icons and danger styling live here.
const modeStyle: Record<PermissionMode, ModeStyle> = {
  default: { icon: SecurityCheckIcon },
  acceptEdits: { icon: FileEditIcon },
  plan: { icon: CheckListIcon },
  bypassPermissions: { icon: SecurityWarningIcon, danger: true },
};

/** Radio value of the "follow the orchestrator's default" item. */
const USE_DEFAULT = "__default__";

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
  /** The lead's default mode; enables the "Use default" item. */
  defaultMode?: PermissionMode;
  /** Shows the picker disabled with this tooltip (the mode isn't applied there). */
  disabledReason?: string;
  /** A mode, or null to follow the default again. */
  onChange?: (mode: PermissionMode | null) => void;
  /** True when `value` was picked on the thread rather than inherited. */
  overridden?: boolean;
  size?: PermissionModePickerSize;
  /** The effective mode. */
  value: PermissionMode;
}

export const PermissionModePicker = ({
  defaultMode,
  disabledReason,
  onChange,
  overridden = false,
  size = "default",
  value: mode,
}: PermissionModePickerProps) => {
  const info = PERMISSION_MODE_INFO[mode];
  const style = modeStyle[mode];
  const glyph = style.icon;
  const followsDefault = defaultMode !== undefined && !overridden;
  const tooltipText = followsDefault
    ? `${info.label} (orchestrator default)`
    : info.label;
  let ariaState = "";
  if (defaultMode !== undefined) {
    ariaState = overridden
      ? " (overridden on this thread)"
      : " (orchestrator default)";
  }
  let radioValue: string = mode;
  if (defaultMode !== undefined && !overridden) {
    radioValue = USE_DEFAULT;
  }

  const change = useCallback(
    (next: string) => {
      if (next === USE_DEFAULT) {
        onChange?.(null);
        return;
      }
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
            <Icon className="size-3.5 shrink-0" icon={glyph} />
            <span className={cn("truncate", labelSize[size])}>
              {info.short}
            </span>
            <Icon
              className="text-fg-4 size-3 shrink-0"
              icon={ArrowDown01Icon}
            />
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
              aria-label={`Permission mode: ${info.label}${ariaState}`}
              className={cn(
                "inline-flex min-w-0 items-center rounded-md outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
                triggerSize[size],
                style.danger
                  ? "bg-red/10 text-red hover:bg-red/15 data-[state=open]:bg-red/15"
                  : cn("text-fg-2 hover:text-foreground", neutralHover[size])
              )}
              data-slot="permission-mode-picker"
              type="button"
            >
              <Icon className="size-3.5 shrink-0" icon={glyph} />
              <span className={cn("truncate", labelSize[size])}>
                {info.short}
              </span>
              {followsDefault ? (
                <span
                  className={cn(
                    "text-fg-4 text-xs font-normal",
                    labelSize[size]
                  )}
                >
                  (default)
                </span>
              ) : null}
              <Icon
                className={cn(
                  "size-3 shrink-0",
                  style.danger ? "text-red" : "text-fg-4"
                )}
                icon={ArrowDown01Icon}
              />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{tooltipText}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align={size === "strip" ? "start" : "end"}
        className="w-[300px] max-w-[300px]"
      >
        <DropdownMenuLabel>Permission mode</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={change} value={radioValue}>
          {defaultMode === undefined ? null : (
            <>
              <DropdownMenuRadioItem className="py-1.5" value={USE_DEFAULT}>
                <span className="font-medium">
                  {`Use default · ${PERMISSION_MODE_INFO[defaultMode].label}`}
                </span>
              </DropdownMenuRadioItem>
              <DropdownMenuSeparator />
            </>
          )}
          {PERMISSION_MODES.map((id) => {
            const option = PERMISSION_MODE_INFO[id];
            const optionStyle = modeStyle[id];
            const OptionIcon = optionStyle.icon;
            return (
              <Fragment key={id}>
                {optionStyle.danger ? <DropdownMenuSeparator /> : null}
                <DropdownMenuRadioItem
                  className="items-start py-1.5"
                  value={id}
                >
                  <Icon
                    className={cn(
                      "mt-0.5",
                      optionStyle.danger ? "text-red" : "text-fg-2"
                    )}
                    icon={OptionIcon}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span
                      className={cn(
                        "font-medium",
                        optionStyle.danger ? "text-red" : undefined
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
