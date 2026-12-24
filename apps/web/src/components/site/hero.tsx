import { ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent, CSSProperties, FormEvent } from "react";
import { useCallback, useRef, useState } from "react";
import { WIDE } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";
import { SiteActions } from "#/components/site/download-actions.tsx";
import {
  CREW,
  DONE,
  stateAt,
  useCrewRun,
} from "#/components/site/use-crew-run.ts";
import { Icon } from "#/components/ui/icon.tsx";

const JOBS = [
  "Checkout does nothing on Safari",
  "Add dark mode to our emails",
  "Find out why sign-ups dropped",
] as const;

const JobChip = ({
  job,
  onPick,
}: {
  job: string;
  onPick: (job: string) => void;
}) => {
  const pick = useCallback(() => onPick(job), [job, onPick]);
  return (
    <button
      className="min-h-9 rounded-full border border-[var(--site-line)] px-3.5 text-left text-sm transition-colors hover:border-[var(--site-text)]"
      onClick={pick}
      type="button"
    >
      {job}
    </button>
  );
};

const statusOf = (step: number) => {
  const member = CREW[step];
  if (member) {
    return { name: member.name, line: member.line };
  }
  return step === DONE
    ? { name: "Done.", line: "The pull request is ready for you" }
    : { name: "Five agents", line: "are waiting for work" };
};

const costAt = (step: number): string =>
  (CREW[Math.min(step, DONE) - 1]?.cost ?? 0).toFixed(2);

/** A wavy brush line, drawn twice: all of it grey, the finished part orange. */
const ThreadLine = ({ step }: { step: number }) => {
  const line = (
    <path
      d="M4 22C90 4 150 38 250 21S420 8 510 23 690 36 780 18 920 10 996 21"
      fill="none"
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
    />
  );
  const done = Math.max(0, Math.min(1, (step + 0.5) / CREW.length));
  return (
    <div
      aria-hidden="true"
      className="relative mt-1 h-7 max-sm:mt-3 max-sm:h-5"
      style={{ "--done": step === DONE ? 1 : done } as CSSProperties}
    >
      <svg
        aria-hidden="true"
        className="absolute inset-0 size-full overflow-visible stroke-[var(--site-line)] stroke-[7] max-sm:stroke-[5]"
        preserveAspectRatio="none"
        viewBox="0 0 1000 44"
      >
        {line}
      </svg>
      <svg
        aria-hidden="true"
        className="site-thread-done absolute inset-0 size-full overflow-visible stroke-[var(--site-dab)] stroke-[7] max-sm:stroke-[5]"
        preserveAspectRatio="none"
        viewBox="0 0 1000 44"
      >
        {line}
      </svg>
    </div>
  );
};

/**
 * The first screen: the promise, and a crew that keeps it. Visitors hand a
 * job over and watch it go from one agent to the next. Nothing runs for real.
 */
export const Hero = () => {
  const stage = useRef<HTMLDivElement>(null);
  const { start, step } = useCrewRun(stage);
  const [job, setJob] = useState<string>(JOBS[0]);
  const [isAsked, setIsAsked] = useState(false);

  const edit = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setJob(event.target.value),
    []
  );
  const handOff = useCallback(
    (next: string) => {
      setJob(next);
      setIsAsked(true);
      start();
    },
    [start]
  );
  const submit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      handOff(job.trim() || JOBS[0]);
    },
    [handOff, job]
  );
  const status = statusOf(step);

  return (
    <section className="site-band site-paper overflow-clip">
      <div className={cn(WIDE, "pt-9 pb-12 max-sm:pt-8")}>
        <h1 className="site-display">
          Hand off the work.
          <br />
          Keep the thread.
        </h1>
        <div className="nav:grid-cols-2 mt-7 grid items-start gap-x-14 gap-y-8 max-sm:mt-6">
          <div>
            <p className="site-lead max-w-[31em] text-pretty text-[var(--site-soft)]">
              Write one sentence. A crew of coding agents plans it, builds it,
              tests it and brings you a pull request. You see who did what, and
              what it cost.
            </p>
            <SiteActions className="mt-6" />
          </div>
          <div>
            <form
              className="flex items-center gap-2 rounded-full border-[1.5px] border-[var(--site-text)] bg-[var(--background)] p-1.5 pl-6 max-sm:pl-5"
              onSubmit={submit}
            >
              <label className="sr-only" htmlFor="hero-job">
                What should the agents do?
              </label>
              <input
                autoComplete="off"
                className="h-11 min-w-0 flex-1 bg-transparent text-[17px] tracking-[-0.01em] outline-none focus-visible:!outline-none"
                id="hero-job"
                maxLength={90}
                onChange={edit}
                placeholder="What needs doing?"
                value={job}
              />
              <button
                className="site-button !min-h-11 max-sm:!w-11 max-sm:!p-0"
                type="submit"
              >
                <span className="max-sm:sr-only">Hand it off</span>
                <Icon className="size-4.5" icon={ArrowRight02Icon} />
              </button>
            </form>
            <div className="mt-3 flex flex-wrap gap-2 max-sm:hidden">
              {JOBS.map((each) => (
                <JobChip job={each} key={each} onPick={handOff} />
              ))}
            </div>
          </div>
        </div>
        <div className="mt-10 max-sm:mt-9" ref={stage}>
          <ul className="grid grid-cols-5 gap-x-[5.5vw] max-sm:gap-x-3">
            {CREW.map((member, index) => (
              <li className="min-w-0" key={member.id}>
                <Character id={member.id} state={stateAt(index, step)} />
                <p className="mt-1 text-center text-sm font-medium max-sm:hidden">
                  {member.name}
                </p>
              </li>
            ))}
          </ul>
          <ThreadLine step={step} />
          <div className="mt-2 flex items-baseline justify-between gap-6 text-lg tracking-[-0.015em] max-sm:text-base">
            <p
              aria-live={isAsked ? "polite" : "off"}
              className="site-line-in min-w-0"
              key={step}
            >
              <strong className="font-semibold">{status.name}</strong>{" "}
              <span className="text-[var(--site-soft)]">{status.line}</span>
            </p>
            <p className="shrink-0 font-semibold tabular-nums">
              {`$${costAt(step)}`}
            </p>
          </div>
          <p className="mt-1 text-sm text-[var(--site-soft)]">
            A demo with made-up numbers. Try your own sentence.
          </p>
        </div>
      </div>
    </section>
  );
};
