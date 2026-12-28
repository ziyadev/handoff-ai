import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import {
  MAIN_PERMISSION_MODES,
  PERMISSION_MODES,
} from "@handoff/backend/convex/threadPermissions";
import {
  ArrowDown01Icon,
  Briefcase01Icon,
  CheckListIcon,
  SecurityCheckIcon,
  SecurityWarningIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import {
  dontAskConfirmed,
  permissionModeInfo,
  rememberDontAsk,
} from "#/lib/permission-modes.ts";
import { useActiveWorkspace, useCan } from "#/lib/workspace.ts";

// Composer permission-mode picker (DESIGN.md 12 Composer): how much agents may
// do without asking, in plain, job-neutral words (permissionModeInfo). Three
// choices up front (Plan first, Work and ask before big steps, Don't ask);
// "Ask before every change" sits under More. The value is the thread's
// effective mode. With `defaultMode`, a mode picked here is a per-thread
// choice, and "Follow the default" clears it again. "Don't ask" is amber and
// confirmed once per workspace.

interface ModeStyle {
  /** Amber styling and a one-time confirmation (bypass). */
  caution?: boolean;
  icon: AppIcon;
}

const modeStyle: Record<PermissionMode, ModeStyle> = {
  default: { icon: SecurityCheckIcon },
  acceptEdits: { icon: Briefcase01Icon },
  plan: { icon: CheckListIcon },
  bypassPermissions: { icon: SecurityWarningIcon, caution: true },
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

/** One mode in the menu: icon, label (· Default), one plain line. */
const ModeItem = ({
  defaultMode,
  disabled,
  mode,
}: {
  defaultMode?: PermissionMode;
  disabled: boolean;
  mode: PermissionMode;
}) => {
  const option = permissionModeInfo[mode];
  const style = modeStyle[mode];
  return (
    <DropdownMenuRadioItem
      className="items-start py-1.5"
      disabled={disabled}
      value={mode}
    >
      <Icon
        className={cn("mt-0.5", style.caution ? "text-amber" : "text-fg-2")}
        icon={style.icon}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium">
          {option.label}
          {mode === defaultMode ? (
            <span className="text-fg-3 font-normal"> · Default</span>
          ) : null}
        </span>
        <span className="text-fg-3 text-xs leading-snug">
          {option.description}
        </span>
      </span>
    </DropdownMenuRadioItem>
  );
};

/** Asks once per workspace before agents may work without asking. */
const DontAskConfirm = ({
  onCancel,
  onConfirm,
  open,
}: {
  onCancel: () => void;
  onConfirm: () => void;
  open: boolean;
}) => {
  const openChange = useCallback(
    (next: boolean) => {
      if (!next) {
        onCancel();
      }
    },
    [onCancel]
  );
  return (
    <AlertDialog onOpenChange={openChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Let agents work without asking?</AlertDialogTitle>
          <AlertDialogDescription>
            They will send, publish, delete and spend without checking with you
            first. Use it for work you fully trust; you can switch back any
            time.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep asking</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Don't ask</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export const PermissionModePicker = ({
  defaultMode,
  disabledReason,
  onChange,
  overridden = false,
  size = "default",
  value: mode,
}: PermissionModePickerProps) => {
  const canDontAsk = useCan("agent:manage");
  const { workspace } = useActiveWorkspace();
  const workspaceId = workspace?.id;
  const [confirming, setConfirming] = useState(false);
  const info = permissionModeInfo[mode];
  const style = modeStyle[mode];
  const glyph = style.icon;

  const change = useCallback(
    (next: string) => {
      if (next === USE_DEFAULT) {
        onChange?.(null);
        return;
      }
      if (!isPermissionMode(next) || next === mode) {
        return;
      }
      if (next === "bypassPermissions" && !dontAskConfirmed(workspaceId)) {
        setConfirming(true);
        return;
      }
      onChange?.(next);
    },
    [mode, onChange, workspaceId]
  );
  const cancelDontAsk = useCallback(() => setConfirming(false), []);
  const confirmDontAsk = useCallback(() => {
    setConfirming(false);
    rememberDontAsk(workspaceId);
    onChange?.("bypassPermissions");
  }, [onChange, workspaceId]);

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
            <span className="truncate">{info.short}</span>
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

  const underMore = !(MAIN_PERMISSION_MODES as readonly string[]).includes(
    mode
  );

  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                aria-label={`What agents may do: ${info.label}`}
                className={cn(
                  "inline-flex min-w-0 shrink-0 items-center rounded-md outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
                  triggerSize[size],
                  style.caution
                    ? "bg-amber/10 text-amber hover:bg-amber/15 data-[state=open]:bg-amber/15"
                    : cn("text-fg-2 hover:text-foreground", neutralHover[size])
                )}
                data-slot="permission-mode-picker"
                type="button"
              >
                <Icon className="size-3.5 shrink-0" icon={glyph} />
                <span className="truncate">{info.short}</span>
                <Icon
                  className={cn(
                    "size-3 shrink-0",
                    style.caution ? "text-amber" : "text-fg-4"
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
          className="w-[320px] max-w-[calc(100vw-16px)]"
          collisionPadding={8}
        >
          <DropdownMenuLabel>What agents may do</DropdownMenuLabel>
          <DropdownMenuRadioGroup onValueChange={change} value={mode}>
            {MAIN_PERMISSION_MODES.map((id) => (
              <ModeItem
                defaultMode={defaultMode}
                disabled={id === "bypassPermissions" && !canDontAsk}
                key={id}
                mode={id}
              />
            ))}
            <DropdownMenuSeparator />
            {underMore ? (
              <ModeItem
                defaultMode={defaultMode}
                disabled={false}
                mode="default"
              />
            ) : (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="text-fg-2">
                  More
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-[300px]">
                  <ModeItem
                    defaultMode={defaultMode}
                    disabled={false}
                    mode="default"
                  />
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {defaultMode !== undefined && overridden ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuRadioItem value={USE_DEFAULT}>
                  Follow the default ({permissionModeInfo[defaultMode].short})
                </DropdownMenuRadioItem>
              </>
            ) : null}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DontAskConfirm
        onCancel={cancelDontAsk}
        onConfirm={confirmDontAsk}
        open={confirming}
      />
    </>
  );
};
