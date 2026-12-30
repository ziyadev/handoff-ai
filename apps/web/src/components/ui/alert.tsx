import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import { cn } from "cn";
import type * as React from "react";

// Recipe from DESIGN.md 5.18 (alert): bordered neutral, or a tinted fill (no
// border) for warn / danger / info / note / ok. The leading 14px icon takes the tone.
const alertVariants = cva(
  "relative flex w-full items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm [&>svg]:size-3.5 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-background text-foreground [&>svg]:text-fg-2",
        warn: "border-transparent bg-[color-mix(in_srgb,var(--amber)_12%,transparent)] text-foreground [&>svg]:text-amber",
        danger:
          "border-transparent bg-[color-mix(in_srgb,var(--red)_10%,transparent)] text-foreground [&>svg]:text-red",
        destructive:
          "border-transparent bg-[color-mix(in_srgb,var(--red)_10%,transparent)] text-foreground [&>svg]:text-red",
        info: "border-transparent bg-brand-soft text-foreground [&>svg]:text-brand",
        note: "border-transparent bg-surface-2 text-foreground [&>svg]:text-fg-3",
        ok: "border-transparent bg-[color-mix(in_srgb,var(--green)_11%,transparent)] text-foreground [&>svg]:text-green",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      className={cn(alertVariants({ variant }), className)}
      data-slot="alert"
      role="alert"
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("min-w-0 font-medium", className)}
      data-slot="alert-title"
      {...props}
    />
  );
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("text-fg-2 min-w-0 text-sm", className)}
      data-slot="alert-description"
      {...props}
    />
  );
}

function AlertAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("ml-auto flex shrink-0 items-center gap-1", className)}
      data-slot="alert-action"
      {...props}
    />
  );
}

export { Alert, AlertAction, AlertDescription, AlertTitle };
