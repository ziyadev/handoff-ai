"use client";

import { cn } from "cn";
import { Progress as ProgressPrimitive } from "radix-ui";
import type * as React from "react";

// Recipe from DESIGN.md 5.10: surface-3 track, primary fill via scaleX.
// Pass `indicatorClassName` to recolour (bg-amber / bg-red for usage meters).

function Progress({
  className,
  indicatorClassName,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root> & {
  indicatorClassName?: string;
}) {
  return (
    <ProgressPrimitive.Root
      className={cn(
        "relative h-1 w-full min-w-10 overflow-hidden rounded-full bg-surface-3",
        className
      )}
      data-slot="progress"
      {...props}
    >
      <ProgressPrimitive.Indicator
        className={cn(
          "h-full w-full origin-left rounded-[inherit] bg-primary transition-transform duration-300",
          indicatorClassName
        )}
        data-slot="progress-indicator"
        style={{ transform: `scaleX(${(value ?? 0) / 100})` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
