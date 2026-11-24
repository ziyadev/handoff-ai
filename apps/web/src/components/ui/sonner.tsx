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
          "--normal-bg": "var(--foreground)",
          "--normal-text": "var(--fg-inv)",
          "--normal-border": "transparent",
          "--border-radius": "var(--radius-lg)",
        } as React.CSSProperties
      }
      theme={theme}
      toastOptions={{
        classNames: {
          toast: "min-h-10! gap-2! px-3! py-2! text-sm! font-sans! shadow-pop!",
          title: "text-fg-inv! font-medium!",
          description: "text-fg-inv/70!",
          actionButton:
            "rounded-md! bg-fg-inv/15! text-fg-inv! text-xs! font-medium!",
          cancelButton:
            "rounded-md! bg-transparent! text-fg-inv/70! text-xs! font-medium!",
          closeButton:
            "bg-foreground! text-fg-inv! border-fg-inv/20! hover:bg-surface-3! hover:text-foreground!",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
