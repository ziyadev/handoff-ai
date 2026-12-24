import type { MarkId } from "@handoff/backend/convex/marks/stored";
import { ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useRef } from "react";
import { Band } from "#/components/site/band.tsx";
import { CastGrid } from "#/components/site/cast-grid.tsx";
import { Character } from "#/components/site/character.tsx";
import { MockFrame } from "#/components/site/mock-frame.tsx";
import { BoardShellMock } from "#/components/site/mocks/board-shell-mock.tsx";
import { CREW } from "#/components/site/use-crew-run.ts";
import { useInView } from "#/components/site/use-in-view.ts";
import { Icon } from "#/components/ui/icon.tsx";

const MORE_CLASS =
  "inline-flex items-center gap-1.5 text-lg font-semibold tracking-[-0.015em] underline decoration-[1.5px] underline-offset-[6px] decoration-[var(--site-dab)] hover:decoration-[3px]";

const MoreArrow = () => <Icon className="size-5" icon={ArrowRight02Icon} />;

/** The product itself, on paper. */
export const BoardBand = () => (
  <Band labelledBy="board-title">
    <div className="nav:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] grid items-end gap-x-12 gap-y-6">
      <h2 className="site-title text-balance" id="board-title">
        Ten jobs at once. One place to look.
      </h2>
      <div>
        <p className="site-lead text-pretty text-[var(--site-soft)]">
          Every job is a card. It moves by itself while agents work, and stops
          where it needs you.
        </p>
        <Link className={`${MORE_CLASS} mt-5`} to="/features">
          See every feature
          <MoreArrow />
        </Link>
      </div>
    </div>
    <MockFrame
      className="mt-14 max-sm:mt-9"
      elevated
      innerClassName="h-[600px] max-sm:h-[460px]"
      label="The Handoff board: threads in Backlog, Todo, In progress and In review, each with its agents, progress and cost."
    >
      <BoardShellMock />
    </MockFrame>
  </Band>
);

/** Everyone you can hire. */
export const CastBand = () => (
  <Band labelledBy="cast-title" tone="ink">
    <div className="mb-14 flex flex-wrap items-end justify-between gap-x-12 gap-y-6 max-sm:mb-9">
      <h2 className="site-title max-w-[12em] text-balance" id="cast-title">
        Small crew or big crew. Any job.
      </h2>
      <Link className={MORE_CLASS} to="/team">
        Meet the team
        <MoreArrow />
      </Link>
    </div>
    <CastGrid />
  </Band>
);

const NIGHT: readonly {
  id: MarkId;
  text: string;
  time: string;
}[] = [
  {
    time: "03:12",
    id: "triage",
    text: "Checkout starts failing. Sentry says so.",
  },
  {
    time: "03:13",
    id: "handoff",
    text: "A thread opens by itself, with the error in it.",
  },
  {
    time: "03:31",
    id: "investigator",
    text: "The cause is found: a price with no currency.",
  },
  {
    time: "03:58",
    id: "reviewer",
    text: "The fix is written, tested and reviewed.",
  },
  { time: "07:40", id: "support", text: "You read one message and merge." },
];

/** What happens to an alert nobody is awake for. */
export const NightBand = () => (
  <Band
    className="nav:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] grid gap-x-16 gap-y-12"
    labelledBy="night-title"
  >
    <div className="nav:sticky nav:top-28 self-start">
      <h2 className="site-title text-balance" id="night-title">
        Prod breaks at 3 a.m. You keep sleeping.
      </h2>
      <p className="site-lead mt-7 max-w-[28em] text-pretty text-[var(--site-soft)]">
        Connect Sentry, your deploys or any webhook. You set the rules for what
        deserves a thread. Agents start on it, and you decide in the morning.
      </p>
      <Link className={`${MORE_CLASS} mt-7`} hash="signals" to="/features">
        How signals work
        <MoreArrow />
      </Link>
    </div>
    <ol className="border-t border-[var(--site-line)]">
      {NIGHT.map(({ id, text, time }) => (
        <li
          className="grid grid-cols-[4.2rem_minmax(0,1fr)_auto] items-center gap-5 border-b border-[var(--site-line)] py-6 max-sm:gap-3 max-sm:py-5"
          key={time}
        >
          <span className="text-lg text-[var(--site-soft)] tabular-nums">
            {time}
          </span>
          <span className="text-2xl leading-[1.2] font-semibold tracking-[-0.03em] text-balance max-sm:text-xl">
            {text}
          </span>
          <span className="w-16 max-sm:w-12">
            <Character id={id} />
          </span>
        </li>
      ))}
    </ol>
  </Band>
);

const SHARES = CREW.map((member, index) => ({
  cost: member.cost - (CREW[index - 1]?.cost ?? 0),
  id: member.id,
  name: member.name,
}));
const dollars = (amount: number): string => `$${amount.toFixed(2)}`;
const TOTAL = CREW.at(-1)?.cost ?? 0;

/** The price of one job, as large as it is small. */
export const CostBand = () => {
  const bars = useRef<HTMLUListElement>(null);
  const isInView = useInView(bars, "-15% 0px");
  return (
    <Band labelledBy="cost-title" tone="orange">
      <div className="nav:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] grid items-start gap-x-16 gap-y-5">
        <h2 className="site-title text-balance" id="cost-title">
          You always know what it cost.
        </h2>
        <p className="site-lead max-w-[27em] font-[450] text-pretty">
          One example job, to the cent, split by who spent it. Set a budget for
          the month and a cap for each thread. At 80% you get a warning. At the
          cap, work stops.
        </p>
      </div>
      <p className="mt-14 -ml-[0.05em] text-[min(33vw,31rem)] leading-[0.76] font-semibold tracking-[-0.075em] tabular-nums max-sm:mt-10">
        {dollars(TOTAL)}
      </p>
      <ul className="mt-14 max-sm:mt-10" ref={bars}>
        {SHARES.map(({ cost, id, name }) => (
          <li
            className="grid grid-cols-[2.5rem_7.5rem_minmax(0,1fr)_3.5rem] items-center gap-4 border-t border-[var(--site-line)] py-3 text-lg font-medium max-sm:grid-cols-[2rem_6rem_minmax(0,1fr)_3rem] max-sm:gap-2.5 max-sm:text-[15px]"
            key={id}
          >
            <Character id={id} />
            <span className="truncate">{name}</span>
            <span className="h-5">
              <span
                className="block h-full origin-left bg-[var(--site-ink)] transition-transform duration-700 ease-out motion-reduce:transition-none"
                style={{
                  transform: isInView ? "none" : "scaleX(0.04)",
                  width: `${(cost / TOTAL) * 100}%`,
                }}
              />
            </span>
            <span className="text-right tabular-nums">{dollars(cost)}</span>
          </li>
        ))}
      </ul>
    </Band>
  );
};

const YOURS: readonly { body: string; title: string }[] = [
  {
    title: "Your computer.",
    body: "The app brings its own database, board and agent runtime. They run on your machine, not on a server of ours.",
  },
  {
    title: "Your subscription.",
    body: "It thinks with the Claude or ChatGPT plan you already pay for. No API key to buy.",
  },
  {
    title: "Your GitHub.",
    body: "Agents work on branches and open pull requests, only in the repositories you pick.",
  },
];

/** Who owns what: everything is the visitor's. */
export const YoursBand = () => (
  <Band labelledBy="yours-title" tone="ink">
    <h2 className="sr-only" id="yours-title">
      Everything stays yours
    </h2>
    <ul>
      {YOURS.map(({ body, title }) => (
        <li
          className="nav:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] grid items-baseline gap-x-12 gap-y-4 border-t border-[var(--site-line)] py-10 first:border-t-0 first:pt-0 last:pb-0 max-sm:py-8"
          key={title}
        >
          <h3 className="site-title text-balance">{title}</h3>
          <p className="site-lead text-pretty text-[var(--site-soft)]">
            {body}
          </p>
        </li>
      ))}
    </ul>
    <Link className={`${MORE_CLASS} mt-14`} to="/security">
      How it keeps your code safe
      <MoreArrow />
    </Link>
  </Band>
);
