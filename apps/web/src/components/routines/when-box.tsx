import { WHEN_TEXT_MAX } from "@handoff/backend/convex/routineModel";
import { describeSchedule } from "@handoff/backend/convex/routineSchedule";
import type { WhenResult } from "@handoff/backend/convex/routineWhen";
import {
  WHEN_EXAMPLES,
  WHEN_EXAMPLES_WEB,
} from "@handoff/backend/convex/routineWhenModel";
import { AlertCircleIcon, FolderOpenIcon } from "@hugeicons/core-free-icons";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useCallback, useId, useState } from "react";
import { FormField } from "#/components/agent-roles/edit-sheet.tsx";
import { TimezoneCombobox } from "#/components/routines/timezone-combobox.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { useBrowseFolder } from "#/lib/local-folders.ts";

// "When should this run?" (docs/triggers.md): one box for any condition in
// the person's own words, with example chips. Handoff works out how to
// detect it (routineWhen.understand) and shows what it will do in one plain
// sentence; creating the routine approves that. How it detects it (a check
// it wrote, how often, the internet or not) sits behind Details.

export const WHEN_CHIPS: readonly string[] = IS_DESKTOP
  ? WHEN_EXAMPLES
  : WHEN_EXAMPLES_WEB;

export type ReadyPlan = Extract<WhenResult, { status: "ready" }>;

export interface WhenBoxProps {
  /** Asking Handoff failed (network, no model): said plainly, with Try again. */
  error: string | null;
  /** For a plan that needs a folder ("this folder"): the folder picked. */
  folder: string;
  onAsk: (text: string) => void;
  onFolder: (path: string) => void;
  onText: (text: string) => void;
  onTimezone: (zone: string) => void;
  /** Handoff's answer for `text` (null while there's none for it). */
  plan: WhenResult | null;
  text: string;
  /** Working out the answer. */
  thinking: boolean;
  timezone: string;
}

const Chip = ({
  text,
  onPick,
}: {
  onPick: (text: string) => void;
  text: string;
}) => {
  const pick = useCallback(() => onPick(text), [onPick, text]);
  return (
    <button
      className="border-border text-fg-2 hover:border-brand-line hover:bg-brand-soft hover:text-foreground inline-flex h-6.5 items-center rounded-md border px-2.5 text-xs transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
      onClick={pick}
      type="button"
    >
      {text}
    </button>
  );
};

const FolderPicker = ({
  folder,
  onFolder,
}: {
  folder: string;
  onFolder: (path: string) => void;
}) => {
  const id = useId();
  const picker = useBrowseFolder();
  const [error, setError] = useState<string | null>(null);
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => onFolder(event.target.value),
    [onFolder]
  );
  const browse = useCallback(async () => {
    setError(null);
    const result = await picker.browse("Which folder should it watch?");
    if ("path" in result) {
      onFolder(result.path);
    } else if ("error" in result) {
      setError(result.error);
    }
  }, [onFolder, picker]);
  return (
    <FormField
      hint={error ?? "The full path, or pick it."}
      htmlFor={id}
      label="Which folder?"
    >
      <div className="flex gap-2">
        <Input
          className="font-mono text-[12px]"
          id={id}
          onChange={onChange}
          placeholder="/Users/you/Documents/Inbox"
          value={folder}
        />
        {picker.available ? (
          <Button onClick={browse} type="button" variant="secondary">
            <Icon icon={FolderOpenIcon} />
            Choose…
          </Button>
        ) : null}
      </div>
    </FormField>
  );
};

const Row = ({ label, children }: { children: string; label: string }) => (
  <>
    <dt className="text-fg-3">{label}</dt>
    <dd className="min-w-0 break-words">{children}</dd>
  </>
);

/** How it's detected: behind Details, for the curious. */
const PlanDetails = ({
  plan,
  timezone,
  onTimezone,
}: {
  onTimezone: (zone: string) => void;
  plan: ReadyPlan;
  timezone: string;
}) => {
  const id = useId();
  const { trigger } = plan;
  if (trigger.kind === "script") {
    return (
      <details className="text-xs" data-testid="when-details">
        <summary className="text-fg-2 hover:text-foreground cursor-pointer select-none">
          Details
        </summary>
        <dl className="mt-2 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
          <Row label="Checks">{`Every ${trigger.everySeconds} s, on this computer`}</Row>
          <Row label="Internet">{trigger.network ? "Yes, to check" : "No"}</Row>
          <Row label="Can change things">No, it only looks</Row>
        </dl>
        <pre className="bg-surface-2 mt-2 max-h-56 overflow-auto rounded-md p-2.5 font-mono text-[11px] leading-[1.5] whitespace-pre-wrap">
          {trigger.code}
        </pre>
      </details>
    );
  }
  if (trigger.kind === "schedule" && plan.schedule) {
    return (
      <details className="text-xs" data-testid="when-details">
        <summary className="text-fg-2 hover:text-foreground cursor-pointer select-none">
          Details
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <p className="text-fg-2">
            {describeSchedule(plan.schedule, timezone)}
          </p>
          <FormField htmlFor={`${id}-zone`} label="Time zone">
            <TimezoneCombobox
              id={`${id}-zone`}
              onChange={onTimezone}
              value={timezone}
            />
          </FormField>
        </div>
      </details>
    );
  }
  if (trigger.kind === "folder" && trigger.path) {
    return (
      <details className="text-xs" data-testid="when-details">
        <summary className="text-fg-2 hover:text-foreground cursor-pointer select-none">
          Details
        </summary>
        <dl className="mt-2 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
          <Row label="Folder">{trigger.path}</Row>
          <Row label="Waits">{`${trigger.settleSeconds} s for a file to finish saving`}</Row>
          <Row label="At most">{`${trigger.maxPerMinute} runs a minute`}</Row>
        </dl>
      </details>
    );
  }
  return null;
};

const ReadyCard = ({
  plan,
  folder,
  onFolder,
  timezone,
  onTimezone,
}: {
  folder: string;
  onFolder: (path: string) => void;
  onTimezone: (zone: string) => void;
  plan: ReadyPlan;
  timezone: string;
}) => (
  <div
    className="bg-brand-soft flex flex-col gap-2 rounded-lg p-3"
    data-testid="when-preview"
  >
    <p className="text-primary text-2xs font-semibold tracking-[0.06em] uppercase">
      What I'll do
    </p>
    <p className="text-sm">{plan.preview}</p>
    {plan.now ? (
      <p className="text-fg-2 text-xs" data-testid="when-now">
        {plan.now}
      </p>
    ) : null}
    {plan.needsFolder ? (
      <FolderPicker folder={folder} onFolder={onFolder} />
    ) : null}
    <PlanDetails onTimezone={onTimezone} plan={plan} timezone={timezone} />
  </div>
);

const UnsupportedCard = ({
  plan,
  onPick,
}: {
  onPick: (text: string) => void;
  plan: Extract<WhenResult, { status: "unsupported" }>;
}) => (
  <div
    className="border-border flex flex-col gap-2 rounded-lg border p-3"
    data-testid="when-unsupported"
  >
    <p className="flex items-start gap-2 text-sm">
      <Icon className="text-amber mt-0.5 shrink-0" icon={AlertCircleIcon} />
      <span>{plan.message}</span>
    </p>
    {plan.suggestion ? (
      <p className="text-fg-2 flex flex-wrap items-center gap-2 text-xs">
        Closest I can do:
        <Chip onPick={onPick} text={plan.suggestion} />
      </p>
    ) : null}
  </div>
);

const Answer = ({
  error,
  plan,
  thinking,
  text,
  folder,
  onAsk,
  onFolder,
  onPick,
  timezone,
  onTimezone,
}: Omit<WhenBoxProps, "onText"> & { onPick: (text: string) => void }) => {
  const retry = useCallback(() => onAsk(text), [onAsk, text]);
  if (thinking) {
    return (
      <p
        className="text-fg-2 animate-pulse text-sm"
        data-testid="when-thinking"
        role="status"
      >
        Working out how to tell when that happens…
      </p>
    );
  }
  if (error) {
    return (
      <p className="text-red flex flex-wrap items-center gap-2 text-sm">
        {error}
        <Button onClick={retry} size="sm" type="button" variant="secondary">
          Try again
        </Button>
      </p>
    );
  }
  if (plan?.status === "ready") {
    return (
      <ReadyCard
        folder={folder}
        onFolder={onFolder}
        onTimezone={onTimezone}
        plan={plan}
        timezone={timezone}
      />
    );
  }
  if (plan?.status === "unsupported") {
    return <UnsupportedCard onPick={onPick} plan={plan} />;
  }
  return null;
};

export const WhenBox = (props: WhenBoxProps) => {
  const id = useId();
  const { onAsk, onText, text } = props;
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => onText(event.target.value),
    [onText]
  );
  // Enter asks now (instead of submitting the whole form).
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        onAsk(text);
      }
    },
    [onAsk, text]
  );
  const pick = useCallback(
    (chip: string) => {
      onText(chip);
      onAsk(chip);
    },
    [onAsk, onText]
  );
  return (
    <div className="flex flex-col gap-3">
      <Input
        aria-label="When should this run?"
        data-testid="when-input"
        id={id}
        maxLength={WHEN_TEXT_MAX}
        onChange={onChange}
        onKeyDown={onKeyDown}
        placeholder="In your own words, e.g. When a PDF lands in Downloads"
        value={text}
      />
      <div className="flex flex-wrap gap-1.5" data-testid="when-chips">
        {WHEN_CHIPS.map((chip) => (
          <Chip key={chip} onPick={pick} text={chip} />
        ))}
      </div>
      <Answer {...props} onPick={pick} />
    </div>
  );
};
