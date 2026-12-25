import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import {
  PERMISSION_MODES,
  PERMISSION_MODE_INFO as SHARED_MODE_INFO,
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
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { useCan } from "#/lib/workspace.ts";

/**
 * The shared mode wording; the desktop app has no pull requests or checks:
 * agents hand back a branch that gets merged into the folder.
 */
const PERMISSION_MODE_INFO: typeof SHARED_MODE_INFO = IS_DESKTOP
  ? {
      ...SHARED_MODE_INFO,
      acceptEdits: {
        ...SHARED_MODE_INFO.acceptEdits,
        description:
          "Edits code on its own. Asks before merging into the folder and other tools.",
      },
      bypassPermissions: {
        ...SHARED_MODE_INFO.bypassPermissions,
        description: "Does everything on its own, merging into the folder too.",
      },
    }
  : SHARED_MODE_INFO;

// Composer permission-mode picker (DESIGN.md 12 Composer): how much agents may
// do without asking, in plain words (PERMISSION_MODE_INFO). The value is
// the thread's effective mode. With `defaultMode`, a mode picked here is a
// per-thread choice, and "Follow the default" clears it again.

interface ModeStyle {
  /** Destructive styling and a warning (bypass). */
  danger?: boolean;
  icon: AppIcon;
}

const modeStyle: Record<PermissionMode, ModeStyle> = {
  default: { icon: SecurityCheckIcon },
  acceptEdits: { icon: FileEditIcon },
  plan: { icon: CheckListIcon },
  bypassPermissions: { icon: SecurityWarningIcon, danger: true },
};

/** Radio value of the "Follow the default" item. */
const USE_DEFAULT = "__default__";

const isPermissionMode = (value: unknown): value is PermissionMode =>
  typeof value === "string" &&
  (PERMISSION_MODES as readonly string[]).includes(value);

export type PermissionModePickerSize = "default" | "strip";

// "default" sits in a card toolbar; "strip" sits in the composer's docked
// footer strip and is smaller.
const triggerSize: Record<PermissionModePickerSize, string> = {
  default: "h-6.5 gap-1.5 px-[7px] text-sm",
  strip: "h-6 gap-1 px-1.5 text-xs",
};
const neutralHover: Record<PermissionModePickerSize, string> = {
  default: "hover:bg-surface-3 data-[state=open]:bg-surface-3",
  strip: "hover:bg-surface-2 data-[state=open]:bg-surface-2",
};

interface PermissionModePickerProps {
  /** The lead's default mode; an overridden mode can go back to it. */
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
  const canNeverAsk = useCan("agent:manage");
  const info = PERMISSION_MODE_INFO[mode];
  const style = modeStyle[mode];
  const glyph = style.icon;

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
            aria-label={`What agents may do (${disabledReason.toLowerCase()})`}
            className={cn(
              "text-fg-2 inline-flex min-w-0 cursor-default items-center rounded-md opacity-50 outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
              triggerSize[size]
            )}
            data-slot="permission-mode-picker"
            type="button"
          >
            <Icon className="size-3.5 shrink-0" icon={glyph} />
            <span className="truncate">{info.label}</span>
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
              aria-label={`What agents may do: ${info.label}`}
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
              <span className="truncate">{info.label}</span>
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
        <TooltipContent>{info.description}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        className="w-[300px] max-w-[calc(100vw-16px)]"
        collisionPadding={8}
      >
        <DropdownMenuLabel>What agents may do</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={change} value={mode}>
          {PERMISSION_MODES.map((id) => {
            const option = PERMISSION_MODE_INFO[id];
            const optionStyle = modeStyle[id];
            const OptionIcon = optionStyle.icon;
            return (
              <Fragment key={id}>
                {optionStyle.danger ? <DropdownMenuSeparator /> : null}
                <DropdownMenuRadioItem
                  className="items-start py-1.5"
                  disabled={optionStyle.danger === true && !canNeverAsk}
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
                      {id === defaultMode ? (
                        <span className="text-fg-3 font-normal">
                          {" "}
                          · Default
                        </span>
                      ) : null}
                    </span>
                    <span className="text-fg-3 text-xs leading-snug">
                      {option.description}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              </Fragment>
            );
          })}
          {defaultMode !== undefined && overridden ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuRadioItem value={USE_DEFAULT}>
                Follow the default ({PERMISSION_MODE_INFO[defaultMode].label})
              </DropdownMenuRadioItem>
            </>
          ) : null}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
