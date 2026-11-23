import { Moon02Icon, Sun03Icon } from "@hugeicons/core-free-icons";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { useAppearanceSettings } from "#/lib/appearance.ts";
import { useTheme } from "#/lib/theme.ts";
import { isDarkOnly, THEME_PRESETS } from "#/lib/themes.ts";

export const ThemeToggle = () => {
  const { theme, toggleTheme } = useTheme();
  const { appearance } = useAppearanceSettings();
  // Dark-only presets (DESIGN.md 14.3) keep `.dark`; the toggle explains why.
  const forced = isDarkOnly(appearance.theme);
  const toggleLabel =
    theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  const label = forced
    ? `${THEME_PRESETS[appearance.theme].name} is dark only`
    : toggleLabel;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-disabled={forced}
          aria-label={label}
          className={forced ? "cursor-not-allowed opacity-45" : undefined}
          onClick={forced ? undefined : toggleTheme}
          size="icon"
          variant="ghost"
        >
          {theme === "dark" ? (
            <Icon className="size-4" icon={Sun03Icon} />
          ) : (
            <Icon className="size-4" icon={Moon02Icon} />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
};
