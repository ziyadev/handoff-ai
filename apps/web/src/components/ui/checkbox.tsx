import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import type * as React from "react";
import { Icon } from "#/components/ui/icon.tsx";

function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        "peer size-[16px] shrink-0 rounded-[4px] border-[1.5px] border-border-strong bg-background outline-none transition-[box-shadow,border-color,background-color] focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)] data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground aria-invalid:border-destructive disabled:cursor-not-allowed disabled:opacity-45",
        className
      )}
      data-slot="checkbox"
      {...props}
    >
      <CheckboxPrimitive.Indicator
        className="grid place-content-center text-current transition-none"
        data-slot="checkbox-indicator"
      >
        <Icon className="size-3" icon={Tick02Icon} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
