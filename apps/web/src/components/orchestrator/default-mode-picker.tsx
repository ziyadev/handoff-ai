import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import {
  PERMISSION_MODE_INFO,
  PERMISSION_MODES,
} from "@handoff/backend/convex/threadPermissions";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  FilePenLineIcon,
  ListChecksIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useCallback, useId } from "react";

const modeIcon: Record<PermissionMode, LucideIcon> = {
  plan: ListChecksIcon,
  default: ShieldCheckIcon,
  acceptEdits: FilePenLineIcon,
  bypassPermissions: ShieldAlertIcon,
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
  const info = PERMISSION_MODE_INFO[mode];
  const Icon = modeIcon[mode];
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
          aria-hidden="true"
          className={cn("size-3.5", danger ? "text-red" : "text-fg-2")}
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
            "grid size-[15px] place-items-center rounded-full border-[1.5px]",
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
