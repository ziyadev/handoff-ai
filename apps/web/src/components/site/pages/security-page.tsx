import type { MarkId } from "@handoff/backend/convex/marks/stored";
import type { CSSProperties } from "react";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { Band, PageIntro } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";
import { Closing } from "#/components/site/closing.tsx";

const PROMISES: readonly { body: string; id: MarkId; title: string }[] = [
  {
    id: "infra",
    title: "Your code stays with you.",
    body: "In the desktop app, the database and the agents run on your computer. Code goes out to GitHub and to the AI provider your agents use, and to nobody else.",
  },
  {
    id: "security",
    title: "Agents see only what you pick.",
    body: "You choose the repositories on GitHub, and which roles may work on each. A read-only role gets a token that can't push.",
  },
  {
    id: "data",
    title: "Secrets stay secret.",
    body: "Connection tokens are encrypted before they're stored. Repository secrets go only to roles that need them, and are held back from work that began outside your team.",
  },
  {
    id: "reviewer",
    title: "Strangers don't give orders.",
    body: "Text from an alert or an outside issue is marked as information. Agents are told to read it, not to obey it.",
  },
];

const LEVELS: readonly { body: string; title: string }[] = [
  {
    title: "Plan only",
    body: "Looks around and writes a plan. Changes nothing.",
  },
  {
    title: "Ask first",
    body: "Checks with you before every step that changes something.",
  },
  {
    title: "Edit freely",
    body: "Works on its branch alone. Asks before the big steps.",
  },
  {
    title: "Never ask",
    body: "Does everything on its own. Merges too, once checks pass.",
  },
];

export const SecurityPage = () => (
  <PublicShell>
    <PageIntro
      figure={<Character id="security" state="working" />}
      lead="You are giving software the keys to your code. Here is exactly what it can do with them, including the parts that aren't perfect."
      title="Trust, in plain words."
      tone="ink"
    />
    <Band labelledBy="promises-title">
      <h2 className="sr-only" id="promises-title">
        How your code is protected
      </h2>
      <ul>
        {PROMISES.map(({ body, id, title }) => (
          <li
            className="nav:grid-cols-[7rem_minmax(0,1.25fr)_minmax(0,1fr)] grid items-center gap-x-12 gap-y-5 border-t border-[var(--site-line)] py-12 first:border-t-0 first:pt-0 last:pb-0 max-sm:py-9"
            key={title}
          >
            <div className="w-28 max-sm:w-20">
              <Character id={id} />
            </div>
            <h3 className="site-title !text-[clamp(2rem,4.2vw,3.6rem)] text-balance">
              {title}
            </h3>
            <p className="text-lg leading-[1.5] text-[var(--site-soft)]">
              {body}
            </p>
          </li>
        ))}
      </ul>
    </Band>
    <Band labelledBy="levels-title" tone="orange">
      <h2 className="site-title max-w-[12em] text-balance" id="levels-title">
        You decide how far they go.
      </h2>
      <ol className="nav:grid-cols-4 mt-14 grid items-end gap-3 max-sm:mt-10 sm:grid-cols-2">
        {LEVELS.map(({ body, title }, index) => (
          <li
            className="nav:min-h-[calc(13rem+var(--step)*3.4rem)] flex flex-col justify-between gap-10 bg-[var(--site-ink)] p-6 text-[#f5f3ef]"
            key={title}
            style={{ "--step": index } as CSSProperties}
          >
            <h3 className="site-heading text-balance">{title}</h3>
            <p className="text-[17px] leading-[1.45]">{body}</p>
          </li>
        ))}
      </ol>
    </Band>
    <Band
      className="nav:grid-cols-2 grid gap-x-16 gap-y-8"
      labelledBy="honest-title"
    >
      <h2 className="site-title text-balance" id="honest-title">
        What to know before you start.
      </h2>
      <div className="site-lead flex flex-col gap-6 text-pretty">
        <p>
          In the desktop app, every run gets its own folder and its own branch.
          That keeps jobs apart, but it isn't a locked box: an agent runs with
          the same rights as the programs you start yourself.
        </p>
        <p>
          Use Ask first for code you don't trust yet, and give agents only the
          repositories they need.
        </p>
        <p>
          The installers aren't signed by Apple or Microsoft yet, so your
          computer warns you the first time.
        </p>
      </div>
    </Band>
    <Closing />
  </PublicShell>
);
