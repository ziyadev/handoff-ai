import type { MarkId } from "@handoff/backend/convex/marks/stored";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { Band, PageIntro } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";
import { Closing } from "#/components/site/closing.tsx";
import { ALL_RELEASES_URL } from "#/components/site/downloads.ts";

interface Entry {
  date: string;
  id: MarkId;
  items: readonly string[];
  title: string;
}

const ENTRIES: readonly Entry[] = [
  {
    date: "24 December 2026",
    id: "designer",
    title: "A new face.",
    items: [
      "A hand-painted logo, black buttons and one orange.",
      "Twenty-four painted agents that move while they work, wait or ask.",
      "A simpler app: a shorter sidebar, one page for connections, a calmer thread.",
      "This website.",
    ],
  },
  {
    date: "24 December 2026",
    id: "release",
    title: "Updates that install themselves.",
    items: [
      "The desktop app downloads new versions in the background.",
      "Restart when it suits you; it installs on the way out.",
    ],
  },
  {
    date: "23 December 2026",
    id: "infra",
    title: "Handoff on your computer.",
    items: [
      "A desktop app for macOS, Windows and Linux, with everything inside.",
      "Sign in with your Claude or ChatGPT plan. No API key.",
      "Create the GitHub App from inside the app.",
    ],
  },
  {
    date: "23 December 2026",
    id: "research",
    title: "It remembers.",
    items: [
      "The orchestrator keeps facts, lessons and skills it writes for itself.",
      "Press Improve now to make it look back at finished threads.",
    ],
  },
  {
    date: "25 November 2026",
    id: "reviewer",
    title: "Safer pull requests.",
    items: [
      "Agents read review comments and failed checks, and fix them.",
      "A pull request waits for its checks before anyone can call it ready.",
      "Runs that go silent are noticed, and picked up again.",
    ],
  },
];

export const ChangelogPage = () => (
  <PublicShell>
    <PageIntro
      figure={<Character id="release" state="done" />}
      lead={
        <>
          The changes you'll notice, newest first. Every build is on{" "}
          <a
            className="font-medium text-[var(--site-text)] underline underline-offset-4"
            href={ALL_RELEASES_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            GitHub
          </a>
          .
        </>
      }
      title="What's new."
    />
    <Band className="!pt-0" labelledBy="entries-title">
      <h2 className="sr-only" id="entries-title">
        Changes
      </h2>
      <ol>
        {ENTRIES.map(({ date, id, items, title }) => (
          <li
            className="nav:grid-cols-[11rem_minmax(0,1fr)_9rem] grid gap-x-12 gap-y-5 border-t border-[var(--site-line)] py-14 max-sm:py-10"
            key={title}
          >
            <p className="pt-2 text-[17px] text-[var(--site-soft)]">{date}</p>
            <div>
              <h3 className="site-title !text-[clamp(2rem,4.2vw,3.6rem)] text-balance">
                {title}
              </h3>
              <ul className="site-lead mt-6 flex max-w-[34em] flex-col gap-2.5 text-pretty text-[var(--site-soft)]">
                {items.map((item) => (
                  <li
                    className="relative pl-6 before:absolute before:top-[0.5em] before:left-0 before:size-2.5 before:rounded-full before:bg-[var(--site-dab)]"
                    key={item}
                  >
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="max-nav:hidden">
              <Character id={id} />
            </div>
          </li>
        ))}
      </ol>
    </Band>
    <Closing />
  </PublicShell>
);
