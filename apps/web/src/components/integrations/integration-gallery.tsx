import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  SparklesIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useState } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type {
  IntegrationCategory,
  IntegrationDefinition,
} from "#/lib/integration-types.ts";

// Placeholder "screenshots" drawn with DOM + tokens so they follow the theme
// and need no image assets. Decorative: each slide has a text caption.

type SlideKind = "chat" | "trace" | "result";

const SLIDES: readonly SlideKind[] = ["chat", "trace", "result"];

const caption = (kind: SlideKind, name: string) => {
  if (kind === "chat") {
    return `Ask in any thread; the agent calls ${name} when it needs to`;
  }
  if (kind === "trace") {
    return "Every tool call is logged in the run, with its arguments";
  }
  return "Results come back as structured data, not screenshots";
};

const Window = ({
  title,
  children,
}: {
  children: ReactNode;
  title: string;
}) => (
  <div className="bg-background flex h-full flex-col overflow-hidden rounded-lg border shadow-[0_8px_24px_-16px_rgba(0,0,0,.35)]">
    <div className="border-divider flex h-6 shrink-0 items-center gap-1 border-b px-2.5">
      <span className="size-[7px] rounded-full bg-[color-mix(in_srgb,var(--red)_70%,transparent)]" />
      <span className="size-[7px] rounded-full bg-[color-mix(in_srgb,var(--amber)_70%,transparent)]" />
      <span className="size-[7px] rounded-full bg-[color-mix(in_srgb,var(--green)_70%,transparent)]" />
      <span className="mx-auto font-mono text-[10.5px] opacity-60">
        {title}
      </span>
    </div>
    <div className="min-h-0 flex-1 overflow-hidden p-3">{children}</div>
  </div>
);

const Bar = ({ className }: { className?: string }) => (
  <span className={cn("bg-surface-3 block h-1.5 rounded-full", className)} />
);

// ---- Result cards, one per primary category --------------------------------------

const Row = ({ children }: { children: ReactNode }) => (
  <div className="border-divider flex items-center gap-2 border-t px-2 py-1.5 first:border-t-0">
    {children}
  </div>
);

const SPARK = [3, 5, 4, 7, 6, 9, 14, 22, 18, 26, 24, 30] as const;

const ObservabilityResult = () => (
  <div className="flex flex-col gap-2 rounded-md border p-2.5">
    <div className="flex items-center gap-1.5">
      <span className="text-red rounded-[4px] bg-[color-mix(in_srgb,var(--red)_10%,transparent)] px-1 text-[10px] font-semibold">
        Error
      </span>
      <span className="text-fg-3 font-mono text-[10px]">WEB-3F2</span>
    </div>
    <p className="font-mono text-[11.5px] leading-tight font-medium">
      TypeError: Cannot read properties of undefined (reading 'total')
    </p>
    <p className="text-fg-3 font-mono text-[10px]">src/checkout/cart.ts:118</p>
    <div aria-hidden="true" className="flex items-end gap-[3px] pt-1">
      {SPARK.map((value, index) => (
        <span
          className={cn(
            "w-1.5 rounded-[1px]",
            index > 6
              ? "bg-[color-mix(in_srgb,var(--red)_70%,transparent)]"
              : "bg-border-strong"
          )}
          // biome-ignore lint/suspicious/noArrayIndexKey: static decorative bars
          key={index}
          style={{ height: value }}
        />
      ))}
      <span className="text-fg-3 ml-auto text-[10px]">
        1.2k events · 84 users · since v2.14.0
      </span>
    </div>
  </div>
);

const TICKETS = [
  ["WEB-412", "Checkout total flickers on coupon apply", "var(--st-progress)"],
  ["WEB-405", "Export button missing on mobile", "var(--st-review)"],
  ["WEB-398", "Rate limit settings page", "var(--st-todo)"],
] as const;

const TicketsResult = () => (
  <div className="rounded-md border">
    {TICKETS.map(([key, title, color]) => (
      <Row key={key}>
        <span
          className="size-2.5 shrink-0 rounded-full border-[1.5px]"
          style={{ borderColor: color }}
        />
        <span className="text-fg-3 font-mono text-[10px]">{key}</span>
        <span className="min-w-0 truncate text-[11.5px]">{title}</span>
      </Row>
    ))}
  </div>
);

const TABLE = [
  ["acme.dev", "Pro", "2", "$480"],
  ["northwind.io", "Team", "1", "$120"],
  ["globex.com", "Pro", "3", "$720"],
] as const;

const TableResult = () => (
  <div className="overflow-hidden rounded-md border text-[11px]">
    <div className="bg-sunken text-fg-3 grid grid-cols-[1.4fr_1fr_0.6fr_0.8fr] px-2 py-1 font-medium">
      <span>customer</span>
      <span>plan</span>
      <span>subs</span>
      <span className="text-right">mrr</span>
    </div>
    {TABLE.map(([customer, plan, subs, mrr]) => (
      <div
        className="border-divider grid grid-cols-[1.4fr_1fr_0.6fr_0.8fr] border-t px-2 py-1 font-mono tabular-nums"
        key={customer}
      >
        <span className="truncate">{customer}</span>
        <span>{plan}</span>
        <span>{subs}</span>
        <span className="text-right">{mrr}</span>
      </div>
    ))}
  </div>
);

const MESSAGES = [
  ["Priya", "Rolling back 2.14 fixed it for now."],
  ["Sam", "Root cause is the cart total race. Fix incoming."],
] as const;

const MessagesResult = () => (
  <div className="flex flex-col gap-1.5 rounded-md border p-2">
    {MESSAGES.map(([author, text]) => (
      <div className="flex gap-1.5" key={author}>
        <span className="bg-surface-3 text-fg-2 grid size-4 shrink-0 place-items-center rounded-full text-[9px] font-semibold">
          {author[0]}
        </span>
        <p className="text-[11px] leading-snug">
          <span className="font-semibold">{author}</span>{" "}
          <span className="text-fg-2">{text}</span>
        </p>
      </div>
    ))}
  </div>
);

const DesignResult = () => (
  <div className="bg-sunken grid grid-cols-3 gap-1.5 rounded-md border p-2">
    {["Starter", "Pro", "Team"].map((plan, index) => (
      <div
        className={cn(
          "bg-background flex flex-col gap-1 rounded-[5px] border p-1.5",
          index === 1 &&
            "border-brand-line shadow-[0_0_0_2px_var(--brand-soft)]"
        )}
        key={plan}
      >
        <span className="text-[10px] font-semibold">{plan}</span>
        <Bar className="w-2/3" />
        <Bar className="w-1/2" />
        <span
          className={cn(
            "mt-1 h-2.5 rounded-[3px]",
            index === 1 ? "bg-primary" : "bg-surface-3"
          )}
        />
      </div>
    ))}
  </div>
);

const DEPLOYS = [
  ["feat/checkout", "Error", "var(--red)", "2m"],
  ["main", "Ready", "var(--green)", "1h"],
  ["fix/export", "Ready", "var(--green)", "3h"],
] as const;

const DeploysResult = () => (
  <div className="rounded-md border">
    {DEPLOYS.map(([branch, state, color, age]) => (
      <Row key={branch}>
        <span
          className="size-1.5 shrink-0 rounded-full"
          style={{ background: color }}
        />
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
          {branch}
        </span>
        <span className="text-fg-2 text-[10.5px]">{state}</span>
        <span className="text-fg-3 text-[10.5px] tabular-nums">{age}</span>
      </Row>
    ))}
  </div>
);

const DocResult = () => (
  <div className="flex flex-col gap-1.5 rounded-md border p-2.5">
    <span className="text-[12px] font-semibold">Billing v2 · Acceptance</span>
    {["w-full", "w-11/12", "w-4/5", "w-2/3"].map((width) => (
      <span className="flex items-center gap-1.5" key={width}>
        <Icon className="text-green size-2.5 shrink-0" icon={Tick02Icon} />
        <Bar className={width} />
      </span>
    ))}
  </div>
);

const ListResult = ({
  integration,
}: {
  integration: IntegrationDefinition;
}) => (
  <div className="rounded-md border">
    {integration.sampleTools.slice(0, 3).map((tool) => (
      <Row key={tool.name}>
        <IntegrationIcon name={integration.icon} size={10} />
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
          {tool.name}
        </span>
        <Bar className="w-10" />
      </Row>
    ))}
  </div>
);

const resultFor: Record<
  IntegrationCategory,
  (props: { integration: IntegrationDefinition }) => ReactNode
> = {
  observability: ObservabilityResult,
  "project-management": TicketsResult,
  data: TableResult,
  communication: MessagesResult,
  design: DesignResult,
  cloud: DeploysResult,
  productivity: DocResult,
  "crm-support": MessagesResult,
  "dev-tools": ListResult,
};

const Result = ({ integration }: { integration: IntegrationDefinition }) => {
  const Component = resultFor[integration.categories[0] ?? "dev-tools"];
  return <Component integration={integration} />;
};

// ---- Slides --------------------------------------------------------------------------

/** Sample tools are generated read-first, so the first one does real work. */
const firstReadTool = (integration: IntegrationDefinition) =>
  integration.sampleTools.find((tool) => tool.readOnly)?.name ??
  integration.sampleTools[0]?.name ??
  "call";

const ChatSlide = ({ integration }: { integration: IntegrationDefinition }) => (
  <Window title="handoff.ai / HND-58">
    <div className="flex h-full flex-col gap-2.5">
      <div className="bg-surface-2 ml-auto max-w-[82%] rounded-[10px] rounded-br-[3px] px-2.5 py-1.5 text-[12px] leading-snug">
        {integration.prompt}
      </div>
      <div className="flex gap-2">
        <LeadAvatar className="mt-0.5" size={18} />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="bg-sunken text-fg-2 inline-flex w-fit items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[10.5px]">
            <IntegrationIcon name={integration.icon} size={10} />
            <span className="font-medium">{integration.name}</span>
            <span className="text-fg-3 font-mono">
              {firstReadTool(integration)}
            </span>
            <Icon className="text-green size-2.5" icon={Tick02Icon} />
          </span>
          <Result integration={integration} />
        </div>
      </div>
    </div>
  </Window>
);

const TraceSlide = ({
  integration,
}: {
  integration: IntegrationDefinition;
}) => {
  const calls = integration.sampleTools.slice(0, 4);
  return (
    <Window title="run · HND-58 · tool calls">
      <ol className="flex flex-col gap-1.5">
        {calls.map((tool, index) => (
          <li
            className="bg-sunken flex items-center gap-2 rounded-md border px-2 py-1.5"
            key={tool.name}
          >
            <span className="text-fg-3 w-3 font-mono text-[10px] tabular-nums">
              {index + 1}
            </span>
            <IntegrationIcon name={integration.icon} size={11} />
            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
              {tool.name}
              <span className="text-fg-3">({index === 0 ? "" : "{ … }"})</span>
            </span>
            <span
              className={cn(
                "rounded-[3px] px-1 text-[9.5px] font-semibold uppercase",
                tool.readOnly
                  ? "text-fg-3 bg-surface-3"
                  : "text-amber bg-[color-mix(in_srgb,var(--amber)_12%,transparent)]"
              )}
            >
              {tool.readOnly ? "read" : "write"}
            </span>
            <span className="text-fg-3 text-[10px] tabular-nums">
              {120 + index * 85}ms
            </span>
            <Icon className="text-green size-3" icon={Tick02Icon} />
          </li>
        ))}
      </ol>
    </Window>
  );
};

const ResultSlide = ({
  integration,
}: {
  integration: IntegrationDefinition;
}) => (
  <Window title={`${integration.name} · result`}>
    <div className="flex h-full flex-col gap-2">
      <p className="text-fg-2 flex items-center gap-1.5 text-[11.5px]">
        <Icon className="text-fg-3 size-3" icon={SparklesIcon} />
        Summary for the thread
      </p>
      <Result integration={integration} />
      <div className="flex flex-col gap-1">
        <Bar className="w-full" />
        <Bar className="w-5/6" />
        <Bar className="w-2/3" />
      </div>
    </div>
  </Window>
);

const slideFor: Record<
  SlideKind,
  (props: { integration: IntegrationDefinition }) => ReactNode
> = { chat: ChatSlide, trace: TraceSlide, result: ResultSlide };

const navButton =
  "absolute top-1/2 -translate-y-1/2 rounded-full bg-background/90 shadow-pop backdrop-blur transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100";

/** Preview carousel (APG carousel pattern: buttons + slide picker). */
export const IntegrationGallery = ({
  integration,
}: {
  integration: IntegrationDefinition;
}) => {
  const [index, setIndex] = useState(0);
  const count = SLIDES.length;
  const show = (next: number) => () => setIndex((next + count) % count);
  const current = SLIDES[index] ?? "chat";

  return (
    <section
      aria-label={`${integration.name} previews`}
      aria-roledescription="carousel"
    >
      <div className="group bg-sunken relative overflow-clip rounded-xl border">
        <div
          className="ease-out-quint flex transition-transform duration-500 motion-reduce:transition-none"
          style={{ transform: `translateX(-${index * 100}%)` }}
        >
          {SLIDES.map((kind, slideIndex) => {
            const Slide = slideFor[kind];
            return (
              <figure
                aria-label={`${slideIndex + 1} of ${count}: ${caption(kind, integration.name)}`}
                aria-roledescription="slide"
                className="m-0 aspect-[16/10] w-full shrink-0 p-4 max-sm:aspect-[4/3] max-sm:p-3"
                inert={slideIndex !== index}
                key={kind}
              >
                <Slide integration={integration} />
              </figure>
            );
          })}
        </div>
        <Button
          aria-label="Previous preview"
          className={cn(navButton, "left-2")}
          onClick={show(index - 1)}
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={ArrowLeft01Icon} />
        </Button>
        <Button
          aria-label="Next preview"
          className={cn(navButton, "right-2")}
          onClick={show(index + 1)}
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={ArrowRight01Icon} />
        </Button>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <p aria-live="polite" className="text-fg-2 min-w-0 flex-1 text-sm">
          {caption(current, integration.name)}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          {SLIDES.map((kind, slideIndex) => (
            <button
              aria-current={slideIndex === index ? "true" : undefined}
              aria-label={`Show preview ${slideIndex + 1}`}
              className="group/dot grid size-5 place-items-center rounded-full outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
              key={kind}
              onClick={show(slideIndex)}
              type="button"
            >
              <span
                className={cn(
                  "ease-out-quint block h-1.5 rounded-full transition-all duration-300",
                  slideIndex === index
                    ? "bg-foreground w-4"
                    : "bg-border-strong group-hover/dot:bg-fg-4 w-1.5"
                )}
              />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
