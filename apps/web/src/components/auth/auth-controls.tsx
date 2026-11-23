import {
  AlertCircleIcon,
  CheckmarkCircle02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type * as React from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";

/** Input restyled to DESIGN.md 5.2 (30px, 13.5px text, brand focus halo, red invalid ring). */
export function AuthInput({
  className,
  ...props
}: React.ComponentProps<typeof Input>) {
  return (
    <Input
      className={cn(
        "border-input bg-background placeholder:text-fg-3 h-7.5 rounded-md px-2.5 text-base shadow-none md:text-base",
        "hover:border-[color-mix(in_srgb,var(--border-strong)_60%,var(--fg-3))]",
        "focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)] focus-visible:ring-0",
        "aria-invalid:border-red aria-invalid:shadow-[0_0_0_3px_color-mix(in_srgb,var(--red)_10%,transparent)] aria-invalid:ring-0",
        "disabled:bg-surface-2 disabled:text-fg-3",
        className
      )}
      {...props}
    />
  );
}

/** Primary submit button; while pending the label goes transparent behind a 14px spinner (DESIGN.md 5.1). */
export function SubmitButton({
  children,
  className,
  disabled,
  pending,
  ...props
}: React.ComponentProps<typeof Button> & { pending?: boolean }) {
  return (
    <Button
      aria-busy={pending}
      className={cn("relative w-full", className)}
      size="lg"
      type="submit"
      {...props}
      disabled={pending || disabled}
    >
      <span className={cn(pending && "text-transparent")}>{children}</span>
      {pending ? (
        <span
          aria-hidden
          className={cn(
            "absolute inset-0 m-auto size-3.5 animate-spin rounded-full border-2 border-r-transparent",
            props.variant && props.variant !== "default"
              ? "border-fg-2"
              : "border-primary-foreground"
          )}
        />
      ) : null}
    </Button>
  );
}

/** Inline form-level message (DESIGN.md 5.18 alert: danger / ok). */
export function FormAlert({
  children,
  variant = "danger",
}: {
  children: React.ReactNode;
  variant?: "danger" | "ok";
}) {
  const isDanger = variant === "danger";
  const glyph = isDanger ? AlertCircleIcon : CheckmarkCircle02Icon;
  return (
    <div
      className={cn(
        "flex gap-2.5 rounded-lg px-3 py-2.5 text-sm",
        isDanger
          ? "text-foreground bg-[color-mix(in_srgb,var(--red)_10%,transparent)]"
          : "text-foreground bg-[color-mix(in_srgb,var(--green)_12%,transparent)]"
      )}
      role={isDanger ? "alert" : "status"}
    >
      <Icon
        className={cn(
          "mt-px size-3.5 shrink-0",
          isDanger ? "text-red" : "text-green"
        )}
        icon={glyph}
      />
      <div className="leading-normal">{children}</div>
    </div>
  );
}
