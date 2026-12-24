import { Link } from "@tanstack/react-router";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { Band, PageIntro } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";
import { Closing } from "#/components/site/closing.tsx";
import { Story } from "#/components/site/story.tsx";

const SETUP: readonly { body: string; time: string; title: string }[] = [
  {
    title: "Open the app",
    time: "about a minute",
    body: "The first launch sets up a database on your computer. After that it opens in a few seconds.",
  },
  {
    title: "Sign in with your plan",
    time: "one click",
    body: "Claude, ChatGPT or GitHub Copilot does the planning. Then connect the coding agent that does the typing.",
  },
  {
    title: "Pick your repositories",
    time: "one form on GitHub",
    body: "Handoff creates a private GitHub App on your account. You choose which repositories it can see.",
  },
  {
    title: "Write one sentence",
    time: "yours to spend",
    body: "Press Enter. The plan appears in the thread and the crew gets going.",
  },
];

const MACHINE: readonly { body: string; title: string }[] = [
  { title: "Board", body: "What you see and click" },
  { title: "Database", body: "Threads, costs, history" },
  { title: "Orchestrator", body: "Plans and hands out work" },
  { title: "Agents", body: "One working copy per run" },
];

const OUTSIDE: readonly { body: string; title: string }[] = [
  { title: "GitHub", body: "Branches and pull requests" },
  { title: "Your AI plan", body: "Claude, ChatGPT, Cursor, Copilot" },
  { title: "Tools you connect", body: "Sentry, Linear, Notion and more" },
];

const Boxes = ({
  items,
}: {
  items: readonly { body: string; title: string }[];
}) => (
  <ul className="grid gap-3 sm:grid-cols-2">
    {items.map(({ body, title }) => (
      <li
        className="rounded-xl border-[1.5px] border-[var(--site-line)] bg-[var(--site-ground)] p-5 last:odd:col-span-full"
        key={title}
      >
        <p className="text-xl font-semibold tracking-[-0.022em]">{title}</p>
        <p className="mt-1 text-[var(--site-soft)]">{body}</p>
      </li>
    ))}
  </ul>
);

export const HowItWorksPage = () => (
  <PublicShell>
    <PageIntro
      figure={<Character id="handoff" state="working" />}
      lead="You bring the sentence. Handoff turns it into a plan, a crew, a change and a pull request, and keeps the whole story in one thread."
      title="One sentence in. One pull request out."
    />
    <Story />
    <Band labelledBy="setup-title">
      <h2 className="site-title text-balance" id="setup-title">
        Set up before your coffee cools.
      </h2>
      <ol className="mt-14 max-sm:mt-9">
        {SETUP.map(({ body, time, title }) => (
          <li
            className="nav:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_11rem] grid items-baseline gap-x-10 gap-y-2 border-t border-[var(--site-line)] py-8 last:border-b"
            key={title}
          >
            <h3 className="site-heading text-balance">{title}</h3>
            <p className="text-[17px] leading-[1.5] text-[var(--site-soft)]">
              {body}
            </p>
            <p className="nav:text-right text-[17px] font-medium">{time}</p>
          </li>
        ))}
      </ol>
    </Band>
    <Band labelledBy="where-title" tone="ink">
      <h2 className="site-title max-w-[13em] text-balance" id="where-title">
        What runs where.
      </h2>
      <p className="site-lead mt-6 max-w-[34em] text-pretty text-[var(--site-soft)]">
        In the desktop app the whole product lives on your computer. It talks to
        the outside only through what you connect.
      </p>
      <div className="nav:grid-cols-[minmax(0,1.35fr)_auto_minmax(0,1fr)] mt-14 grid items-center gap-7 max-sm:mt-9">
        <div className="rounded-3xl border-[1.5px] border-[var(--site-text)] p-7 max-sm:p-5">
          <h3 className="site-heading mb-6 text-balance">Your computer</h3>
          <Boxes items={MACHINE} />
        </div>
        <span
          aria-hidden="true"
          className="mx-auto size-14 rounded-full bg-[var(--site-dab)]"
        />
        <div>
          <h3 className="site-heading mb-6 text-balance">Outside</h3>
          <Boxes items={OUTSIDE} />
        </div>
      </div>
      <Link
        className="mt-12 inline-block text-lg font-semibold underline decoration-[var(--site-dab)] decoration-[1.5px] underline-offset-[6px]"
        to="/security"
      >
        What that means for your code
      </Link>
    </Band>
    <Closing title="Your turn." />
  </PublicShell>
);
