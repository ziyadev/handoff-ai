import {
  ArchiveIcon,
  ArrowRight02Icon,
  Pulse01Icon,
  SignalHighIcon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import { DownloadCtas } from "#/components/landing/download-section.tsx";
import { SHOWN_HARNESSES } from "#/components/landing/landing-data.ts";
import { MockFrame } from "#/components/landing/mock-frame.tsx";
import { BoardShellMock } from "#/components/landing/mocks/board-shell-mock.tsx";
import {
  CONTAINER,
  EYEBROW,
  FeatureItem,
} from "#/components/landing/section.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { harnessIconId } from "#/lib/models.ts";

// DESIGN.md 9 hero: news chip, brand line, what the product does, the calls
// to action and the harnesses it runs on, then the Threads board at rest
// and three notes on what the board shows.

const BOARD_LABEL =
  "The Threads board: Backlog, Todo, In progress and In review columns with prioritised thread cards, three of them being worked on by agents.";

const HarnessStrip = () => (
  <div className="mt-4 flex flex-col items-center gap-2.5">
    <p className={EYEBROW}>Agents run on</p>
    <ul className="flex flex-wrap justify-center gap-2">
      {SHOWN_HARNESSES.map((harness) => (
        <li
          className="bg-background text-fg-2 rounded-pill inline-flex h-5 items-center gap-[5px] border pr-[7px] pl-1.5 text-xs whitespace-nowrap"
          key={harness.id}
        >
          <HarnessIcon harness={harnessIconId(harness.id)} size={12} />
          {harness.name}
        </li>
      ))}
    </ul>
  </div>
);

export const Hero = () => (
  <section aria-labelledby="hero-title">
    <div
      className={`${CONTAINER} flex flex-col items-center gap-5 pt-24 pb-12 text-center max-sm:pt-14`}
    >
      <Badge asChild className="animate-rise-in">
        <Link hash="download" to="/">
          <span className="bg-green size-1.5 rounded-full" />
          New · Desktop app for macOS, Windows and Linux
          <Icon className="size-3" icon={ArrowRight02Icon} />
        </Link>
      </Badge>
      <h1
        className="animate-rise-in max-w-[820px] text-[44px] leading-[1.05] font-semibold tracking-[-0.03em] text-balance max-[400px]:text-[38px] sm:text-[56px]"
        id="hero-title"
      >
        Hand off the work. Keep the thread.
      </h1>
      <p className="animate-rise-in text-fg-2 text-md max-w-[620px] leading-[1.5] text-balance [animation-delay:35ms] sm:text-lg">
        Describe the change. An orchestrator plans it, hands each part to a
        coding agent in its own sandbox, and opens a pull request for you to
        review on GitHub. Every thread shows what it cost, live.
      </p>
      <DownloadCtas className="animate-rise-in mt-2 [animation-delay:70ms]" />
      <HarnessStrip />
      <MockFrame
        className="animate-rise-in mt-14 w-full scroll-mt-20 text-left [animation-delay:100ms] max-sm:mt-10"
        elevated
        fade
        id="board"
        innerClassName="h-[600px] max-nav:h-[520px] max-sm:h-[460px]"
        label={BOARD_LABEL}
      >
        <BoardShellMock />
      </MockFrame>
      <ul className="mt-1 grid w-full gap-4 text-left sm:grid-cols-3">
        <FeatureItem headingLevel={2} icon={ArchiveIcon} title="Backlog waits.">
          Park a thread in Backlog and no agent starts. Drag it to Todo when it
          should run.
        </FeatureItem>
        <FeatureItem
          headingLevel={2}
          icon={SignalHighIcon}
          title="Priority sets the order."
        >
          Urgent to none. Each column sorts by priority, so the top card is the
          next one that matters.
        </FeatureItem>
        <FeatureItem
          headingLevel={2}
          icon={Pulse01Icon}
          title="Live on every card."
        >
          A working dot while an agent runs, plan progress, and the thread's
          spend so far.
        </FeatureItem>
      </ul>
    </div>
  </section>
);
