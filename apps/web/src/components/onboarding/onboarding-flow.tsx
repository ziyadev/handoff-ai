import { api } from "@handoff/backend/convex/_generated/api";
import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";
import {
  TEAM_TEMPLATE_IDS,
  TEAM_TEMPLATES,
} from "@handoff/backend/convex/teamTemplateModel";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  ComputerIcon,
  LockKeyIcon,
  Rocket01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { ChangeEvent, CSSProperties, FormEvent, ReactNode } from "react";
import { useCallback, useEffect, useId, useState } from "react";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  HarnessStepBody,
  useLoginStates,
} from "#/components/onboarding/onboarding-harness-step.tsx";
import { OnboardingLogo } from "#/components/onboarding/onboarding-logo.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { currentUserQuery } from "#/lib/auth-user.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { runWindowAction } from "#/lib/desktop-window.ts";
import type { OnboardingHarnessId } from "#/lib/onboarding.ts";
import {
  announceOnboardingWindow,
  finishOnboardingWindow,
  HARNESS_CHOICES,
  ONBOARDING_HARNESSES,
  onboardingStatusQuery,
} from "#/lib/onboarding.ts";
import { errorMessage } from "#/lib/repositories.ts";
import {
  listNames,
  TEMPLATE_ICONS,
  templateAgentNames,
} from "#/lib/team-templates.ts";

const STEPS = ["welcome", "name", "work", "harness", "done"] as const;
type StepId = (typeof STEPS)[number];
type Direction = "back" | "forward";

/** The local account's name until someone renames it (local-account.ts). */
const PLACEHOLDER_NAME = "Friend";

const item = (index: number) =>
  ({ "--ob-i": index }) as CSSProperties & Record<"--ob-i", number>;

// ---- Chrome ------------------------------------------------------------------

const ProgressDots = ({ current }: { current: number }) => (
  <ol
    aria-label={`Step ${current + 1} of ${STEPS.length}`}
    className="flex items-center gap-1.5"
  >
    {STEPS.map((step, index) => (
      <li
        aria-current={index === current ? "step" : undefined}
        className={cn(
          "ob-dot h-1.5 rounded-full",
          index === current ? "bg-foreground w-5" : "w-1.5",
          index < current ? "bg-fg-3" : "",
          index > current ? "bg-border-strong" : ""
        )}
        key={step}
      />
    ))}
  </ol>
);

const closeWindow = () => {
  runWindowAction("close");
};

/** The window's own title bar: Back, the dots, Close. Drags the window. */
const Header = ({
  current,
  onBack,
}: {
  current: number;
  onBack: (() => void) | null;
}) => (
  <header
    className="relative flex h-11 shrink-0 items-center justify-center px-2"
    data-tauri-drag-region=""
  >
    {onBack ? (
      <Button
        aria-label="Back"
        className="absolute left-2"
        onClick={onBack}
        size="icon"
        type="button"
        variant="ghost"
      >
        <Icon icon={ArrowLeft01Icon} />
      </Button>
    ) : null}
    <ProgressDots current={current} />
    {IS_DESKTOP ? (
      <Button
        aria-label="Close"
        className="absolute right-2"
        onClick={closeWindow}
        size="icon"
        type="button"
        variant="ghost"
      >
        <Icon icon={Cancel01Icon} />
      </Button>
    ) : null}
  </header>
);

interface StepFrameProps {
  children?: ReactNode;
  direction: Direction;
  footer: ReactNode;
  onSubmit: () => void;
  step: StepId;
  subtitle?: ReactNode;
  title?: ReactNode;
}

/** One screen: title, body, and its buttons at the bottom. Enter submits. */
const StepFrame = ({
  children,
  direction,
  footer,
  onSubmit,
  step,
  subtitle,
  title,
}: StepFrameProps) => {
  const submit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      onSubmit();
    },
    [onSubmit]
  );
  return (
    <form
      aria-label={typeof title === "string" ? title : undefined}
      className="ob-step flex min-h-0 flex-1 flex-col"
      data-direction={direction}
      data-step={step}
      noValidate
      onSubmit={submit}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pt-2 pb-3">
        {title ? (
          <h1
            className="text-xl font-semibold tracking-[-0.018em] text-balance"
            data-ob-item=""
            style={item(0)}
          >
            {title}
          </h1>
        ) : null}
        {subtitle ? (
          <p
            className="text-fg-2 mt-1 mb-4 text-base leading-[1.5] text-pretty"
            data-ob-item=""
            style={item(1)}
          >
            {subtitle}
          </p>
        ) : null}
        {children}
      </div>
      <footer className="flex shrink-0 items-center gap-2 px-6 pt-2 pb-5">
        {footer}
      </footer>
    </form>
  );
};

// ---- Steps -------------------------------------------------------------------

const WELCOME_POINTS: readonly { icon: AppIcon; text: string }[] = [
  { icon: ComputerIcon, text: "Runs on this computer, private by default" },
  { icon: UserGroupIcon, text: "An AI team for your kind of work" },
  { icon: Rocket01Icon, text: "Hand off a task, get it back done" },
];

const WelcomeStep = ({
  direction,
  onNext,
}: {
  direction: Direction;
  onNext: () => void;
}) => (
  <StepFrame
    direction={direction}
    footer={
      <Button autoFocus className="w-full" size="lg" type="submit">
        Get started
        <Icon icon={ArrowRight01Icon} />
      </Button>
    }
    onSubmit={onNext}
    step="welcome"
  >
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <OnboardingLogo className="mb-6" intro play="loop" size={104} />
      <h1
        className="text-2xl font-semibold tracking-[-0.022em]"
        data-ob-item=""
        style={item(6)}
      >
        Welcome to Handoff
      </h1>
      <p
        className="text-fg-2 mt-1.5 max-w-[30ch] text-base leading-[1.5] text-balance"
        data-ob-item=""
        style={item(7)}
      >
        Your AI team, working right here. Let's set you up. It takes a minute.
      </p>
      <ul className="mt-5 flex flex-col gap-2 text-left">
        {WELCOME_POINTS.map(({ icon, text }, index) => (
          <li
            className="text-fg-2 flex items-center gap-2.5 text-sm"
            data-ob-item=""
            key={text}
            style={item(8 + index)}
          >
            <span className="bg-surface-2 text-foreground grid size-6.5 place-items-center rounded-md border">
              <Icon className="size-3.5" icon={icon} />
            </span>
            {text}
          </li>
        ))}
      </ul>
    </div>
  </StepFrame>
);

interface NameStepProps {
  direction: Direction;
  email: string;
  name: string;
  onEmail: (value: string) => void;
  onName: (value: string) => void;
  onNext: () => void;
}

const NameStep = ({
  direction,
  email,
  name,
  onEmail,
  onName,
  onNext,
}: NameStepProps) => {
  const [tried, setTried] = useState(false);
  const missing = name.trim() === "";
  const next = useCallback(() => {
    setTried(true);
    if (!missing) {
      onNext();
    }
  }, [missing, onNext]);
  const changeName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => onName(event.target.value),
    [onName]
  );
  const changeEmail = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => onEmail(event.target.value),
    [onEmail]
  );
  return (
    <StepFrame
      direction={direction}
      footer={
        <Button className="w-full" size="lg" type="submit">
          Continue
        </Button>
      }
      onSubmit={next}
      step="name"
      subtitle="This is how Handoff greets you and signs your work."
      title="What should we call you?"
    >
      <div className="flex flex-col gap-4">
        <label
          className="flex flex-col gap-1.5"
          data-ob-item=""
          style={item(2)}
        >
          <span className="text-sm font-medium">Your name</span>
          <Input
            aria-invalid={tried && missing ? true : undefined}
            autoComplete="name"
            autoFocus
            className="text-md h-9"
            maxLength={80}
            onChange={changeName}
            placeholder="Ada Lovelace"
            value={name}
          />
          {tried && missing ? (
            <span className="text-red text-sm">Tell us what to call you.</span>
          ) : null}
        </label>
        <label
          className="flex flex-col gap-1.5"
          data-ob-item=""
          style={item(3)}
        >
          <span className="text-sm font-medium">
            Email <span className="text-fg-3 font-normal">(optional)</span>
          </span>
          <Input
            autoComplete="email"
            className="text-md h-9"
            inputMode="email"
            maxLength={254}
            onChange={changeEmail}
            placeholder="you@example.com"
            type="email"
            value={email}
          />
        </label>
        <p
          className="text-fg-3 flex items-start gap-2 text-sm leading-[1.45]"
          data-ob-item=""
          style={item(4)}
        >
          <Icon className="mt-0.5 size-3.5 shrink-0" icon={LockKeyIcon} />
          Only for your profile. It stays on this computer: no password, no
          account, nothing is sent.
        </p>
      </div>
    </StepFrame>
  );
};

// ---- What kind of work? -------------------------------------------------------

interface WorkChoiceProps {
  id: TeamTemplateId;
  index: number;
  onSelect: (id: TeamTemplateId) => void;
  selected: boolean;
}

/** One kind of work: a checkbox card with its icon, name and one line. */
const WorkChoice = ({ id, index, onSelect, selected }: WorkChoiceProps) => {
  const template = TEAM_TEMPLATES[id];
  const select = useCallback(() => onSelect(id), [id, onSelect]);
  return (
    <label
      className={cn(
        "ob-choice bg-background flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 transition-[border-color,box-shadow,background-color] duration-200",
        "has-[:focus-visible]:ring-ring/50 has-[:focus-visible]:ring-[3px]",
        selected
          ? "border-brand shadow-[0_0_0_3px_var(--brand-soft)]"
          : "hover:border-border-strong hover:bg-surface-2"
      )}
      data-ob-item=""
      data-selected={selected ? "" : undefined}
      style={item(index + 2)}
    >
      <input
        checked={selected}
        className="sr-only"
        name="work"
        onChange={select}
        type="checkbox"
        value={id}
      />
      <span
        aria-hidden="true"
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-lg border transition-colors",
          selected
            ? "bg-brand-soft text-brand border-transparent"
            : "bg-surface-2"
        )}
      >
        <Icon className="size-3.5" icon={TEMPLATE_ICONS[id]} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-tight font-medium">
          {template.label}
        </span>
        <span className="text-fg-3 mt-0.5 block text-xs leading-snug text-pretty">
          {template.blurb}
        </span>
      </span>
    </label>
  );
};

/** What the picks set up, in one line. */
const workSummary = (selected: readonly TeamTemplateId[]): ReactNode => {
  const [first] = selected;
  if (!first) {
    return null;
  }
  if (selected.length === 1) {
    return (
      <>
        You'll start with{" "}
        <span className="text-foreground font-medium">
          {listNames(templateAgentNames(first))}
        </span>
        . Edit them or add more anytime.
      </>
    );
  }
  return (
    <>
      You'll start with{" "}
      <span className="text-foreground font-medium">
        {selected.length} teams
      </span>
      , one for each. Edit them or add more anytime.
    </>
  );
};

const WorkStepBody = ({
  onOther,
  onSelect,
  other,
  selected,
}: {
  onOther: (value: string) => void;
  onSelect: (id: TeamTemplateId) => void;
  other: string;
  selected: readonly TeamTemplateId[];
}) => {
  const otherId = useId();
  const changeOther = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => onOther(event.target.value),
    [onOther]
  );
  const summary = workSummary(selected);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="sr-only">Kinds of work</legend>
      <div className="grid grid-cols-2 gap-2">
        {TEAM_TEMPLATE_IDS.map((id, index) => (
          <WorkChoice
            id={id}
            index={index}
            key={id}
            onSelect={onSelect}
            selected={selected.includes(id)}
          />
        ))}
      </div>
      <div
        className="flex flex-col gap-1.5"
        data-ob-item=""
        style={item(TEAM_TEMPLATE_IDS.length + 2)}
      >
        <label className="text-sm font-medium" htmlFor={otherId}>
          Something else
        </label>
        <Input
          autoComplete="off"
          id={otherId}
          maxLength={OTHER_WORK_MAX}
          onChange={changeOther}
          placeholder="e.g. Plan our events and book the venues"
          value={other}
        />
      </div>
      {summary ? (
        <p className="text-fg-2 text-sm" data-ob-item="" style={item(12)}>
          {summary}
        </p>
      ) : null}
    </fieldset>
  );
};

/** "Your customer support team is ready", or how many teams are. */
const teamsReadyLine = (works: readonly TeamTemplateId[]): string => {
  const [first] = works;
  if (!first) {
    return "Your team is ready: shape it on the Agents page";
  }
  if (works.length === 1) {
    return `Your ${TEAM_TEMPLATES[first].label.toLowerCase()} team is ready`;
  }
  return `Your ${works.length} teams are ready`;
};

/** "Something else" (the backend keeps this much). */
const OTHER_WORK_MAX = 600;

const DoneStep = ({
  direction,
  harness,
  name,
  onFinish,
  opening,
  works,
}: {
  direction: Direction;
  harness: OnboardingHarnessId | null;
  name: string;
  onFinish: () => void;
  opening: boolean;
  works: readonly TeamTemplateId[];
}) => {
  const firstName = name.trim().split(" ")[0] ?? "";
  const points = [
    teamsReadyLine(works),
    harness
      ? `Your agents think with ${HARNESS_CHOICES[harness].short}`
      : "Pick an AI account anytime in Settings",
    "Just ask in the chat: Handoff finds the folders it needs",
    "Press Alt+Space anywhere to ask Handoff",
  ];
  return (
    <StepFrame
      direction={direction}
      footer={
        <Button
          autoFocus
          className="w-full"
          disabled={opening}
          size="lg"
          type="submit"
        >
          {opening ? <Spinner /> : null}
          Open Handoff
        </Button>
      }
      onSubmit={onFinish}
      step="done"
    >
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <OnboardingLogo className="mb-6" play="land" size={104} />
        <h1
          className="text-2xl font-semibold tracking-[-0.022em] text-balance"
          data-ob-item=""
          style={item(2)}
        >
          {firstName ? `You're all set, ${firstName}` : "You're all set"}
        </h1>
        <ul className="mt-5 flex flex-col gap-2 text-left">
          {points.map((text, index) => (
            <li
              className="text-fg-2 flex items-center gap-2 text-sm"
              data-ob-item=""
              key={text}
              style={item(4 + index)}
            >
              <Icon
                className="text-green size-4 shrink-0"
                icon={CheckmarkCircle02Icon}
              />
              {text}
            </li>
          ))}
        </ul>
      </div>
    </StepFrame>
  );
};

// ---- The flow ----------------------------------------------------------------

/** The first signed-in agent, else Claude Code. */
const suggestedHarness = (
  states: ReturnType<typeof useLoginStates>["states"]
): OnboardingHarnessId =>
  ONBOARDING_HARNESSES.find((id) => states[id].kind === "signed-in") ??
  "claude-code";

const useOnboardingForm = () => {
  const { data: user } = useQuery(currentUserQuery);
  const [name, setName] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const accountName = user?.name?.trim() ?? "";
  const prefill = accountName === PLACEHOLDER_NAME ? "" : accountName;
  return {
    email,
    name: name ?? prefill,
    setEmail,
    setName,
  };
};

/**
 * Welcome → name → kind of work → favourite agent → done, one per screen. Folders come later,
 * from the chat (Handoff finds them by name).
 */
export const OnboardingFlow = () => {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<Direction>("forward");
  const form = useOnboardingForm();
  const logins = useLoginStates();
  const [picked, setPicked] = useState<OnboardingHarnessId | null>(null);
  const [works, setWorks] = useState<TeamTemplateId[]>([]);
  const [otherWork, setOtherWork] = useState("");
  const work = works[0] ?? null;
  const toggleWork = useCallback((id: TeamTemplateId) => {
    setWorks((current) =>
      current.includes(id)
        ? current.filter((other) => other !== id)
        : [...current, id]
    );
  }, []);
  const [skippedHarness, setSkippedHarness] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const complete = useMutation(api.onboarding.complete);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  useEffect(announceOnboardingWindow, []);

  const step = STEPS[index] ?? "welcome";
  const harness = picked ?? suggestedHarness(logins.states);
  const chosen = skippedHarness ? null : harness;

  const go = useCallback(
    (to: number) => {
      setDirection(to < index ? "back" : "forward");
      setIndex(Math.max(0, Math.min(STEPS.length - 1, to)));
    },
    [index]
  );
  const next = useCallback(() => go(index + 1), [go, index]);
  const back = useCallback(() => go(index - 1), [go, index]);

  /** Saves the onboarding (the agent step is the last one with input). */
  const finishSetup = useCallback(
    async (agent: OnboardingHarnessId | null) => {
      setSaving(true);
      setSaveError(null);
      try {
        await complete({
          name: form.name.trim(),
          ...(form.email.trim() ? { email: form.email.trim() } : {}),
          ...(agent ? { harness: agent } : {}),
          ...(work ? { work } : {}),
          ...(works.length > 1 ? { moreWork: works.slice(1) } : {}),
          ...(otherWork.trim() ? { otherWork: otherWork.trim() } : {}),
        });
        queryClient.setQueryData(onboardingStatusQuery.queryKey, {
          needed: false,
        });
        next();
      } catch (error) {
        setSaveError(errorMessage(error, "Couldn't save that. Try again."));
      } finally {
        setSaving(false);
      }
    },
    [complete, form.email, form.name, next, otherWork, queryClient, work, works]
  );
  const chooseHarness = useCallback(() => {
    setSkippedHarness(false);
    finishSetup(harness).catch(() => undefined);
  }, [finishSetup, harness]);
  const skipHarness = useCallback(() => {
    setSkippedHarness(true);
    finishSetup(null).catch(() => undefined);
  }, [finishSetup]);

  const openApp = useCallback(async () => {
    setOpening(true);
    if (await finishOnboardingWindow()) {
      return;
    }
    await navigate({ to: "/dashboard" });
  }, [navigate]);

  // Esc goes back a step (Enter continues: every step is a form).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && index > 0 && step !== "done") {
        back();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [back, index, step]);

  const canGoBack = index > 0 && step !== "done";
  const selectHarness = useCallback((id: OnboardingHarnessId) => {
    setPicked(id);
  }, []);
  const hasWork = works.length > 0 || otherWork.trim().length > 0;
  const continueWork = useCallback(() => {
    if (hasWork) {
      next();
    }
  }, [hasWork, next]);
  const skipWork = useCallback(() => {
    setWorks([]);
    setOtherWork("");
    next();
  }, [next]);
  const recheck = useCallback(() => {
    logins.recheck();
  }, [logins]);

  const renderStep = (): ReactNode => {
    if (step === "welcome") {
      return <WelcomeStep direction={direction} onNext={next} />;
    }
    if (step === "name") {
      return (
        <NameStep
          direction={direction}
          email={form.email}
          name={form.name}
          onEmail={form.setEmail}
          onName={form.setName}
          onNext={next}
        />
      );
    }
    if (step === "work") {
      return (
        <StepFrame
          direction={direction}
          footer={
            <>
              <Button
                onClick={skipWork}
                size="lg"
                type="button"
                variant="ghost"
              >
                Skip
              </Button>
              <Button
                className="flex-1"
                disabled={!hasWork}
                size="lg"
                type="submit"
              >
                Continue
              </Button>
            </>
          }
          onSubmit={continueWork}
          step="work"
          subtitle="Pick one or more. Handoff sets up a team of agents for each, and you can change them anytime."
          title="What will your agents help with?"
        >
          <WorkStepBody
            onOther={setOtherWork}
            onSelect={toggleWork}
            other={otherWork}
            selected={works}
          />
        </StepFrame>
      );
    }
    if (step === "harness") {
      return (
        <StepFrame
          direction={direction}
          footer={
            <>
              <Button
                disabled={saving}
                onClick={skipHarness}
                size="lg"
                type="button"
                variant="ghost"
              >
                Skip
              </Button>
              <Button
                autoFocus
                className="flex-1"
                disabled={saving}
                size="lg"
                type="submit"
              >
                {saving ? <Spinner /> : null}
                Use {HARNESS_CHOICES[harness].short}
              </Button>
            </>
          }
          onSubmit={chooseHarness}
          step="harness"
          subtitle="Your agents think with an AI account you already have, signed in on this computer. You can change it anytime."
          title="Which AI account should do the work?"
        >
          <HarnessStepBody
            onRecheck={recheck}
            onSelect={selectHarness}
            rechecking={logins.rechecking}
            selected={harness}
            states={logins.states}
          />
          {saveError ? (
            <p className="text-red mt-2 text-sm" role="alert">
              {saveError}
            </p>
          ) : null}
        </StepFrame>
      );
    }
    return (
      <DoneStep
        direction={direction}
        harness={chosen}
        name={form.name}
        onFinish={openApp}
        opening={opening}
        works={works}
      />
    );
  };

  return (
    <main
      className="bg-background text-foreground fixed inset-0 flex flex-col overflow-hidden"
      data-onboarding=""
    >
      <Header current={index} onBack={canGoBack ? back : null} />
      <div className="flex min-h-0 flex-1 flex-col" key={step}>
        {renderStep()}
      </div>
    </main>
  );
};
