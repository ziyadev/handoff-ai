import type { Row } from "@handoff/backend/convex/appData";
import {
  bucketLabel,
  bucketOf,
  formatValue,
} from "@handoff/backend/convex/appData";
import type {
  GroupBucket,
  ValueFormat,
} from "@handoff/backend/convex/appModel";
import { textDirection } from "@handoff/backend/convex/appModel";
import { cn } from "cn";
import type { PointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// Charts for apps (appModel `chart`): plain SVG on the theme's chart tokens
// (--chart-1..4 in that order, never cycled: a 5th series isn't allowed by
// the schema), 2px lines, bars with 4px rounded tops and a 2px gap, a
// donut with surface gaps. One y-axis; a legend for 2+ series; a hover
// crosshair or per-bar tooltip; the numbers again as a hidden table.

export type ChartKind = "line" | "area" | "bar" | "donut";

const SERIES = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
];
const HEIGHTS = { sm: 160, md: 220, lg: 300 } as const;
const PAD = { top: 12, right: 16, bottom: 26, left: 56 };
const DEFAULT_WIDTH = 640;
const TICKS = 4;
const BAR_GAP = 2;
const BAR_RADIUS = 4;
const X_LABELS_MAX = 6;

export interface ChartProps {
  /** The x field's date bucket, when the source groups by it. */
  bucket?: GroupBucket;
  chart: ChartKind;
  /** For money: the ISO currency code. */
  currency?: string;
  format?: ValueFormat;
  height?: keyof typeof HEIGHTS;
  /** How each y field is named in the legend and tooltip. */
  labels?: Readonly<Record<string, string>>;
  /** The reader's language: dates on the axis, and right to left for Arabic. */
  locale?: string;
  rows: readonly Row[];
  title?: string;
  today: string;
  unit?: string;
  x: string;
  y: readonly string[];
  yMax?: number;
}

/** Keys for labels that may repeat ("Mon", "Mon 2"). */
export const uniqueKeys = (labels: readonly string[]): string[] => {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return count === 1 ? label : `${label} ${count}`;
  });
};

const numberOf = (raw: Row[string] | undefined): number =>
  typeof raw === "number" && Number.isFinite(raw) ? raw : 0;

/** A round top for the axis: 1, 2, 2.5 or 5 times a power of ten. */
export const niceMax = (max: number): number => {
  if (max <= 0) {
    return 1;
  }
  const power = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 4, 5, 8, 10].find((each) => each * power >= max) ?? 10;
  return step * power;
};

const useWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry?.contentRect.width ?? DEFAULT_WIDTH);
      setWidth(next > 0 ? next : DEFAULT_WIDTH);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
};

const Legend = ({ names }: { names: readonly string[] }) =>
  names.length < 2 ? null : (
    <div className="text-fg-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {names.map((name, index) => (
        <span className="inline-flex items-center gap-1.5" key={name}>
          <span
            className="size-2 rounded-full"
            style={{ background: SERIES[index] }}
          />
          {name}
        </span>
      ))}
    </div>
  );

const DataTable = ({
  labels,
  props,
  show,
}: {
  labels: readonly string[];
  props: ChartProps;
  show: (raw: Row[string]) => string;
}) => {
  const rowKeys = uniqueKeys(
    props.rows.map((row) => String(row[props.x] ?? ""))
  );
  return (
    <table className="sr-only">
      {props.title ? <caption>{props.title}</caption> : null}
      <thead>
        <tr>
          <th>{props.x}</th>
          {props.y.map((name) => (
            <th key={name}>{name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {props.rows.map((row, index) => (
          <tr key={rowKeys[index]}>
            <td>{labels[index]}</td>
            {props.y.map((name) => (
              <td key={name}>{show(row[name] ?? null)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

const Tooltip = ({
  left,
  lines,
  title,
}: {
  left: number;
  lines: { color: string; name: string; value: string }[];
  title: string;
}) => (
  <div
    className="bg-popover pointer-events-none absolute top-1 z-10 min-w-28 -translate-x-1/2 rounded-md border px-2.5 py-1.5 text-xs shadow-sm"
    style={{ left }}
  >
    <div className="mb-0.5 font-medium">{title}</div>
    {lines.map((line) => (
      <div className="text-fg-2 flex items-center gap-1.5" key={line.name}>
        <span
          className="size-2 rounded-full"
          style={{ background: line.color }}
        />
        <span className="flex-1">{line.name}</span>
        <span className="text-foreground font-medium tabular-nums">
          {line.value}
        </span>
      </div>
    ))}
  </div>
);

const xText = (
  raw: Row[string] | undefined,
  today: string,
  locale: string
): string => {
  if (typeof raw === "number" && raw > 1e11) {
    return new Date(raw).toLocaleTimeString(locale, {
      hour: "numeric",
      minute: "2-digit",
    });
  }
  return formatValue(raw ?? null, "text", { today });
};

const yearOf = (key: Row[string] | undefined): string =>
  typeof key === "string" ? key.slice(0, 4) : "";

/**
 * The x labels as people read them in `locale`: date buckets ("Dec 2026",
 * "Q4 2026", "7 Dec") short on the axis and long in the tooltip, with the
 * year on days when the chart spans more than one.
 */
export const chartLabels = (
  rows: readonly Row[],
  x: string,
  options: { bucket?: GroupBucket; locale: string; today: string }
): { long: string[]; short: string[] } => {
  const bucket = bucketOf(rows[0]?.[x], options.bucket);
  if (!bucket) {
    const plain = rows.map((row) =>
      xText(row[x], options.today, options.locale)
    );
    return { long: plain, short: plain };
  }
  const withYear = new Set(rows.map((row) => yearOf(row[x]))).size > 1;
  return {
    short: rows.map((row) =>
      bucketLabel(row[x], bucket, options.locale, { withYear })
    ),
    long: rows.map((row) =>
      bucketLabel(row[x], bucket, options.locale, { long: true })
    ),
  };
};

/** The page's language, when the app has none of its own. */
const readerLocale = (): string =>
  typeof navigator === "undefined" ? "en" : navigator.language || "en";

const Axes = ({
  height,
  max,
  rtl,
  show,
  width,
}: {
  height: number;
  max: number;
  rtl: boolean;
  show: (raw: number) => string;
  width: number;
}) => (
  <g className="text-fg-3" fontSize={11}>
    {Array.from({ length: TICKS + 1 }, (_, index) => {
      const value = (max / TICKS) * index;
      const y = PAD.top + (height - PAD.top - PAD.bottom) * (1 - index / TICKS);
      return (
        <g key={value}>
          <line
            stroke="var(--border)"
            strokeDasharray={index === 0 ? undefined : "2 3"}
            x1={rtl ? PAD.right : PAD.left}
            x2={rtl ? width - PAD.left : width - PAD.right}
            y1={y}
            y2={y}
          />
          <text
            dominantBaseline="middle"
            fill="currentColor"
            textAnchor={rtl ? "start" : "end"}
            x={rtl ? width - PAD.left + 6 : PAD.left - 6}
            y={y}
          >
            {show(value)}
          </text>
        </g>
      );
    })}
  </g>
);

/**
 * The first and last labels sit inside the plot, not cut at its edges
 * (right to left, the first is at the right edge).
 */
const anchorAt = (
  index: number,
  count: number,
  rtl: boolean
): "start" | "middle" | "end" => {
  const [first, last] = rtl
    ? (["end", "start"] as const)
    : (["start", "end"] as const);
  if (count > 1 && index === count - 1) {
    return last;
  }
  return index === 0 && count > 1 ? first : "middle";
};

/** About how wide a character of an 11px axis label is. */
const LABEL_CHAR_PX = 6.5;
const LABEL_GAP_PX = 12;

/**
 * Every how many x labels one is shown: at most X_LABELS_MAX, and never
 * so close that they run into each other ("Q4 2026", "الربع ٤ ٢٠٢٦").
 */
export const labelStep = (
  labels: readonly string[],
  centers: readonly number[]
): number => {
  const longest = Math.max(0, ...labels.map((label) => label.length));
  const spacing =
    centers.length > 1
      ? Math.abs((centers[1] ?? 0) - (centers[0] ?? 0))
      : Number.POSITIVE_INFINITY;
  const needed = longest * LABEL_CHAR_PX + LABEL_GAP_PX;
  return Math.max(
    1,
    Math.ceil(labels.length / X_LABELS_MAX),
    Math.ceil(needed / spacing)
  );
};

const XLabels = ({
  centers,
  height,
  labels,
  rtl,
}: {
  centers: readonly number[];
  height: number;
  labels: readonly string[];
  rtl: boolean;
}) => {
  const every = labelStep(labels, centers);
  return (
    <g className="text-fg-3" fontSize={11}>
      {labels.map((label, index) =>
        index % every === 0 ? (
          <text
            fill="currentColor"
            key={`${label}-${centers[index]}`}
            textAnchor={anchorAt(index, labels.length, rtl)}
            x={centers[index]}
            y={height - 8}
          >
            {label}
          </text>
        ) : null
      )}
    </g>
  );
};

const barPath = (x: number, y: number, w: number, h: number): string => {
  const r = Math.min(BAR_RADIUS, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

interface XAxis {
  labels: { long: string[]; short: string[] };
  rtl: boolean;
}

const Cartesian = ({
  axis,
  props,
  width,
}: {
  axis: XAxis;
  props: ChartProps;
  width: number;
}) => {
  const { rtl } = axis;
  const height = HEIGHTS[props.height ?? "md"];
  const [hover, setHover] = useState<number | null>(null);
  const show = useCallback(
    (raw: number) =>
      formatValue(raw, props.format ?? "number", {
        today: props.today,
        unit: props.unit,
        currency: props.currency,
      }),
    [props.currency, props.format, props.today, props.unit]
  );
  // Axis labels short (8M, $1.2K) so they fit the margin; values in full.
  const tick = useCallback(
    (raw: number) =>
      formatValue(raw, props.format ?? "number", {
        today: props.today,
        currency: props.currency,
        compact: true,
      }),
    [props.currency, props.format, props.today]
  );
  const { rows, y } = props;
  const peak = Math.max(
    0,
    ...rows.flatMap((row) => y.map((name) => numberOf(row[name])))
  );
  const max = props.yMax ?? niceMax(peak);
  const plotW = Math.max(10, width - PAD.left - PAD.right);
  const plotH = height - PAD.top - PAD.bottom;
  const band = plotW / Math.max(1, rows.length);
  const isBar = props.chart === "bar";
  // Laid out left to right, then mirrored for a right-to-left reader: the
  // first bucket at the right edge, the axis on the right.
  const flip = (at: number) => (rtl ? width - at : at);
  const centers = rows.map((_, index) =>
    flip(
      isBar || rows.length === 1
        ? PAD.left + band * (index + 0.5)
        : PAD.left + (plotW / (rows.length - 1)) * index
    )
  );
  const plotLeft = rtl ? PAD.right : PAD.left;
  const yAt = (value: number) =>
    PAD.top + plotH * (1 - Math.min(value, max) / max);
  const onLeave = useCallback(() => setHover(null), []);
  const onMove = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * plotW + plotLeft;
    let best = 0;
    for (const [index, center] of centers.entries()) {
      if (Math.abs(center - at) < Math.abs((centers[best] ?? 0) - at)) {
        best = index;
      }
    }
    setHover(best);
  };
  const labels = axis.labels.short;
  const barKeys = uniqueKeys(labels);
  const hovered = hover === null ? null : rows[hover];
  const barW = Math.max(2, (band * 0.7 - BAR_GAP * (y.length - 1)) / y.length);
  return (
    <div className="relative">
      <svg
        aria-hidden="true"
        className="block"
        direction="ltr"
        height={height}
        width={width}
      >
        <Axes height={height} max={max} rtl={rtl} show={tick} width={width} />
        {isBar
          ? rows.map((row, index) =>
              y.map((name, series) => {
                const value = numberOf(row[name]);
                const top = yAt(value);
                const offset = -(band * 0.7) / 2 + series * (barW + BAR_GAP);
                const left = rtl
                  ? (centers[index] ?? 0) - offset - barW
                  : (centers[index] ?? 0) + offset;
                return value > 0 ? (
                  <path
                    d={barPath(left, top, barW, PAD.top + plotH - top)}
                    fill={SERIES[series]}
                    key={`${name}-${barKeys[index]}`}
                    opacity={hover === null || hover === index ? 1 : 0.55}
                  />
                ) : null;
              })
            )
          : y.map((name, series) => {
              const points = rows.map(
                (row, index) => `${centers[index]},${yAt(numberOf(row[name]))}`
              );
              const line = `M${points.join("L")}`;
              return (
                <g key={name}>
                  {props.chart === "area" ? (
                    <path
                      d={`${line}L${centers.at(-1)},${PAD.top + plotH}L${centers[0]},${PAD.top + plotH}Z`}
                      fill={SERIES[series]}
                      opacity={0.14}
                    />
                  ) : null}
                  <path
                    d={line}
                    fill="none"
                    stroke={SERIES[series]}
                    strokeLinejoin="round"
                    strokeWidth={2}
                  />
                </g>
              );
            })}
        {hover !== null && !isBar ? (
          <g>
            <line
              stroke="var(--border-strong)"
              x1={centers[hover]}
              x2={centers[hover]}
              y1={PAD.top}
              y2={PAD.top + plotH}
            />
            {y.map((name, series) => (
              <circle
                cx={centers[hover]}
                cy={yAt(numberOf(rows[hover]?.[name]))}
                fill={SERIES[series]}
                key={name}
                r={4}
                stroke="var(--card)"
                strokeWidth={2}
              />
            ))}
          </g>
        ) : null}
        <XLabels centers={centers} height={height} labels={labels} rtl={rtl} />
        <rect
          fill="transparent"
          height={plotH}
          onPointerLeave={onLeave}
          onPointerMove={onMove}
          width={plotW}
          x={plotLeft}
          y={PAD.top}
        />
      </svg>
      {hovered && hover !== null ? (
        <Tooltip
          left={Math.min(Math.max(centers[hover] ?? 0, 70), width - 70)}
          lines={y.map((name, series) => ({
            color: SERIES[series] ?? "",
            name: props.labels?.[name] ?? name,
            value: show(numberOf(hovered[name])),
          }))}
          title={axis.labels.long[hover] ?? ""}
        />
      ) : null}
    </div>
  );
};

const DONUT_SIZE = 180;
const OTHER_COLOR = "var(--fg-3)";

interface Slice {
  color: string;
  name: string;
  value: number;
}

/**
 * The donut's slices, biggest first: past the series colours, the smallest
 * are added up as one "Other" slice instead of being left out.
 */
export const donutSlices = (
  named: readonly { name: string; value: number }[]
): Slice[] => {
  const positive = named
    .filter((slice) => slice.value > 0)
    .sort((a, b) => b.value - a.value);
  const fits = positive.length <= SERIES.length;
  const kept = fits ? positive : positive.slice(0, SERIES.length - 1);
  const slices = kept.map((slice, index) => ({
    ...slice,
    color: SERIES[index] ?? OTHER_COLOR,
  }));
  if (fits) {
    return slices;
  }
  const rest = positive
    .slice(SERIES.length - 1)
    .reduce((sum, slice) => sum + slice.value, 0);
  return [...slices, { name: "Other", value: rest, color: OTHER_COLOR }];
};
const DONUT_STROKE = 26;

const Donut = ({ axis, props }: { axis: XAxis; props: ChartProps }) => {
  const field = props.y[0] ?? "";
  const slices = donutSlices(
    props.rows.map((row, index) => ({
      name: axis.labels.long[index] ?? "",
      value: numberOf(row[field]),
    }))
  );
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const radius = (DONUT_SIZE - DONUT_STROKE) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const show = (raw: number) =>
    formatValue(raw, props.format ?? "number", {
      today: props.today,
      unit: props.unit,
      currency: props.currency,
    });
  return (
    <div className="flex flex-wrap items-center gap-5">
      <svg
        aria-hidden="true"
        height={DONUT_SIZE}
        viewBox={`0 0 ${DONUT_SIZE} ${DONUT_SIZE}`}
        width={DONUT_SIZE}
      >
        <circle
          cx={DONUT_SIZE / 2}
          cy={DONUT_SIZE / 2}
          fill="none"
          r={radius}
          stroke="var(--surface-3)"
          strokeWidth={DONUT_STROKE}
        />
        {slices.map((slice) => {
          const length = total > 0 ? (slice.value / total) * circumference : 0;
          const gap = slices.length > 1 ? 2 : 0;
          const dash = `${Math.max(0, length - gap)} ${circumference}`;
          const start = offset;
          offset += length;
          return (
            <circle
              cx={DONUT_SIZE / 2}
              cy={DONUT_SIZE / 2}
              fill="none"
              key={slice.name}
              r={radius}
              stroke={slice.color}
              strokeDasharray={dash}
              strokeDashoffset={-start}
              strokeWidth={DONUT_STROKE}
              transform={`rotate(-90 ${DONUT_SIZE / 2} ${DONUT_SIZE / 2})`}
            >
              <title>{`${slice.name}: ${show(slice.value)}`}</title>
            </circle>
          );
        })}
      </svg>
      <ul className="flex min-w-36 flex-col gap-1.5 text-sm">
        {slices.map((slice) => (
          <li className="flex items-center gap-2" key={slice.name}>
            <span
              className="size-2.5 rounded-full"
              style={{ background: slice.color }}
            />
            <span className="text-fg-2 flex-1">{slice.name}</span>
            <span className="font-medium tabular-nums">
              {show(slice.value)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** One chart of an app. */
export const AppChart = (props: ChartProps) => {
  const { ref, width } = useWidth();
  const show = useMemo(
    () => (raw: Row[string]) =>
      formatValue(raw, props.format ?? "number", {
        today: props.today,
        unit: props.unit,
        currency: props.currency,
      }),
    [props.currency, props.format, props.today, props.unit]
  );
  const locale = props.locale ?? readerLocale();
  const labels = useMemo(
    () =>
      chartLabels(props.rows, props.x, {
        locale,
        today: props.today,
        ...(props.bucket ? { bucket: props.bucket } : {}),
      }),
    [locale, props.bucket, props.rows, props.today, props.x]
  );
  const axis = useMemo(
    () => ({ labels, rtl: textDirection(locale) === "rtl" }),
    [labels, locale]
  );
  const empty = props.rows.length === 0;
  let body = <Cartesian axis={axis} props={props} width={width} />;
  if (empty) {
    body = (
      <div
        className="bg-surface-2 text-fg-3 grid place-items-center rounded-lg text-sm"
        style={{ height: HEIGHTS[props.height ?? "md"] }}
      >
        No data yet
      </div>
    );
  } else if (props.chart === "donut") {
    body = <Donut axis={axis} props={props} />;
  }
  return (
    <div
      className={cn("flex min-w-0 flex-col gap-2")}
      data-chart={props.chart}
      ref={ref}
    >
      {props.chart === "donut" ? null : (
        <Legend names={props.y.map((name) => props.labels?.[name] ?? name)} />
      )}
      {body}
      <DataTable labels={labels.long} props={props} show={show} />
    </div>
  );
};
