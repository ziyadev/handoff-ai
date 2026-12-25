import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { PERMISSION_MODES } from "@handoff/backend/convex/threadPermissions";
import {
  CheckListIcon,
  FileEditIcon,
  SecurityCheckIcon,
  SecurityWarningIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useId } from "react";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { permissionModeInfo } from "#/lib/permission-modes.ts";

const modeIcon: Record<PermissionMode, AppIcon> = {
  plan: CheckListIcon,
  default: SecurityCheckIcon,
  acceptEdits: FileEditIcon,
  bypassPermissions: SecurityWarningIcon,
};

const ModeCard = ({
  mode,
  checked,
  name,
  onSelect,
}: {
  checked: boolean;
  mode: PermissionMode;
  name: string;
  onSelect: (mode: PermissionMode) => void;
}) => {
  const select = useCallback(() => onSelect(mode), [mode, onSelect]);
  const info = permissionModeInfo[mode];
  const danger = mode === "bypassPermissions";
  return (
    <label
      className={cn(
        "relative flex cursor-pointer flex-col gap-1.5 rounded-xl border p-3 transition-colors",
        "has-[:disabled]:pointer-events-none has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:bg-surface-2 hover:border-border-strong"
      )}
    >
      <span className="flex items-center gap-2">
        <Icon
          className={cn("size-3.5", danger ? "text-red" : "text-fg-2")}
          icon={modeIcon[mode]}
        />
        <span
          className={cn(
            "flex-1 text-base font-medium",
            danger ? "text-red" : undefined
          )}
        >
          {info.label}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            "grid size-[16px] place-items-center rounded-full border-[1.5px]",
            checked ? "border-primary" : "border-border-strong"
          )}
        >
          {checked ? (
            <span className="bg-primary size-[7px] rounded-full" />
          ) : null}
        </span>
        <input
          checked={checked}
          className="sr-only"
          name={name}
          onChange={select}
          type="radio"
          value={mode}
        />
      </span>
      <span className="text-fg-2 text-sm leading-normal">
        {info.description}
      </span>
    </label>
  );
};

export const DefaultModePicker = ({
  value,
  onChange,
  readOnly = false,
}: {
  onChange: (value: PermissionMode) => void;
  readOnly?: boolean;
  value: PermissionMode;
}) => {
  const name = useId();
  return (
    <fieldset
      className="grid gap-2.5 border-0 p-0 md:grid-cols-2"
      disabled={readOnly}
    >
      <legend className="sr-only">Default permission mode</legend>
      {PERMISSION_MODES.map((mode) => (
        <ModeCard
          checked={value === mode}
          key={mode}
          mode={mode}
          name={name}
          onSelect={onChange}
        />
      ))}
    </fieldset>
  );
};
