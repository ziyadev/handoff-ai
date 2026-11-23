import {
  Alert02Icon,
  AlertCircleIcon,
  CheckmarkCircle02Icon,
  InformationCircleIcon,
  Loading03Icon,
} from "@hugeicons/core-free-icons";
import type { ToasterProps } from "sonner";
import { Toaster as Sonner } from "sonner";
import { Icon } from "#/components/ui/icon.tsx";
import { useTheme } from "#/lib/theme.ts";

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme } = useTheme();

  return (
    <Sonner
      className="toaster group"
      icons={{
        success: <Icon className="size-4" icon={CheckmarkCircle02Icon} />,
        info: <Icon className="size-4" icon={InformationCircleIcon} />,
        warning: <Icon className="size-4" icon={Alert02Icon} />,
        error: <Icon className="size-4" icon={AlertCircleIcon} />,
        loading: <Icon className="size-4 animate-spin" icon={Loading03Icon} />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      theme={theme}
      {...props}
    />
  );
};

export { Toaster };
