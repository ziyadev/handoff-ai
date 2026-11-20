import { createFileRoute } from "@tanstack/react-router";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import { CircleCheckIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useCallback } from "react";
import { ColorSwatches } from "#/components/settings/color-swatches.tsx";
import {
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { Accent, Density, Motion } from "#/lib/appearance.ts";
import {
  ACCENTS,
  accentSwatch,
  useAppearanceSettings,
} from "#/lib/appearance.ts";
import { seo } from "#/lib/seo.ts";
import type { Theme, ThemePreference } from "#/lib/theme.ts";
import { useTheme, useThemePreference } from "#/lib/theme.ts";

export const Route = createFileRoute("/_app/settings/appearance")({
  head: () => ({ meta: seo({ title: "Appearance" }) }),
  component: AppearancePage,
});

// Mini-shell preview colours (DESIGN.md 2.1 light / dark surfaces).
const previewPalette: Record<
  Theme,
  { accent: string; bar: string; bg: string; side: string; text: string }
> = {
  light: {
    bg: "#fbfaf8",
    side: "#f2f1ee",
    text: "#1d1c1a",
    bar: "#e3e1dc",
    accent: "#4b5bd6",
  },
  dark: {
    bg: "#1d1d1c",
    side: "#151514",
    text: "#eceae5",
    bar: "#333230",
    accent: "#8e9af3",
  },
};

const ThemePreview = ({ theme }: { theme: Theme }) => {
  const c = previewPalette[theme];
  return (
    <div className="grid min-w-0 grid-cols-[30%_1fr]">
      <div
        className="flex flex-col gap-1 px-1.5 py-2 [&>i]:block [&>i]:h-[5px] [&>i]:rounded-[3px]"
        style={{ background: c.side }}
      >
        <i style={{ background: c.bar, width: "70%" }} />
        <i style={{ background: c.accent, width: "55%" }} />
        <i style={{ background: c.bar, width: "80%" }} />
        <i style={{ background: c.bar, width: "60%" }} />
      </div>
      <div
        className="flex flex-col gap-[5px] p-2.5 [&>i]:block [&>i]:h-[5px] [&>i]:rounded-[3px]"
        style={{ background: c.bg }}
      >
        <i style={{ background: c.text, width: "45%", height: 7 }} />
        <i style={{ background: c.bar }} />
        <i style={{ background: c.bar, width: "80%" }} />
        <i
          style={{
            background: c.accent,
            width: "30%",
            height: 10,
            marginTop: 4,
          }}
        />
      </div>
    </div>
  );
};

const themeOptions: {
  icon: LucideIcon;
  label: string;
  value: ThemePreference;
}[] = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
];

// DESIGN.md 10.3 theme cards: 84px mini-shell preview + icon label row.
const ThemeCard = ({
  option,
  selected,
  onSelect,
}: {
  onSelect: (value: ThemePreference) => void;
  option: (typeof themeOptions)[number];
  selected: boolean;
}) => {
  const select = useCallback(
    () => onSelect(option.value),
    [onSelect, option.value]
  );
  const preview =
    option.value === "system" ? (
      <div className="grid grid-cols-2">
        <ThemePreview theme="light" />
        <ThemePreview theme="dark" />
      </div>
    ) : (
      <ThemePreview theme={option.value} />
    );
  return (
    <button
      aria-pressed={selected}
      className={cn(
        "hover:border-border-strong flex flex-col gap-2 rounded-lg border p-2 text-left transition-[border-color,box-shadow]",
        selected && "border-primary shadow-[0_0_0_3px_var(--brand-soft)]"
      )}
      onClick={select}
      type="button"
    >
      <div className="h-[84px] overflow-hidden rounded-md border border-[rgba(128,128,128,0.2)] [&>*]:h-full [&>*>*]:h-full">
        {preview}
      </div>
      <span className="flex items-center gap-1.5 text-sm font-medium">
        <option.icon className="text-fg-2 size-3.5" />
        {option.label}
        {selected ? (
          <CircleCheckIcon className="text-primary ml-auto size-[15px]" />
        ) : null}
      </span>
    </button>
  );
};

const densityLabel: Record<Density, string> = {
  comfortable: "Comfortable",
  compact: "Compact",
};

const DensitySegment = ({
  label,
  value,
  onChange,
}: {
  label: string;
  onChange: (value: Density) => void;
  value: Density;
}) => {
  const handleChange = useCallback(
    (next: string) => {
      if (next === "comfortable" || next === "compact") {
        onChange(next);
      }
    },
    [onChange]
  );
  return (
    <ToggleGroup
      aria-label={label}
      onValueChange={handleChange}
      type="single"
      value={value}
    >
      {(["comfortable", "compact"] as const).map((option) => (
        <ToggleGroupItem key={option} value={option}>
          {densityLabel[option]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
};

const accentLabel = (accent: Accent) =>
  accent.charAt(0).toUpperCase() + accent.slice(1);

function AppearancePage() {
  const { theme } = useTheme();
  const { preference, setPreference } = useThemePreference();
  const { appearance, setAppearance } = useAppearanceSettings();

  const accentOptions = ACCENTS.map((accent) => ({
    value: accent,
    label: accentLabel(accent),
    color: accentSwatch[accent][theme],
  }));

  const setAccent = useCallback(
    (accent: Accent) => setAppearance({ accent }),
    [setAppearance]
  );
  const setSidebarDensity = useCallback(
    (sidebarDensity: Density) => setAppearance({ sidebarDensity }),
    [setAppearance]
  );
  const setDensity = useCallback(
    (density: Density) => setAppearance({ density }),
    [setAppearance]
  );
  const setMotion = useCallback(
    (motion: string) => {
      if (motion === "system" || motion === "reduce") {
        setAppearance({ motion: motion as Motion });
      }
    },
    [setAppearance]
  );

  return (
    <SettingsPage
      description="Customize how Handoff looks. Saved to your account."
      title="Appearance"
    >
      <SettingsSection title="Theme">
        <fieldset className="m-0 mt-3 grid grid-cols-3 gap-3 border-0 p-0 max-sm:grid-cols-1">
          <legend className="sr-only">Theme</legend>
          {themeOptions.map((option) => (
            <ThemeCard
              key={option.value}
              onSelect={setPreference}
              option={option}
              selected={preference === option.value}
            />
          ))}
        </fieldset>
      </SettingsSection>

      <SettingsSection title="Accent color">
        <SettingsRow
          description="Used for primary buttons, focus rings, and selection."
          title="Accent"
        >
          <ColorSwatches
            label="Accent color"
            onChange={setAccent}
            options={accentOptions}
            value={appearance.accent}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Density">
        <SettingsRow
          description="Compact fits more agents and projects on screen."
          title="Sidebar density"
        >
          <DensitySegment
            label="Sidebar density"
            onChange={setSidebarDensity}
            value={appearance.sidebarDensity}
          />
        </SettingsRow>
        <SettingsRow
          description="Row height in lists and card padding on boards."
          title="Thread display"
        >
          <DensitySegment
            label="Thread display"
            onChange={setDensity}
            value={appearance.density}
          />
        </SettingsRow>
        <SettingsRow
          description="Reduce animations for drawers, dialogs, and transitions."
          htmlFor="motion"
          title="Motion"
        >
          <Select onValueChange={setMotion} value={appearance.motion}>
            <SelectTrigger className="min-w-[180px]" id="motion">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" position="popper">
              <SelectGroup>
                <SelectItem value="system">Follow system</SelectItem>
                <SelectItem value="reduce">Reduce motion</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
