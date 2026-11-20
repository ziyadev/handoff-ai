import { cn } from "cn";
import {
  ArrowRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloudIcon,
  TerminalIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import type { HarnessRuntime } from "#/lib/harness-types.ts";
import { useHarnesses } from "#/lib/harnesses.ts";

export interface HeroFilter {
  runtimes: HarnessRuntime[];
  status: "all" | "connected" | "available";
}

interface HeroTile {
  key: string;
  node: ReactNode;
}

interface Slide {
  cta: string;
  filter: HeroFilter;
  id: string;
  subtitle: string;
  tiles: HeroTile[];
  title: string;
}

const TILE_SIZE = 48;
const STAGGER_MS = 400;
const OFFSETS = [0, 22, 6, 26, 10, 20] as const;
const FLOAT_CSS = `
@keyframes harness-hero-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
@media (prefers-reduced-motion:no-preference){[data-hero-tile]{animation:harness-hero-float 5s ease-in-out infinite}}
`;

const BRING_YOUR_OWN = [
  "claude-code",
  "codex",
  "gemini-cli",
  "cursor",
  "github-copilot",
  "opencode",
];
const PROVIDERS = [
  "provider:anthropic",
  "provider:openai",
  "provider:google",
  "provider:xai",
  "provider:mistral",
  "provider:deepseek",
];

const RuntimeTile = ({ children }: { children: ReactNode }) => (
  <span
    aria-hidden="true"
    className="bg-surface-2 text-fg-2 grid size-12 shrink-0 place-items-center rounded-xl border"
  >
    {children}
  </span>
);

const logoTiles = (icons: string[]): HeroTile[] =>
  icons.map((icon) => ({
    key: icon,
    node: <HarnessTile icon={icon} size={TILE_SIZE} />,
  }));

const SLIDES: Slide[] = [
  {
    id: "byo",
    title: "Bring your own agent",
    subtitle:
      "Hand threads to Claude Code, Codex, Gemini CLI, Cursor and more.",
    cta: "Browse available",
    filter: { status: "available", runtimes: [] },
    tiles: logoTiles(BRING_YOUR_OWN),
  },
  {
    id: "runtime",
    title: "Run on your terms",
    subtitle: "Keep work on your machine or give every run a cloud sandbox.",
    cta: "Show local agents",
    filter: { status: "all", runtimes: ["local"] },
    tiles: [
      {
        key: "local",
        node: (
          <RuntimeTile>
            <TerminalIcon className="size-5" />
          </RuntimeTile>
        ),
      },
      {
        key: "cloud",
        node: (
          <RuntimeTile>
            <CloudIcon className="size-5" />
          </RuntimeTile>
        ),
      },
      ...logoTiles(["claude-code", "codex-cloud"]),
    ],
  },
  {
    id: "models",
    title: "Pick any model",
    subtitle: "Each harness ships with the models its vendor supports.",
    cta: "See all harnesses",
    filter: { status: "all", runtimes: [] },
    tiles: logoTiles(PROVIDERS),
  },
];

const ArrowButton = ({
  children,
  label,
  onClick,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
}) => (
  <button
    aria-label={label}
    className="text-fg-2 bg-background hover:bg-surface-2 hover:text-foreground grid size-7 place-items-center rounded-full border transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
    onClick={onClick}
    type="button"
  >
    {children}
  </button>
);

export const HarnessesHero = ({
  onApplyFilter,
}: {
  onApplyFilter: (filter: HeroFilter) => void;
}) => {
  const harnesses = useHarnesses();
  const [index, setIndex] = useState(0);
  const connected = harnesses.filter((harness) => harness.connection).length;
  const available = harnesses.filter(
    (harness) => !harness.connection && harness.status !== "coming-soon"
  ).length;
  const slide = SLIDES[index] ?? SLIDES[0];

  const step = (delta: number) => () =>
    setIndex((current) => (current + delta + SLIDES.length) % SLIDES.length);
  const goTo = (target: number) => () => setIndex(target);
  const apply = useCallback(
    () => onApplyFilter(slide.filter),
    [onApplyFilter, slide]
  );

  return (
    <section
      aria-label="Featured harnesses"
      aria-roledescription="carousel"
      className="animate-rise-in bg-surface-2 relative mb-5 overflow-hidden rounded-xl border"
    >
      <style>{FLOAT_CSS}</style>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_85%_0%,var(--brand-soft),transparent_60%)]"
      />
      <div
        className="relative flex flex-col gap-6 p-5 sm:p-7 lg:flex-row lg:items-center lg:justify-between"
        key={slide.id}
      >
        <div className="max-w-md min-w-0">
          <p className="text-brand text-2xs mb-2 font-semibold tracking-[0.06em] uppercase">
            Curated by Handoff
          </p>
          <h2 className="text-xl font-semibold tracking-tight">
            {slide.title}
          </h2>
          <p className="text-fg-2 mt-1 text-sm">{slide.subtitle}</p>
          <p className="text-fg-3 mt-2 text-xs tabular-nums">
            {connected} connected · {available} available
          </p>
          <button
            className="bg-foreground text-fg-inv mt-4 inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-sm font-medium outline-none hover:opacity-90 focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
            onClick={apply}
            type="button"
          >
            {slide.cta}
            <ArrowRightIcon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
        <div className="flex flex-wrap items-start gap-3 pb-7">
          {slide.tiles.map((tile, position) => (
            <span
              className="block"
              data-hero-tile=""
              key={`${slide.id}-${tile.key}`}
              style={{
                marginTop: OFFSETS[position % OFFSETS.length],
                animationDelay: `${position * STAGGER_MS}ms`,
              }}
            >
              {tile.node}
            </span>
          ))}
        </div>
      </div>
      <div className="absolute right-4 bottom-3 left-5 flex items-center justify-between sm:right-5 sm:left-7">
        <div className="flex items-center gap-1.5">
          {SLIDES.map((item, position) => (
            <button
              aria-current={position === index}
              aria-label={`Go to slide ${position + 1}: ${item.title}`}
              className={cn(
                "h-1.5 rounded-full transition-all outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]",
                position === index
                  ? "bg-foreground w-4"
                  : "bg-border-strong w-1.5"
              )}
              key={item.id}
              onClick={goTo(position)}
              type="button"
            />
          ))}
        </div>
        <div className="hidden items-center gap-1.5 sm:flex">
          <ArrowButton label="Previous slide" onClick={step(-1)}>
            <ChevronLeftIcon aria-hidden="true" className="size-3.5" />
          </ArrowButton>
          <ArrowButton label="Next slide" onClick={step(1)}>
            <ChevronRightIcon aria-hidden="true" className="size-3.5" />
          </ArrowButton>
        </div>
      </div>
    </section>
  );
};
