import {
  ArrowRight02Icon,
  Copy01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useEffect, useState } from "react";
import { LogoMark } from "#/components/brand/logo.tsx";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import { AuthMethodIcon } from "#/components/harnesses/harness-ui.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type {
  HarnessAuthMethod,
  HarnessDefinition,
  HarnessErrorCode,
} from "#/lib/harness-types.ts";
import { isHarnessError } from "#/lib/harness-types.ts";

// Shared pieces of the connect flow: the method picker, the failure shape and
// the helpers the live sign-in steps use (live-login-steps.tsx, token-step.tsx).

const COPIED_RESET_MS = 2000;
const TICK_MS = 1000;

export interface StepFailure {
  code: HarnessErrorCode;
  /** A page that fixes the problem (e.g. vendor security settings). */
  help?: { href: string; label: string };
  message: string;
}

export const toFailure = (error: unknown): StepFailure =>
  isHarnessError(error)
    ? { code: error.code, message: error.message }
    : { code: "network", message: "Something went wrong. Try again." };

export const MethodStep = ({
  methods,
  onChoose,
}: {
  methods: readonly HarnessAuthMethod[];
  onChoose: (method: HarnessAuthMethod) => void;
}) => {
  const choose = (method: HarnessAuthMethod) => () => onChoose(method);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-fg-2 mb-1 text-sm">
        How should Handoff authenticate? You can change this later.
      </p>
      {methods.map((method) => (
        <button
          className="group bg-background hover:border-border-strong hover:bg-surface-2 focus-visible:border-ring flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
          key={method.kind}
          onClick={choose(method)}
          type="button"
        >
          <span className="bg-surface-2 text-fg-2 grid size-8 shrink-0 place-items-center rounded-lg border">
            <AuthMethodIcon kind={method.kind} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="text-base font-medium">{method.label}</span>
              {method.recommended ? (
                <Badge variant="brand">Recommended</Badge>
              ) : null}
            </span>
            <span className="text-fg-2 block text-sm">
              {method.description}
            </span>
          </span>
          <Icon
            className="text-fg-4 group-hover:text-fg-2 size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5"
            icon={ArrowRight02Icon}
          />
        </button>
      ))}
    </div>
  );
};

export const HandshakeArt = ({
  harness,
  waiting,
}: {
  harness: HarnessDefinition;
  waiting: boolean;
}) => (
  <div aria-hidden="true" className="flex items-center justify-center gap-3">
    <LogoMark className="text-foreground" size={38} />
    <span className="flex gap-1">
      {[0, 1, 2].map((dot) => (
        <span
          className={cn(
            "bg-fg-4 size-1.5 rounded-full",
            waiting && "animate-pulse"
          )}
          key={dot}
          style={{ animationDelay: `${dot * 180}ms` }}
        />
      ))}
    </span>
    <span className="relative">
      {waiting ? (
        <span className="border-brand-line absolute -inset-1.5 animate-ping rounded-2xl border [animation-duration:1.8s]" />
      ) : null}
      <HarnessTile icon={harness.icon} size={40} />
    </span>
  </div>
);

export const useCountdown = (deadline: number | null) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [deadline]);
  return deadline === null ? 0 : deadline - now;
};

export const CopyButton = ({
  text,
  label = "Copy command",
  compact = false,
}: {
  /** Icon-only ghost button, small enough to sit inline after a code chip. */
  compact?: boolean;
  label?: string;
  text: string;
}) => {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), COPIED_RESET_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }, [text]);
  if (compact) {
    return (
      <Button
        aria-label={copied ? "Copied" : label}
        className="size-5 shrink-0 align-middle"
        onClick={copy}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        {copied ? (
          <Icon className="text-green size-3" icon={Tick02Icon} />
        ) : (
          <Icon className="size-3" icon={Copy01Icon} />
        )}
      </Button>
    );
  }
  return (
    <Button
      aria-label={copied ? "Copied" : label}
      className="shrink-0"
      onClick={copy}
      size="sm"
      variant="secondary"
    >
      {copied ? (
        <Icon className="text-green" icon={Tick02Icon} />
      ) : (
        <Icon icon={Copy01Icon} />
      )}
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </Button>
  );
};
