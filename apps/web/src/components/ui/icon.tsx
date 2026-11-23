import type { IconSvgElement } from "@hugeicons/react";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ComponentProps } from "react";

/**
 * Icon data from `@hugeicons/core-free-icons`. Use it wherever a prop, map or
 * config entry holds an icon (what `LucideIcon` used to type).
 */
export type AppIcon = IconSvgElement;

export type IconProps = ComponentProps<typeof HugeiconsIcon>;

/** Every icon in the app draws at this weight (24-unit grid). */
export const ICON_STROKE_WIDTH = 2.6;

/**
 * The one way to render an icon. It draws an `<svg>`, so `size-*` classes and
 * the `[&_svg]` rules on buttons, badges, alerts and menu items still apply.
 * Decorative by default: pass `aria-label` to expose it to assistive tech.
 */
export const Icon = ({
  "aria-hidden": ariaHidden,
  "aria-label": ariaLabel,
  strokeWidth = ICON_STROKE_WIDTH,
  ...props
}: IconProps) => (
  <HugeiconsIcon
    aria-hidden={ariaHidden ?? (ariaLabel ? undefined : true)}
    aria-label={ariaLabel}
    data-slot="icon"
    strokeWidth={strokeWidth}
    {...props}
  />
);
