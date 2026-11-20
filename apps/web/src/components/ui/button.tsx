import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";
import type * as React from "react";

// Recipe from DESIGN.md 5.1 (dense: 30px default, 12.5px text, 14px icons).
// `outline` is kept as an alias of `secondary` for shadcn-generated callers.
const secondary =
  "bg-background border-border-strong text-foreground shadow-xs hover:bg-surface-2 active:bg-surface-3";

const buttonVariants = cva(
  "inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-medium text-sm outline-none transition-[background,border-color,color,box-shadow,transform] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 disabled:shadow-none aria-invalid:border-red [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:opacity-90 [&_svg:not([class*='size-'])]:size-3.5",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] hover:bg-[color-mix(in_srgb,var(--primary)_88%,var(--foreground))] active:bg-[color-mix(in_srgb,var(--primary)_78%,var(--foreground))]",
        secondary,
        outline: secondary,
        ghost:
          "text-fg-2 hover:bg-surface-2 hover:text-foreground active:bg-surface-3 data-[state=on]:bg-surface-3 data-[state=on]:text-foreground",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-[color-mix(in_oklch,var(--destructive)_88%,var(--foreground))]",
        "destructive-ghost":
          "text-red hover:bg-[color-mix(in_srgb,var(--red)_10%,transparent)]",
        link: "text-primary underline-offset-3 hover:underline",
      },
      size: {
        default: "h-7.5 px-[11px]",
        sm: "h-6.5 px-2 text-xs",
        lg: "h-9 px-3.5 text-base",
        icon: "size-7.5 text-fg-2 hover:bg-surface-2 hover:text-foreground",
        "icon-sm": "size-6.5",
        "icon-xs": "size-[22px] rounded-xs",
        "icon-lg": "size-9",
        xs: "h-[22px] gap-1 px-1.5 text-xs",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      className={cn(buttonVariants({ variant, size, className }))}
      data-size={size}
      data-slot="button"
      data-variant={variant}
      {...props}
    />
  );
}

export { Button, buttonVariants };
