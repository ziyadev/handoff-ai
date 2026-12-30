import type { AppComponent, Tone } from "@handoff/backend/convex/appModel";
import { SentIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent, CSSProperties, FormEvent, ReactNode } from "react";
import { useCallback, useState } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Markdown } from "#/components/markdown.tsx";
import { Alert, AlertDescription, AlertTitle } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Progress } from "#/components/ui/progress.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Separator } from "#/components/ui/separator.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "#/components/ui/tabs.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import { toneVar } from "#/lib/apps.ts";
import { glyphOf } from "./app-icon.tsx";
import { titleOf } from "./app-integration.tsx";
import {
  blockedSourceOf,
  showValue,
  useRuntime,
  useValue,
  valueFormat,
} from "./app-runtime.tsx";

// The layout, text and input components of spec apps (appModel component
// types), drawn with Handoff's own components and tokens (DESIGN.md). Data
// views (table, list, chart, form) are in app-data-views.tsx.

export type Of<T extends AppComponent["type"]> = Extract<
  AppComponent,
  { type: T }
>;

const Children = ({ ids }: { ids: readonly string[] }) => {
  const { render } = useRuntime();
  return <>{ids.map((id) => render(id))}</>;
};

// ---- Layout -----------------------------------------------------------------------------------

const GAPS = { sm: "gap-2", md: "gap-3.5", lg: "gap-6" } as const;
const ALIGNS = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
} as const;

export const StackBlock = ({ c }: { c: Of<"stack"> }) => (
  <div
    className={cn(
      "flex min-w-0",
      c.direction === "horizontal"
        ? "flex-row flex-wrap items-center"
        : "flex-col",
      GAPS[c.gap ?? "md"],
      c.align ? ALIGNS[c.align] : null
    )}
  >
    <Children ids={c.children} />
  </div>
);

const GRID_COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "@xl:grid-cols-2",
  3: "@xl:grid-cols-2 @4xl:grid-cols-3",
  4: "@md:grid-cols-2 @4xl:grid-cols-4",
};

/** How many of the grid's columns a child takes, once the grid has them. */
const GRID_SPANS: Record<number, string> = {
  2: "@xl:col-span-2",
  3: "@xl:col-span-2 @4xl:col-span-3",
  4: "@md:col-span-2 @4xl:col-span-4",
};

const GridChild = ({ id, span }: { id: string; span: number }) => {
  const { render } = useRuntime();
  return <div className={cn("min-w-0", GRID_SPANS[span])}>{render(id)}</div>;
};

export const GridBlock = ({ c }: { c: Of<"grid"> }) => (
  <div className={cn("grid min-w-0 gap-3.5", GRID_COLUMNS[c.columns])}>
    {c.spans ? (
      c.children.map((id) => (
        <GridChild
          id={id}
          key={id}
          span={Math.min(c.spans?.[id] ?? 1, c.columns)}
        />
      ))
    ) : (
      <Children ids={c.children} />
    )}
  </div>
);

const CARD_VARIANTS = {
  plain: "bg-card",
  tinted:
    "border-[color-mix(in_oklch,var(--brand)_22%,var(--border))] bg-[color-mix(in_oklch,var(--brand)_5%,var(--card))]",
  sunken: "bg-surface-2",
} as const;

export const CardBlock = ({ c }: { c: Of<"card"> }) => (
  <section
    aria-label={c.title}
    className={cn(
      "flex min-w-0 flex-col gap-3 rounded-xl border p-4",
      CARD_VARIANTS[c.variant ?? "plain"]
    )}
  >
    {c.title || c.description ? (
      <header className="flex items-start gap-2.5">
        {c.icon ? (
          <span className="bg-brand-soft text-brand grid size-7 shrink-0 place-items-center rounded-md [&_svg]:size-3.5">
            <Icon icon={glyphOf(c.icon)} />
          </span>
        ) : null}
        <div className="flex min-w-0 flex-col gap-0.5">
          {c.title ? (
            <h3 className="text-base font-semibold">{c.title}</h3>
          ) : null}
          {c.description ? (
            <p className="text-fg-2 text-sm">{c.description}</p>
          ) : null}
        </div>
      </header>
    ) : null}
    <Children ids={c.children} />
  </section>
);

export const TabsBlock = ({ c }: { c: Of<"tabs"> }) => (
  <Tabs className="min-w-0" defaultValue="0">
    <TabsList>
      {c.tabs.map((tab, index) => (
        <TabsTrigger key={tab.label} value={String(index)}>
          {tab.label}
        </TabsTrigger>
      ))}
    </TabsList>
    {c.tabs.map((tab, index) => (
      <TabsContent
        className="flex flex-col gap-3.5 pt-1"
        key={tab.label}
        value={String(index)}
      >
        <Children ids={tab.children} />
      </TabsContent>
    ))}
  </Tabs>
);

// ---- Text -------------------------------------------------------------------------------------

const HEADING_SIZES = {
  1: "text-2xl font-semibold tracking-tight",
  2: "text-lg font-semibold",
  3: "text-base font-semibold",
} as const;

export const HeadingBlock = ({ c }: { c: Of<"heading"> }) => {
  const text = useValue(c.text);
  const subtitle = useValue(c.subtitle);
  const level = c.level ?? 2;
  const Tag = `h${level + 1}` as "h2" | "h3" | "h4";
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <Tag className={HEADING_SIZES[level]}>{String(text ?? "")}</Tag>
      {subtitle === null ? null : (
        <p className="text-fg-2 text-sm">{String(subtitle)}</p>
      )}
    </div>
  );
};

export const TextBlock = ({ c }: { c: Of<"text"> }) => {
  const text = useValue(c.text);
  return (
    <p
      className={cn(
        "text-sm leading-relaxed",
        c.tone === "muted" ? "text-fg-2" : null
      )}
    >
      {String(text ?? "")}
    </p>
  );
};

export const MarkdownBlock = ({ c }: { c: Of<"markdown"> }) => (
  <Markdown className="text-sm leading-relaxed" text={c.text} />
);

const toneStyle = (tone: Tone | undefined): CSSProperties =>
  ({ "--c": toneVar(tone) ?? "var(--fg-2)" }) as CSSProperties;

export const StatBlock = ({ c }: { c: Of<"stat"> }) => {
  const runtime = useRuntime();
  const raw = useValue(c.value);
  const hint = useValue(c.hint);
  // Reading a source that isn't connected: say so, never a made-up 0.
  const blocked = blockedSourceOf(runtime, c.value);
  const shape = valueFormat(runtime.app, c.value, {
    ...(c.format ? { format: c.format } : {}),
    ...(c.currency ? { currency: c.currency } : {}),
  });
  const shown = showValue(runtime, raw, {
    format: shape.format ?? "number",
    ...(shape.currency ? { currency: shape.currency } : {}),
    ...(c.unit ? { unit: c.unit } : {}),
  });
  return (
    <div
      className="bg-card flex min-w-0 flex-col gap-2 rounded-xl border p-4"
      data-integration-gate={blocked ? blocked.status : undefined}
      data-stat={c.label}
      style={toneStyle(c.tone ?? "accent")}
    >
      <div className="flex items-center gap-2">
        {c.icon ? (
          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-[color-mix(in_oklch,var(--c)_14%,transparent)] text-[color-mix(in_oklch,var(--c)_85%,var(--foreground))] [&_svg]:size-3.5">
            <Icon icon={glyphOf(c.icon)} />
          </span>
        ) : null}
        <span className="text-fg-2 truncate text-sm">{c.label}</span>
      </div>
      {blocked ? (
        <span className="text-fg-3 flex items-center gap-1.5 text-sm">
          {blocked.integration ? (
            <IntegrationIcon name={blocked.integration} size={14} />
          ) : null}
          {titleOf(blocked)}
        </span>
      ) : (
        <span className="text-2xl font-semibold tracking-tight tabular-nums">
          {shown}
        </span>
      )}
      {hint === null || blocked ? null : (
        <span className="text-fg-3 text-xs">{String(hint)}</span>
      )}
    </div>
  );
};

export const ProgressBlock = ({ c }: { c: Of<"progress"> }) => {
  const runtime = useRuntime();
  const raw = useValue(c.value);
  const maxRaw = useValue(c.max);
  const value = typeof raw === "number" ? raw : 0;
  const max = typeof maxRaw === "number" && maxRaw > 0 ? maxRaw : 100;
  const percent = Math.max(0, Math.min(100, (value / max) * 100));
  // A money value reads its field's currency, as a stat does.
  const shape = valueFormat(
    runtime.app,
    c.value,
    c.format ? { format: c.format } : {}
  );
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-fg-2">{c.label}</span>
        <span className="font-medium tabular-nums">
          {showValue(runtime, raw, {
            format: shape.format ?? "number",
            ...(shape.currency ? { currency: shape.currency } : {}),
          })}
        </span>
      </div>
      <Progress aria-label={c.label} className="h-1.5" value={percent} />
    </div>
  );
};

/** A badge in any tone, the DESIGN.md tinted recipe. */
export const ToneBadge = ({
  children,
  tone,
}: {
  children: ReactNode;
  tone: Tone | undefined;
}) => {
  const hue = toneVar(tone);
  return (
    <span
      className={cn(
        "rounded-pill inline-flex h-5 w-fit shrink-0 items-center gap-1 px-[7px] text-xs font-medium whitespace-nowrap",
        hue
          ? "bg-[color-mix(in_oklch,var(--c)_12%,transparent)] text-[color-mix(in_oklch,var(--c)_85%,var(--foreground))]"
          : "bg-surface-2 text-fg-2 border"
      )}
      style={hue ? ({ "--c": hue } as CSSProperties) : undefined}
    >
      {children}
    </span>
  );
};

export const BadgeBlock = ({ c }: { c: Of<"badge"> }) => {
  const text = useValue(c.text);
  return <ToneBadge tone={c.tone}>{String(text ?? "")}</ToneBadge>;
};

const ALERT_VARIANTS = {
  info: "info",
  success: "ok",
  warning: "warn",
  danger: "danger",
} as const;

/** An app's warning reads amber, not beige, on the warm page. */
const WARNING_TONE =
  "border-[color-mix(in_srgb,var(--amber)_40%,transparent)] bg-[color-mix(in_srgb,var(--amber)_16%,transparent)]";

export const AlertBlock = ({ c }: { c: Of<"alert"> }) => {
  const text = useValue(c.text);
  return (
    <Alert
      className={cn(
        "flex-col items-start gap-0.5",
        c.tone === "warning" && WARNING_TONE
      )}
      variant={ALERT_VARIANTS[c.tone ?? "info"]}
    >
      <AlertTitle className="font-medium">{c.title}</AlertTitle>
      {text === null ? null : (
        <AlertDescription className="text-fg-2">
          {String(text)}
        </AlertDescription>
      )}
    </Alert>
  );
};

const KeyValueItem = ({ item }: { item: Of<"key_value">["items"][number] }) => {
  const runtime = useRuntime();
  const raw = useValue(item.value);
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <dt className="text-fg-2">{item.label}</dt>
      <dd className="font-medium tabular-nums">
        {showValue(runtime, raw, item.format ? { format: item.format } : {})}
      </dd>
    </div>
  );
};

export const KeyValueBlock = ({ c }: { c: Of<"key_value"> }) => (
  <dl className="flex min-w-0 flex-col divide-y">
    {c.items.map((item) => (
      <KeyValueItem item={item} key={item.label} />
    ))}
  </dl>
);

export const ImageBlock = ({ c }: { c: Of<"image"> }) => (
  <img
    alt={c.alt}
    className="max-h-80 w-full rounded-xl border object-cover"
    height={320}
    src={c.url}
    width={640}
  />
);

export const DividerBlock = () => <Separator />;

// ---- Inputs and buttons ------------------------------------------------------------------------

export const InputBlock = ({ c }: { c: Of<"input"> }) => {
  const { setState, state } = useRuntime();
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const raw = event.target.value;
      const number = Number(raw);
      setState(
        c.state,
        c.input === "number" && raw !== "" && Number.isFinite(number)
          ? number
          : raw
      );
    },
    [c.input, c.state, setState]
  );
  return (
    <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-sm">
      <span className="font-medium">{c.label}</span>
      <Input
        className="h-9"
        onChange={onChange}
        placeholder={c.placeholder}
        type={c.input === "search" ? "search" : (c.input ?? "text")}
        value={String(state[c.state] ?? "")}
      />
    </label>
  );
};

const ALL = "__all__";

export const SelectBlock = ({ c }: { c: Of<"select"> }) => {
  const { setState, state } = useRuntime();
  const onValue = useCallback(
    (next: string) => setState(c.state, next === ALL ? "" : next),
    [c.state, setState]
  );
  const current = String(state[c.state] ?? "");
  return (
    <div className="flex min-w-40 flex-col gap-1.5 text-sm">
      <span className="font-medium">{c.label}</span>
      <Select onValueChange={onValue} value={current === "" ? ALL : current}>
        <SelectTrigger aria-label={c.label} className="h-9 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {c.options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value === "" ? ALL : option.value}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

export const SegmentedBlock = ({ c }: { c: Of<"segmented"> }) => {
  const { setState, state } = useRuntime();
  const onValue = useCallback(
    (next: string) => {
      if (next !== "" || c.options.some((option) => option.value === "")) {
        setState(c.state, next);
      }
    },
    [c.options, c.state, setState]
  );
  return (
    <ToggleGroup
      className="bg-surface-3 w-fit rounded-md p-0.5"
      onValueChange={onValue}
      type="single"
      value={String(state[c.state] ?? "")}
    >
      {c.options.map((option) => (
        <ToggleGroupItem
          className="data-[state=on]:bg-card h-7 px-3 text-sm data-[state=on]:shadow-sm"
          key={option.value}
          value={option.value}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
};

const BUTTON_VARIANTS = {
  primary: "default",
  secondary: "secondary",
  ghost: "ghost",
  destructive: "destructive",
} as const;

export const ButtonBlock = ({ c }: { c: Of<"button"> }) => {
  const { run } = useRuntime();
  const [busy, setBusy] = useState(false);
  const onClick = useCallback(async () => {
    setBusy(true);
    try {
      await run(c.action);
    } finally {
      setBusy(false);
    }
  }, [c.action, run]);
  return (
    <Button
      className="w-fit"
      disabled={busy}
      onClick={onClick}
      variant={BUTTON_VARIANTS[c.variant ?? "primary"]}
    >
      {c.icon ? <Icon icon={glyphOf(c.icon)} /> : null}
      {c.label}
    </Button>
  );
};

export const ChatInputBlock = ({ c }: { c: Of<"chat_input"> }) => {
  const { run } = useRuntime();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setText(event.target.value),
    []
  );
  const onSubmit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      const typed = text.trim();
      if (!typed) {
        return;
      }
      setBusy(true);
      try {
        await run(c.action, { text: typed });
        setText("");
      } finally {
        setBusy(false);
      }
    },
    [c.action, run, text]
  );
  const placeholder = c.placeholder ?? "Ask the agent…";
  return (
    <form
      className="bg-card focus-within:border-ring flex items-center gap-2 rounded-xl border p-1.5 pl-3"
      onSubmit={onSubmit}
    >
      <input
        aria-label={placeholder}
        className="placeholder:text-fg-3 min-w-0 flex-1 bg-transparent text-sm outline-none"
        onChange={onChange}
        placeholder={placeholder}
        value={text}
      />
      <Button
        aria-label="Send"
        disabled={busy || !text.trim()}
        size="icon-sm"
        type="submit"
      >
        <Icon icon={SentIcon} />
      </Button>
    </form>
  );
};
