import { cn } from "cn";
import type * as React from "react";

// Recipe from DESIGN.md 5.2: 30px tall, strong border, brand-soft focus halo.
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-7.5 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-base text-foreground outline-none transition-[border-color,box-shadow] placeholder:text-fg-3 hover:border-[color-mix(in_srgb,var(--border-strong)_60%,var(--fg-3))] disabled:pointer-events-none disabled:bg-surface-2 disabled:text-fg-3 file:inline-flex file:h-6.5 file:border-0 file:bg-transparent file:font-medium file:text-sm",
        "focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]",
        "aria-invalid:border-red aria-invalid:shadow-[0_0_0_3px_color-mix(in_srgb,var(--red)_10%,transparent)]",
        className
      )}
      data-slot="input"
      // Arabic or Hebrew typed here reads right to left.
      dir="auto"
      type={type}
      {...props}
    />
  );
}

export { Input };
