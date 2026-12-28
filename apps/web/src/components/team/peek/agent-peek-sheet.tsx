import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  ArrowUpRight01Icon,
  Cancel01Icon,
} from "@hugeicons/core-free-icons";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { PeekBody } from "#/components/team/peek/agent-peek.tsx";
import { usePeekOrder } from "#/components/team/peek/use-peek-order.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { PeekTarget } from "#/lib/peek.ts";
import { stepPeek, withoutPeek, withPeek } from "#/lib/peek.ts";

// The peek panel (DESIGN.md 5.16 side drawer, 560px). Not modal: the page
// stays usable beside it, and clicking another agent's name swaps what it
// shows instead of closing it. Esc closes it (after leaving a field being
// edited), J / K step through the team, "Full page" opens the profile.

/** Clicks here never close the panel: they open another peek, or are a toast's. */
const KEEPS_OPEN = "[data-peek-link], [data-sonner-toaster]";

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.closest("input, textarea, select, [role=textbox]") !== null);

const FullPageLink = ({ target }: { target: PeekTarget }) => {
  const label = target.kind === "role" ? "Open profile" : "Open team page";
  const link =
    target.kind === "role" ? (
      <Link params={{ roleSlug: target.slug }} to="/agents/$roleSlug">
        <Icon icon={ArrowUpRight01Icon} />
        Full page
      </Link>
    ) : (
      <Link
        params={{ orchestratorId: target.slug }}
        search={{ tab: "profile" }}
        to="/orchestrators/$orchestratorId"
      >
        <Icon icon={ArrowUpRight01Icon} />
        Full page
      </Link>
    );
  return (
    <Button aria-label={label} asChild size="sm" variant="ghost">
      {link}
    </Button>
  );
};

const StepButton = ({
  direction,
  onStep,
}: {
  direction: 1 | -1;
  onStep: (direction: 1 | -1) => void;
}) => {
  const step = useCallback(() => onStep(direction), [direction, onStep]);
  const next = direction === 1;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={next ? "Next" : "Previous"}
          onClick={step}
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={next ? ArrowDown01Icon : ArrowUp01Icon} />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <span className="flex items-center gap-1.5">
          {next ? "Next" : "Previous"} <Kbd>{next ? "J" : "K"}</Kbd>
        </span>
      </TooltipContent>
    </Tooltip>
  );
};

export const AgentPeekSheet = ({ target }: { target: PeekTarget | null }) => {
  const navigate = useNavigate();
  const order = usePeekOrder();
  // Keep the last target drawn while the panel slides out.
  const [shown, setShown] = useState(target);
  if (target && target !== shown) {
    setShown(target);
  }
  const open = target !== null;
  const panel = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    navigate({
      to: ".",
      search: withoutPeek as never,
      replace: true,
      resetScroll: false,
    }).catch(() => undefined);
  }, [navigate]);

  const step = useCallback(
    (direction: 1 | -1) => {
      const next = stepPeek(order, target, direction);
      if (next) {
        navigate({
          to: ".",
          search: withPeek(next) as never,
          replace: true,
          resetScroll: false,
        }).catch(() => undefined);
      }
    },
    [navigate, order, target]
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isTyping(event.target)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "j" || key === "k") {
        event.preventDefault();
        step(key === "j" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, step]);

  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        close();
      }
    },
    [close]
  );
  const keepOpenFor = useCallback((event: Event) => {
    const hit = event.target;
    if (hit instanceof Element && hit.closest(KEEPS_OPEN)) {
      event.preventDefault();
    }
  }, []);
  const onEscape = useCallback((event: KeyboardEvent) => {
    // The first Esc leaves the field being edited (inline-text.tsx).
    if (isTyping(document.activeElement)) {
      event.preventDefault();
    }
  }, []);
  // Focus goes to the panel itself, not its first button (the avatar).
  const focusPanel = useCallback((event: Event) => {
    event.preventDefault();
    panel.current?.focus({ preventScroll: true });
  }, []);

  return (
    <Sheet modal={false} onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="w-[min(560px,100vw)] gap-0 p-0 shadow-[-18px_0_40px_-24px_rgba(0,0,0,.25)] sm:max-w-none"
        data-agent-peek=""
        onEscapeKeyDown={onEscape}
        onInteractOutside={keepOpenFor}
        onOpenAutoFocus={focusPanel}
        ref={panel}
        showCloseButton={false}
        tabIndex={-1}
      >
        <SheetTitle className="sr-only">
          {shown?.kind === "team" ? "Team" : "Agent"}
        </SheetTitle>
        <SheetDescription className="sr-only">
          Read and change it here; everything saves as you go.
        </SheetDescription>
        <div className="flex h-(--topbar-h) shrink-0 items-center gap-1 border-b pr-2.5 pl-4">
          <span className="text-fg-3 text-sm font-medium">
            {shown?.kind === "team" ? "Team" : "Agent"}
          </span>
          <span className="ml-auto flex items-center gap-0.5">
            {order.length > 1 ? (
              <>
                <StepButton direction={-1} onStep={step} />
                <StepButton direction={1} onStep={step} />
              </>
            ) : null}
            {shown ? <FullPageLink target={shown} /> : null}
            <Button
              aria-label="Close"
              onClick={close}
              size="icon-sm"
              variant="ghost"
            >
              <Icon icon={Cancel01Icon} />
            </Button>
          </span>
        </div>
        <div className="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto px-6 pt-5 pb-10">
          {shown ? (
            <div
              className="motion-safe:animate-rise-in"
              key={`${shown.kind}:${shown.slug}`}
            >
              <PeekBody target={shown} />
            </div>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
};
