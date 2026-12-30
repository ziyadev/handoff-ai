import type { AppLanguage } from "@handoff/backend/convex/appModel";
import { useCallback } from "react";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";

// The app's languages as a segmented control (DESIGN.md 5.3) in its header:
// each named in itself, so anyone finds their own.

export const LanguageSwitcher = ({
  current,
  dir,
  label,
  languages,
  onChange,
}: {
  current: string;
  dir?: "ltr" | "rtl";
  label: string;
  languages: readonly AppLanguage[];
  onChange: (code: string) => void;
}) => {
  const onValue = useCallback(
    (next: string) => {
      if (next) {
        onChange(next);
      }
    },
    [onChange]
  );
  return (
    <ToggleGroup
      aria-label={label}
      className="bg-surface-3 w-fit shrink-0 gap-0.5 rounded-md p-0.5"
      data-slot="app-languages"
      dir={dir}
      onValueChange={onValue}
      type="single"
      value={current}
    >
      {languages.map((each) => (
        <ToggleGroupItem
          className="text-fg-2 hover:text-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-card rounded-pill h-6 px-[9px] text-xs font-medium"
          key={each.code}
          lang={each.code}
          value={each.code}
        >
          {each.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
};
