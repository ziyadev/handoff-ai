import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type {
  ChecklistStep,
  StepAction,
} from "@handoff/backend/convex/artifactModel";
import {
  Globe02Icon,
  LinkSquare01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useAction, useMutation } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { openPath } from "#/lib/local-files.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { openUrl } from "#/lib/ui-actions.ts";

// "Your steps": the few things only the person can do for the agent to carry
// on (sign up, sign in, pay, verify). Each step says what to do in one line
// and has one button; the person ticks it off, and the agent is woken when
// they're all done (or at each one). Compact enough to sit in the chat.

/**
 * The Handoff browser (docs/browser.md, the agent-browser work): opened at a
 * page so the person logs in where agents can carry on. Referenced by name:
 * where it isn't there yet, the link opens in the person's own browser.
 */
const openBrowserRef = makeFunctionReference<
  "action",
  { url?: string },
  unknown
>("browser:open");

const ACTION_LABEL: Record<StepAction["kind"], string> = {
  open_url: "Open",
  open_browser: "Open in Handoff browser",
  open_file: "Open file",
};

const ACTION_ICON: Record<StepAction["kind"], AppIcon> = {
  open_url: LinkSquare01Icon,
  open_browser: Globe02Icon,
  open_file: LinkSquare01Icon,
};

/** The step's action as a click handler (never ticks the step by itself). */
const useStepAction = () => {
  const openInHandoffBrowser = useAction(openBrowserRef);
  return useCallback(
    async (action: StepAction) => {
      if (action.kind === "open_file") {
        const result = await openPath(action.path);
        if (!result.ok) {
          toast.error(result.message);
        }
        return;
      }
      if (action.kind === "open_browser") {
        try {
          await openInHandoffBrowser({ url: action.url });
          return;
        } catch {
          // No Handoff browser here: the person's own browser instead.
        }
      }
      const result = await openUrl(action.url);
      if (!result.ok) {
        toast.error(result.message);
      }
    },
    [openInHandoffBrowser]
  );
};

const StepRow = ({
  artifactId,
  compact,
  done,
  readOnly,
  runAction,
  step,
}: {
  artifactId: Id<"artifacts">;
  compact: boolean;
  done: boolean;
  readOnly: boolean;
  runAction: (action: StepAction) => Promise<void>;
  step: ChecklistStep;
}) => {
  const setStep = useMutation(api.artifacts.setStep);
  const [saving, setSaving] = useState(false);
  const toggle = useCallback(
    async (next: boolean) => {
      setSaving(true);
      try {
        await setStep({ artifactId, step: step.key, done: next });
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't save that. Try again.")
        );
      } finally {
        setSaving(false);
      }
    },
    [artifactId, setStep, step.key]
  );
  const onToggle = useCallback(() => toggle(!done), [done, toggle]);
  const onDidIt = useCallback(() => toggle(true), [toggle]);
  const { action } = step;
  const onAction = useCallback(
    () => (action ? runAction(action) : undefined),
    [action, runAction]
  );
  return (
    <li
      className={cn(
        "border-divider flex items-start gap-2.5 border-t first:border-t-0",
        compact ? "py-2" : "py-3"
      )}
      data-step={step.key}
    >
      <button
        aria-label={
          done
            ? `Mark "${step.title}" as not done`
            : `Mark "${step.title}" as done`
        }
        aria-pressed={done}
        className={cn(
          "mt-px grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px] transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
          done
            ? "bg-green border-green text-white"
            : "border-border-strong hover:border-fg-4 bg-background"
        )}
        disabled={saving || readOnly}
        onClick={onToggle}
        type="button"
      >
        {done ? <Icon className="size-3" icon={Tick02Icon} /> : null}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn(
            "text-sm font-medium",
            done && "text-fg-3 decoration-fg-4 line-through"
          )}
        >
          {step.title}
        </span>
        {step.hint && !done ? (
          <span className="text-fg-2 text-xs">{step.hint}</span>
        ) : null}
      </div>
      {done || readOnly ? null : (
        <div className="flex shrink-0 items-center gap-1">
          {action ? (
            <Button onClick={onAction} size="sm" variant="secondary">
              <Icon icon={ACTION_ICON[action.kind]} />
              {ACTION_LABEL[action.kind]}
            </Button>
          ) : null}
          <Button
            disabled={saving}
            onClick={onDidIt}
            size="sm"
            variant={action ? "ghost" : "secondary"}
          >
            I did it
          </Button>
        </div>
      )}
    </li>
  );
};

export const ChecklistView = ({
  artifactId,
  checked,
  compact = false,
  note,
  readOnly = false,
  steps,
}: {
  artifactId: Id<"artifacts">;
  checked: readonly string[];
  compact?: boolean;
  note?: string;
  /** An older version: shown, not ticked. */
  readOnly?: boolean;
  steps: ChecklistStep[];
}) => {
  const runAction = useStepAction();
  const done = steps.filter((step) => checked.includes(step.key)).length;
  const allDone = done === steps.length;
  return (
    <div className="flex flex-col gap-1.5">
      {note ? (
        <p className={cn("text-fg-2", compact ? "text-xs" : "text-sm")}>
          {note}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <div
          aria-label={`${done} of ${steps.length} done`}
          aria-valuemax={steps.length}
          aria-valuemin={0}
          aria-valuenow={done}
          className="bg-surface-3 h-1 min-w-10 flex-1 overflow-hidden rounded-full"
          role="progressbar"
        >
          <div
            className={cn(
              "h-full origin-left transition-transform duration-300",
              allDone ? "bg-green" : "bg-brand"
            )}
            style={{
              transform: `scaleX(${steps.length ? done / steps.length : 0})`,
            }}
          />
        </div>
        <span className="text-fg-2 text-xs tabular-nums">
          {allDone ? "All done" : `${done} of ${steps.length} done`}
        </span>
      </div>
      <ol aria-label="Your steps">
        {steps.map((step) => (
          <StepRow
            artifactId={artifactId}
            compact={compact}
            done={checked.includes(step.key)}
            key={step.key}
            readOnly={readOnly}
            runAction={runAction}
            step={step}
          />
        ))}
      </ol>
    </div>
  );
};
