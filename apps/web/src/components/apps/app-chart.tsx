import type { Row } from "@handoff/backend/convex/appData";
import { formatValue } from "@handoff/backend/convex/appData";
import type { ValueFormat } from "@handoff/backend/convex/appModel";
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
  chart: ChartKind;
  /** For money: the ISO currency code. */
  currency?: string;
  format?: ValueFormat;
  height?: keyof typeof HEIGHTS;
  /** How each y field is named in the legend and tooltip. */
  labels?: Readonly<Record<string, string>>;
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
  props,
  show,
}: {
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
            <td>{String(row[props.x] ?? "")}</td>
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

const xText = (raw: Row[string] | undefined, today: string): string => {
  if (typeof raw === "number" && raw > 1e11) {
    return new Date(raw).toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
  }
  return formatValue(raw ?? null, "text", { today });
};

const Axes = ({
  height,
  max,
  show,
  width,
}: {
  height: number;
  max: number;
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
            x1={PAD.left}
            x2={width - PAD.right}
            y1={y}
            y2={y}
          />
          <text
            dominantBaseline="middle"
            fill="currentColor"
            textAnchor="end"
            x={PAD.left - 6}
            y={y}
          >
            {show(value)}
          </text>
        </g>
      );
    })}
  </g>
);

/** The first and last labels sit inside the plot, not cut at its edges. */
const anchorAt = (index: number, count: number): "start" | "middle" | "end" => {
  if (count > 1 && index === count - 1) {
    return "end";
  }
  return index === 0 && count > 1 ? "start" : "middle";
};

const XLabels = ({
  centers,
  height,
  labels,
}: {
  centers: readonly number[];
  height: number;
  labels: readonly string[];
}) => {
  const every = Math.max(1, Math.ceil(labels.length / X_LABELS_MAX));
  return (
    <g className="text-fg-3" fontSize={11}>
      {labels.map((label, index) =>
        index % every === 0 ? (
          <text
            fill="currentColor"
            key={`${label}-${centers[index]}`}
            textAnchor={anchorAt(index, labels.length)}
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

const Cartesian = ({ props, width }: { props: ChartProps; width: number }) => {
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
  const centers = rows.map((_, index) =>
    isBar || rows.length === 1
      ? PAD.left + band * (index + 0.5)
      : PAD.left + (plotW / (rows.length - 1)) * index
  );
  const yAt = (value: number) =>
    PAD.top + plotH * (1 - Math.min(value, max) / max);
  const onLeave = useCallback(() => setHover(null), []);
  const onMove = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * plotW + PAD.left;
    let best = 0;
    for (const [index, center] of centers.entries()) {
      if (Math.abs(center - at) < Math.abs((centers[best] ?? 0) - at)) {
        best = index;
      }
    }
    setHover(best);
  };
  const labels = rows.map((row) => xText(row[props.x], props.today));
  const barKeys = uniqueKeys(labels);
  const hovered = hover === null ? null : rows[hover];
  const barW = Math.max(2, (band * 0.7 - BAR_GAP * (y.length - 1)) / y.length);
  return (
    <div className="relative">
      <svg aria-hidden="true" className="block" height={height} width={width}>
        <Axes height={height} max={max} show={tick} width={width} />
        {isBar
          ? rows.map((row, index) =>
              y.map((name, series) => {
                const value = numberOf(row[name]);
                const top = yAt(value);
                const left =
                  (centers[index] ?? 0) -
                  (band * 0.7) / 2 +
                  series * (barW + BAR_GAP);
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
        <XLabels centers={centers} height={height} labels={labels} />
        <rect
          fill="transparent"
          height={plotH}
          onPointerLeave={onLeave}
          onPointerMove={onMove}
          width={plotW}
          x={PAD.left}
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
          title={labels[hover] ?? ""}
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

const Donut = ({ props }: { props: ChartProps }) => {
  const field = props.y[0] ?? "";
  const slices = donutSlices(
    props.rows.map((row) => ({
      name: xText(row[props.x], props.today),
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
  const empty = props.rows.length === 0;
  let body = <Cartesian props={props} width={width} />;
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
    body = <Donut props={props} />;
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
      <DataTable props={props} show={show} />
    </div>
  );
};
