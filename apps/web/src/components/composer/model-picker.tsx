import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// Composer model + effort picker (DESIGN.md 12 Composer, 5.12 menu). Callers
// pass the models for the selected harness; this stays catalog-agnostic.

export interface PickerModel {
  /** Right-aligned hint ("Most capable", "Fast"). */
  hint?: string;
  icon?: ReactNode;
  id: string;
  label: string;
}

export const EFFORTS = ["low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];

const effortLabel: Record<Effort, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

interface ModelPickerProps {
  effort: Effort;
  /** Set when the selected model takes no effort: why, shown instead of the levels. */
  effortUnavailable?: string;
  /** Heading above the models, usually the harness name. */
  heading: string;
  models: PickerModel[];
  onEffortChange: (effort: Effort) => void;
  onModelChange: (id: string) => void;
  value: string;
}

const isEffort = (value: string): value is Effort =>
  (EFFORTS as readonly string[]).includes(value);

export const ModelPicker = ({
  effort,
  effortUnavailable,
  heading,
  models,
  onEffortChange,
  onModelChange,
  value,
}: ModelPickerProps) => {
  const selected = models.find((model) => model.id === value) ?? models[0];
  const changeEffort = (next: string) => {
    if (isEffort(next)) {
      onEffortChange(next);
    }
  };

  if (!selected) {
    return null;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={
            effortUnavailable
              ? `Model: ${selected.label}`
              : `Model: ${selected.label}, ${effortLabel[effort]} effort`
          }
          className={cn(
            "hover:bg-surface-3 data-[state=open]:bg-surface-3 text-foreground inline-flex h-6.5 max-w-[220px] min-w-0 items-center gap-1.5 rounded-md px-[7px] text-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          )}
          type="button"
        >
          {selected.icon}
          <span className="truncate">{selected.label}</span>
          {effortUnavailable ? null : (
            <span className="text-fg-3 max-md:hidden">
              · {effortLabel[effort]}
            </span>
          )}
          <Icon className="text-fg-4 size-3 shrink-0" icon={ArrowDown01Icon} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[260px]">
        <DropdownMenuLabel>{heading}</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={onModelChange} value={value}>
          {models.map((model) => (
            <DropdownMenuRadioItem key={model.id} value={model.id}>
              {model.icon}
              <span className="min-w-0 flex-1 truncate">{model.label}</span>
              {model.hint ? (
                <span className="text-fg-3 shrink-0 text-xs">{model.hint}</span>
              ) : null}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Effort</DropdownMenuLabel>
        {effortUnavailable ? (
          <p className="text-fg-3 px-2 pb-1.5 text-xs">{effortUnavailable}</p>
        ) : (
          <DropdownMenuRadioGroup onValueChange={changeEffort} value={effort}>
            {EFFORTS.map((level) => (
              <DropdownMenuRadioItem key={level} value={level}>
                {effortLabel[level]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
