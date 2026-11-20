import { cn } from "cn";
import { Switch as SwitchPrimitive } from "radix-ui";
import type * as React from "react";

// Recipe from DESIGN.md 5.2: 30x18 track, 14px thumb travelling 12px with the
// spring curve; checked = primary.
function Switch({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "peer inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full border-0 bg-border-strong p-0.5 outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-45 data-[state=checked]:bg-primary",
        className
      )}
      data-slot="switch"
      {...props}
    >
      <SwitchPrimitive.Thumb
        className="pointer-events-none block size-3.5 rounded-full bg-background shadow-xs data-[state=checked]:bg-primary-foreground transition-transform duration-280 ease-spring data-[state=checked]:translate-x-3 data-[state=unchecked]:translate-x-0"
        data-slot="switch-thumb"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
