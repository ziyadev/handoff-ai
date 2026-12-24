import type { MarkId } from "@handoff/backend/convex/marks/stored";
import { Download04Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useState } from "react";
import { PublicShell } from "#/components/public/public-shell.tsx";
import type { Tone } from "#/components/site/band.tsx";
import { Band, PageIntro, WIDE } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";
import { Closing } from "#/components/site/closing.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { publicFile } from "#/lib/static-site.ts";

const FIELDS: Record<Tone, string> = {
  ink: "site-ink",
  orange: "site-orange",
  paper: "site-paper",
};

const LOGOS: readonly { file: string; name: string; tone: Tone }[] = [
  { tone: "paper", file: "on-light", name: "On paper" },
  { tone: "ink", file: "on-dark", name: "On black" },
  { tone: "orange", file: "on-orange", name: "On orange" },
];

const FileLink = ({ file, label }: { file: `/${string}`; label: string }) => (
  <a
    className="inline-flex min-h-11 items-center gap-1.5 text-[17px] font-medium underline-offset-4 hover:underline"
    download
    href={publicFile(file)}
  >
    <Icon className="size-4.5" icon={Download04Icon} />
    {label}
  </a>
);

/** Three full fields, so the logo is seen the way it is used. */
const LogoFields = () => (
  <section aria-label="Logo" className="nav:grid-cols-3 grid">
    {LOGOS.map(({ file, name, tone }) => (
      <div
        className={cn(
          // The first field is the light one in dark mode too.
          "site-band flex flex-col px-8 pt-24 pb-7 max-sm:px-5 max-sm:pt-16",
          FIELDS[tone],
          tone === "paper" && "site-always-light"
        )}
        key={file}
      >
        <img
          alt={`Handoff logo ${name.toLowerCase()}`}
          className="mx-auto w-[min(78%,340px)]"
          height={88}
          src={publicFile(`/brand/handoff-logo-${file}.svg`)}
          width={380}
        />
        <div className="mt-20 flex flex-wrap items-center gap-x-5 max-sm:mt-12">
          <span className="mr-auto text-[17px]">{name}</span>
          <FileLink file={`/brand/handoff-logo-${file}.svg`} label="Logo" />
          <FileLink file={`/brand/handoff-mark-${file}.svg`} label="Mark" />
        </div>
      </div>
    ))}
  </section>
);

const COLOURS: readonly {
  className: string;
  hex: string;
  name: string;
  use: string;
}[] = [
  {
    name: "Ink",
    hex: "#1C1B19",
    use: "Words, brush strokes and every main button.",
    className: "bg-[#1c1b19] text-[#f5f3ef] sm:col-span-3",
  },
  {
    name: "Orange",
    hex: "#E53E1E",
    use: "The ball. One orange part per picture, and whatever needs you.",
    className: "bg-[#e53e1e] text-[#0f0e0d] sm:col-span-2",
  },
  {
    name: "Paper",
    hex: "#F5F3EF",
    use: "The ground. Warm, never plain grey.",
    className:
      "bg-[#f5f3ef] text-[#1c1b19] border border-[#d9d5cc] sm:col-span-2",
  },
  {
    name: "Poster orange",
    hex: "#F04C27",
    use: "Only for whole fields, with black on top.",
    className: "bg-[#f04c27] text-[#0f0e0d] sm:col-span-3",
  },
];

const COPIED_MS = 1400;

const Colour = ({ colour }: { colour: (typeof COLOURS)[number] }) => {
  const [isCopied, setIsCopied] = useState(false);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(colour.hex);
      setIsCopied(true);
      window.setTimeout(() => setIsCopied(false), COPIED_MS);
    } catch {
      // No clipboard here: the value is on screen to copy by hand.
    }
  }, [colour.hex]);
  return (
    <li className={cn("grid", colour.className)}>
      <button
        className="flex min-h-60 flex-col p-6 text-left max-sm:min-h-44 max-sm:p-5"
        onClick={copy}
        type="button"
      >
        <span className="site-heading text-balance">{colour.name}</span>
        <span className="mt-2 max-w-[24em] text-[17px] leading-[1.4]">
          {colour.use}
        </span>
        <span
          aria-live="polite"
          className="mt-auto pt-6 text-[17px] font-semibold tabular-nums"
        >
          {isCopied ? "Copied" : colour.hex}
        </span>
      </button>
    </li>
  );
};

const PAINTED: readonly { id: MarkId; rule: string }[] = [
  { id: "qa", rule: "One to four strokes, cut like paper." },
  { id: "reviewer", rule: "One orange part. Never two." },
  { id: "night", rule: "No faces, no arms, no legs." },
  { id: "translator", rule: "It moves because it's working." },
];

const DONTS: readonly string[] = [
  "Recolour the ball.",
  "Put a shadow, a glow or a gradient on the brush.",
  "Stretch, tilt or outline the logo.",
  "Draw a new version of the mark. Use the files.",
  "Set the logo on a busy photo.",
  "Make every button orange. Buttons are black.",
];

const VOICE: readonly { no: string; yes: string }[] = [
  {
    yes: "Fixer opened a pull request.",
    no: "Your AI-powered workflow has completed successfully.",
  },
  {
    yes: "It cost $1.84.",
    no: "Leverage transparent usage-based insights.",
  },
  {
    yes: "The test failed. Investigator is on it.",
    no: "Oops! Something went wrong.",
  },
];

export const BrandPage = () => (
  <PublicShell>
    <PageIntro
      figure={<Character id="handoff" state="working" />}
      lead="A brush, black ink and one orange ball that is always being passed on. That's the whole brand. Take what you need."
      title="Two posts and a ball."
    />
    <LogoFields />
    <Band labelledBy="logo-title">
      <div className="nav:grid-cols-2 grid items-center gap-x-16 gap-y-12">
        <div>
          <h2 className="site-title text-balance" id="logo-title">
            Give it air.
          </h2>
          <p className="site-lead mt-6 max-w-[27em] text-pretty text-[var(--site-soft)]">
            Leave at least one ball of space on every side. Below 32 pixels the
            brush closes its slits, so use the small app icon there.
          </p>
          <div className="mt-6 flex flex-wrap gap-x-6">
            <FileLink file="/icon-512.png" label="App icon, 512 px" />
            <FileLink file="/favicon.svg" label="Small icon" />
          </div>
        </div>
        <div className="mx-auto w-full max-w-[520px] border-[1.5px] border-dashed border-[var(--site-dab)] p-[15%]">
          <div className="outline-[1.5px] outline-[var(--site-line)]">
            <Character id="handoff" />
          </div>
        </div>
      </div>
    </Band>
    <section aria-labelledby="colour-title" className="site-band site-ink">
      <div className={cn(WIDE, "py-28 max-sm:py-16")}>
        <h2 className="site-title text-balance" id="colour-title">
          Black does the work. Orange gets the attention.
        </h2>
        <ul className="mt-14 grid gap-3 max-sm:mt-9 sm:grid-cols-5">
          {COLOURS.map((colour) => (
            <Colour colour={colour} key={colour.name} />
          ))}
        </ul>
        <p className="mt-6 text-[17px] text-[var(--site-soft)]">
          Click a colour to copy it.
        </p>
      </div>
    </section>
    <Band labelledBy="type-title">
      <div className="nav:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] grid items-end gap-x-14 gap-y-10">
        <p
          aria-hidden="true"
          className="text-[min(44vw,33rem)] leading-[0.74] font-semibold tracking-[-0.075em]"
        >
          Aa
        </p>
        <div>
          <h2 className="site-title text-balance" id="type-title">
            Geist, big and tight.
          </h2>
          <p className="site-lead mt-6 text-pretty text-[var(--site-soft)]">
            Semibold for headlines, close together, always in sentence case.
            Regular for everything you read. Geist Mono only for code and file
            names.
          </p>
          <a
            className="mt-6 inline-block text-lg font-semibold underline decoration-[var(--site-dab)] decoration-[1.5px] underline-offset-[6px]"
            href="https://vercel.com/font"
            rel="noopener noreferrer"
            target="_blank"
          >
            Get the font
          </a>
        </div>
      </div>
    </Band>
    <Band labelledBy="painted-title" tone="ink">
      <h2 className="site-title text-balance" id="painted-title">
        How we paint.
      </h2>
      <ul className="nav:grid-cols-4 mt-16 grid grid-cols-2 gap-x-12 gap-y-12 max-sm:mt-10 max-sm:gap-x-6">
        {PAINTED.map(({ id, rule }) => (
          <li key={id}>
            <Character id={id} state="working" />
            <p className="site-heading mt-7 !text-[clamp(1.2rem,1.9vw,1.6rem)] text-balance">
              {rule}
            </p>
          </li>
        ))}
      </ul>
    </Band>
    <Band labelledBy="voice-title">
      <h2 className="site-title text-balance" id="voice-title">
        Say it like a person.
      </h2>
      <ul className="mt-14 max-sm:mt-9">
        {VOICE.map(({ no, yes }) => (
          <li
            className="nav:grid-cols-2 grid items-baseline gap-x-14 gap-y-2 border-t border-[var(--site-line)] py-8 last:border-b"
            key={yes}
          >
            <p className="site-heading text-balance">{yes}</p>
            <p className="site-lead text-pretty text-[var(--site-soft)] line-through decoration-[var(--site-dab)] decoration-2">
              <span className="sr-only">Not: </span>
              {no}
            </p>
          </li>
        ))}
      </ul>
    </Band>
    <Band labelledBy="dont-title" tone="ink">
      <h2 className="site-title text-balance" id="dont-title">
        Please don't.
      </h2>
      <ul className="nav:grid-cols-2 mt-14 grid gap-x-14 max-sm:mt-9">
        {DONTS.map((rule) => (
          <li
            className="site-heading border-t border-[var(--site-line)] py-6 text-balance"
            key={rule}
          >
            {rule}
          </li>
        ))}
      </ul>
    </Band>
    <Closing />
  </PublicShell>
);
