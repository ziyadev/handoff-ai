import {
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  ComputerIcon,
  Moon02Icon,
  Sun03Icon,
  UndoIcon,
} from "@hugeicons/core-free-icons";
import { createFileRoute } from "@tanstack/react-router";
import { cn } from "cn";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useEffect } from "react";
import { toast } from "sonner";
import type { SwatchOption } from "#/components/settings/color-swatches.tsx";
import { ColorSwatches } from "#/components/settings/color-swatches.tsx";
import {
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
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
  resolveAppearance,
  useAppearanceSettings,
} from "#/lib/appearance.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { loadFont } from "#/lib/fonts.ts";
import { seo } from "#/lib/seo.ts";
import type { Theme, ThemePreference } from "#/lib/theme.ts";
import { useTheme, useThemePreference } from "#/lib/theme.ts";
import type { FontId, RadiusId, ThemeId, ThemePreset } from "#/lib/themes.ts";
import {
  FONTS,
  fontLabel,
  isDarkOnly,
  RADII,
  radiusLabel,
  THEME_PRESETS,
  THEMES,
} from "#/lib/themes.ts";

export const Route = createFileRoute("/_app/settings/appearance")({
  head: () => ({ meta: seo({ title: "Appearance" }) }),
  component: AppearanceRoute,
});

/** CSS font stacks for previewing each pairing by name (Font select). */
const fontStack: Record<FontId, string> = {
  geist: '"Geist Variable", ui-sans-serif, sans-serif',
  inter: '"Inter Variable", ui-sans-serif, sans-serif',
  plex: '"IBM Plex Sans Variable", ui-sans-serif, sans-serif',
  "public-sans": '"Public Sans Variable", ui-sans-serif, sans-serif',
  manrope: '"Manrope Variable", ui-sans-serif, sans-serif',
  jetbrains: '"JetBrains Mono Variable", ui-monospace, monospace',
  system: "ui-sans-serif, system-ui, sans-serif",
};

const prefetchAllFonts = () => {
  for (const font of FONTS) {
    loadFont(font);
  }
};

// Live mini shell (DESIGN.md "Themes" > Gallery): a `[data-theme]` subtree, so
// the CSS cascade paints it with the preset's real colour, radius and font
// tokens. No hand-written palette; avoid `dark:` utilities inside (they follow
// <html>, not this subtree).
const ThemePreview = ({
  preset,
  mode,
}: {
  mode: Theme;
  preset: ThemePreset;
}) => (
  <div
    className={cn(
      "bg-app-bg text-foreground grid h-24 grid-cols-[28%_1fr] overflow-hidden rounded-md border font-sans transition-transform group-hover:-translate-y-px",
      mode === "dark" && "dark"
    )}
    data-font={preset.font}
    data-radius={preset.radius}
    data-theme={preset.id}
  >
    <div className="bg-sidebar flex flex-col gap-1.5 border-r px-1.5 py-2 [&>i]:block [&>i]:h-[5px] [&>i]:rounded-xs">
      <i className="bg-fg-4 w-[70%]" />
      <i className="bg-brand w-[55%]" />
      <i className="bg-sidebar-accent w-[80%]" />
      <i className="bg-sidebar-accent w-[60%]" />
    </div>
    <div className="bg-background m-1.5 flex min-w-0 flex-col gap-1.5 rounded-md p-2 shadow-(--shadow-card)">
      <div className="flex items-baseline gap-1.5">
        <span className="text-[12px] leading-none font-semibold">Aa</span>
        <span className="text-fg-3 font-mono text-[11px] leading-none">
          0x1F
        </span>
        <span className="bg-green/15 text-green rounded-pill ml-auto px-1.5 text-[10px] leading-[14px] font-medium">
          Done
        </span>
      </div>
      <i className="bg-fg-2 block h-[5px] w-[75%] rounded-xs" />
      <i className="bg-border-strong block h-[5px] w-[55%] rounded-xs" />
      <span className="bg-primary text-primary-foreground mt-auto w-fit rounded-md px-2 text-[10px] leading-[16px] font-medium">
        Hand off
      </span>
    </div>
  </div>
);

const ThemeCard = ({
  preset,
  mode,
  selected,
  onSelect,
}: {
  mode: Theme;
  onSelect: (theme: ThemeId) => void;
  preset: ThemePreset;
  selected: boolean;
}) => {
  const darkOnly = isDarkOnly(preset.id);
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      if (event.target.checked) {
        onSelect(preset.id);
      }
    },
    [onSelect, preset.id]
  );
  const modeIcon = darkOnly ? Moon02Icon : Sun03Icon;
  return (
    <label
      className={cn(
        "group has-focus-visible:outline-ring hover:border-border-strong flex cursor-pointer flex-col gap-2 rounded-lg border p-2 transition-[border-color,box-shadow] has-focus-visible:outline-2 has-focus-visible:outline-offset-2",
        selected && "border-primary shadow-[0_0_0_3px_var(--brand-soft)]"
      )}
    >
      <input
        aria-label={`${preset.name} theme: ${preset.tagline}`}
        checked={selected}
        className="sr-only"
        name="theme"
        onChange={handleChange}
        type="radio"
        value={preset.id}
      />
      <ThemePreview mode={darkOnly ? "dark" : mode} preset={preset} />
      <span className="flex items-center gap-1.5 px-0.5 text-sm font-medium">
        <Icon aria-hidden className="text-fg-3 size-3.5" icon={modeIcon} />
        {preset.name}
        {selected ? (
          <Icon
            aria-hidden
            className="text-primary ml-auto size-[16px]"
            icon={CheckmarkCircle02Icon}
          />
        ) : null}
      </span>
      <span className="text-fg-3 -mt-1.5 px-0.5 text-xs">
        {fontLabel[preset.font]} · {radiusLabel[preset.radius]} ·{" "}
        {darkOnly ? "Dark only" : "Light + Dark"}
      </span>
    </label>
  );
};

const modeOptions: {
  icon: AppIcon;
  label: string;
  value: ThemePreference;
}[] = [
  { value: "light", label: "Light", icon: Sun03Icon },
  { value: "dark", label: "Dark", icon: Moon02Icon },
  { value: "system", label: "System", icon: ComputerIcon },
];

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

/** 14px square outline drawn with that radius preset's `--radius-sm`. */
const RadiusGlyph = ({ radius }: { radius: RadiusId }) => (
  <span
    aria-hidden
    className="size-3.5 rounded-sm border-[1.5px] border-current"
    data-radius={radius}
  />
);

const accentLabel = (accent: Accent) =>
  accent === "theme"
    ? "Theme default"
    : accent.charAt(0).toUpperCase() + accent.slice(1);

/** Row-level reset, shown only when the row overrides the theme. */
const ResetButton = ({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) => (
  <Button
    aria-label={`Reset ${label} to the theme default`}
    onClick={onClick}
    size="xs"
    variant="ghost"
  >
    <Icon icon={UndoIcon} />
    Reset
  </Button>
);

const OverrideRow = ({
  title,
  description,
  overridden,
  onReset,
  htmlFor,
  children,
}: {
  children: ReactNode;
  description: string;
  htmlFor?: string;
  onReset: () => void;
  overridden: boolean;
  title: string;
}) => (
  <SettingsRow description={description} htmlFor={htmlFor} title={title}>
    {overridden ? <ResetButton label={title} onClick={onReset} /> : null}
    {children}
  </SettingsRow>
);

/** Density and motion: how much fits and how much moves (both builds). */
const DensitySection = () => {
  const { appearance, setAppearance } = useAppearanceSettings();
  const { preset } = resolveAppearance(appearance);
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
        description={
          preset.density === "compact"
            ? `Row height in lists and card padding on boards. ${preset.name} suggests Compact.`
            : "Row height in lists and card padding on boards."
        }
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
  );
};

/** Light, dark or the system's: the mode switch shared by both builds. */
const ModeToggle = ({ disabled = false }: { disabled?: boolean }) => {
  const { preference, setPreference } = useThemePreference();
  const handleMode = useCallback(
    (next: string) => {
      if (next === "light" || next === "dark" || next === "system") {
        setPreference(next);
      }
    },
    [setPreference]
  );
  return (
    <ToggleGroup
      aria-label="Mode"
      disabled={disabled}
      onValueChange={handleMode}
      type="single"
      value={disabled ? "dark" : preference}
    >
      {modeOptions.map((option) => (
        <ToggleGroupItem key={option.value} value={option.value}>
          <Icon icon={option.icon} />
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
};

// DESIGN.md 10.5: the desktop app keeps Handoff's own theme; only the mode,
// density and motion are choices.
const DesktopAppearancePage = () => (
  <SettingsPage
    description="Light, dark, or follow your computer. Changes apply right away."
    title="Appearance"
  >
    <SettingsSection title="Theme">
      <SettingsRow
        description="Follow system switches with your computer's setting."
        title="Mode"
      >
        <ModeToggle />
      </SettingsRow>
    </SettingsSection>
    <DensitySection />
  </SettingsPage>
);

function AppearancePage() {
  const { theme: mode } = useTheme();
  const { appearance, setAppearance, selectTheme } = useAppearanceSettings();
  const { preset, font, radius } = resolveAppearance(appearance);
  const darkOnly = isDarkOnly(preset.id);
  const accentLocked = preset.id === "contrast";

  // Real previews: fetch the other pairings once the page is idle.
  useEffect(() => {
    const id = window.setTimeout(prefetchAllFonts, 400);
    return () => window.clearTimeout(id);
  }, []);

  const onSelectTheme = useCallback(
    (theme: ThemeId) => {
      const previous = selectTheme(theme);
      toast(`Theme set to ${THEME_PRESETS[theme].name}`, {
        id: "appearance-theme",
        action: {
          label: "Undo",
          onClick: () => setAppearance(previous),
        },
      });
    },
    [selectTheme, setAppearance]
  );

  const setFont = useCallback(
    (next: string) => {
      const value = FONTS.find((item) => item === next);
      setAppearance({ font: value === preset.font ? undefined : value });
    },
    [setAppearance, preset.font]
  );
  const setRadius = useCallback(
    (next: string) => {
      const value = RADII.find((item) => item === next);
      if (value) {
        setAppearance({
          radius: value === preset.radius ? undefined : value,
        });
      }
    },
    [setAppearance, preset.radius]
  );
  const setAccent = useCallback(
    (accent: Accent) => setAppearance({ accent }),
    [setAppearance]
  );
  const resetFont = useCallback(
    () => setAppearance({ font: undefined }),
    [setAppearance]
  );
  const resetRadius = useCallback(
    () => setAppearance({ radius: undefined }),
    [setAppearance]
  );
  const resetAccent = useCallback(
    () => setAppearance({ accent: "theme" }),
    [setAppearance]
  );
  const resetAll = useCallback(
    () =>
      setAppearance({ font: undefined, radius: undefined, accent: "theme" }),
    [setAppearance]
  );

  const swatchMode: Theme = darkOnly ? "dark" : mode;
  const themeAccent = preset.accent[swatchMode] ?? preset.accent.dark ?? "";
  const accentOptions: SwatchOption<Accent>[] = ACCENTS.map((accent) => {
    if (accent === "theme") {
      const light = preset.accent.light ?? themeAccent;
      const dark = preset.accent.dark ?? themeAccent;
      return {
        value: accent,
        label: `Theme default (${preset.name})`,
        color: `linear-gradient(135deg, ${light} 50%, ${dark} 50%)`,
        ring: themeAccent,
      };
    }
    return {
      value: accent,
      label: accentLocked
        ? "High contrast keeps its own accent"
        : accentLabel(accent),
      color: accentSwatch[accent][swatchMode],
      disabled: accentLocked,
    };
  });

  const overridden =
    appearance.font !== undefined ||
    appearance.radius !== undefined ||
    appearance.accent !== "theme";

  return (
    <SettingsPage
      description="Customize how Handoff looks. Saved to your account."
      title="Appearance"
    >
      <SettingsSection title="Theme">
        <fieldset className="m-0 mt-3 grid grid-cols-3 gap-3 border-0 p-0 max-[1100px]:grid-cols-2 max-sm:grid-cols-1">
          <legend className="sr-only">Theme</legend>
          {THEMES.map((id) => (
            <ThemeCard
              key={id}
              mode={mode}
              onSelect={onSelectTheme}
              preset={THEME_PRESETS[id]}
              selected={appearance.theme === id}
            />
          ))}
        </fieldset>
        <SettingsRow
          className="mt-2"
          description={
            darkOnly
              ? `${preset.name} is dark only.`
              : "Light, dark, or follow your system."
          }
          title="Mode"
        >
          <ModeToggle disabled={darkOnly} />
        </SettingsRow>
      </SettingsSection>

      <Collapsible className="group/customize mt-7" defaultOpen={overridden}>
        <div className="flex items-center gap-3 border-b pb-2">
          <CollapsibleTrigger className="hover:text-foreground flex items-center gap-1.5 text-base font-semibold">
            <Icon
              className="text-fg-3 size-4 transition-transform group-data-[state=open]/customize:rotate-90"
              icon={ArrowRight01Icon}
            />
            Customize this theme
          </CollapsibleTrigger>
          {overridden ? (
            <Button
              className="ml-auto"
              onClick={resetAll}
              size="xs"
              variant="link"
            >
              Reset to theme defaults
            </Button>
          ) : null}
        </div>
        <CollapsibleContent>
          <OverrideRow
            description={`Theme default: ${fontLabel[preset.font]}.`}
            htmlFor="appearance-font"
            onReset={resetFont}
            overridden={appearance.font !== undefined}
            title="Font"
          >
            <Select
              onOpenChange={prefetchAllFonts}
              onValueChange={setFont}
              value={font}
            >
              <SelectTrigger className="min-w-[180px]" id="appearance-font">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" position="popper">
                <SelectGroup>
                  {FONTS.map((item) => (
                    <SelectItem key={item} value={item}>
                      <span style={{ fontFamily: fontStack[item] }}>
                        {fontLabel[item]}
                        {item === preset.font ? " (theme)" : ""}
                      </span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </OverrideRow>
          <OverrideRow
            description={`Theme default: ${radiusLabel[preset.radius]}.`}
            onReset={resetRadius}
            overridden={appearance.radius !== undefined}
            title="Corners"
          >
            <ToggleGroup
              aria-label="Corners"
              onValueChange={setRadius}
              type="single"
              value={radius}
            >
              {RADII.map((item) => (
                <ToggleGroupItem key={item} value={item}>
                  <RadiusGlyph radius={item} />
                  {radiusLabel[item]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </OverrideRow>
          <OverrideRow
            description={
              accentLocked
                ? "High contrast keeps its own accent."
                : "Used for focus rings, links, unread marks and selection. Other colors also change primary buttons."
            }
            onReset={resetAccent}
            overridden={appearance.accent !== "theme"}
            title="Accent"
          >
            <ColorSwatches
              label="Accent color"
              onChange={setAccent}
              options={accentOptions}
              value={accentLocked ? "theme" : appearance.accent}
            />
          </OverrideRow>
        </CollapsibleContent>
      </Collapsible>

      <DensitySection />
    </SettingsPage>
  );
}

function AppearanceRoute() {
  return IS_DESKTOP ? <DesktopAppearancePage /> : <AppearancePage />;
}
