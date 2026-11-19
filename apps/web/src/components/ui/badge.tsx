import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";
import type * as React from "react";

// Recipes from DESIGN.md 5.9: neutral badge, tinted badges (11% fills) and the
// solid brand unread pill. `outline`/`secondary` are aliases for shadcn callers.
const neutral =
  "border-border bg-surface-2 text-fg-2 [a&]:hover:border-border-strong";

const badgeVariants = cva(
  "inline-flex h-5 w-fit shrink-0 items-center justify-center gap-[5px] whitespace-nowrap rounded-[5px] border border-transparent px-[7px] font-medium text-xs [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: neutral,
        secondary: neutral,
        outline: neutral,
        brand: "bg-brand-soft text-brand",
        green:
          "bg-[color-mix(in_srgb,var(--green)_11%,transparent)] text-green",
        amber:
          "bg-[color-mix(in_srgb,var(--amber)_12%,transparent)] text-amber",
        red: "bg-[color-mix(in_srgb,var(--red)_10%,transparent)] text-red",
        violet:
          "bg-[color-mix(in_srgb,var(--violet)_11%,transparent)] text-violet",
        destructive:
          "bg-[color-mix(in_srgb,var(--red)_10%,transparent)] text-red",
        unread:
          "h-4 min-w-4 rounded-full bg-primary px-1 font-semibold text-2xs text-primary-foreground tabular-nums",
        ghost: "text-fg-2 [a&]:hover:bg-surface-2",
        link: "text-primary underline-offset-3 [a&]:hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span";

  return (
    <Comp
      className={cn(badgeVariants({ variant }), className)}
      data-slot="badge"
      data-variant={variant}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
