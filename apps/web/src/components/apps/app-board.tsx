import type { Row } from "@handoff/backend/convex/appData";
import type { AppActionRef, Tone } from "@handoff/backend/convex/appModel";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { DragEvent, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { toneVar } from "#/lib/apps.ts";
import type { Of } from "./app-blocks.tsx";
import { ToneBadge } from "./app-blocks.tsx";
import type { AppRuntime } from "./app-runtime.tsx";
import { fieldFormat, fieldOf, showValue, useRuntime } from "./app-runtime.tsx";
import { RowMenu } from "./app-table.tsx";

// Boards, calendars and side sheets: a spec app's records as cards in
// columns (a pipeline, a deploy board), as items on days (a content
// calendar, a weekly timetable), and a panel for a quick look or edit.
// The definition says what each shows (appModel "board", "calendar",
// "sheet"); the agent never draws any of it.

const rowId = (row: Row): string => String(row._id ?? "");

const textOf = (runtime: AppRuntime, raw: unknown): string => {
  if (raw === null || raw === undefined || raw === "") {
    return "";
  }
  return typeof raw === "string" ? runtime.optionLabel(raw) : String(raw);
};

const Clickable = ({
  action,
  children,
  className,
  row,
}: {
  action: AppActionRef | undefined;
  children: ReactNode;
  className?: string;
  row: Row;
}) => {
  const { run } = useRuntime();
  const onClick = useCallback(() => {
    if (action) {
      run(action, { row }).catch(() => undefined);
    }
  }, [action, row, run]);
  if (!action) {
    return <span className={className}>{children}</span>;
  }
  return (
    <button
      className={cn("text-start underline-offset-3 hover:underline", className)}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
};

// ---- Board ----------------------------------------------------------------------------------

/** The board's columns: as written, else the choice's options, else the values found. */
export const boardColumns = (
  c: Pick<Of<"board">, "columns" | "group_by" | "source">,
  rows: readonly Row[],
  options: readonly string[] | undefined
): string[] => {
  if (c.columns?.length) {
    return [...c.columns];
  }
  if (options?.length) {
    return [...options];
  }
  const found: string[] = [];
  for (const row of rows) {
    const value = String(row[c.group_by] ?? "");
    if (value && !found.includes(value)) {
      found.push(value);
    }
  }
  return found;
};

const MoveMenu = ({
  columns,
  current,
  onMove,
}: {
  columns: readonly string[];
  current: string;
  onMove: (column: string) => void;
}) => {
  const runtime = useRuntime();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={runtime.word("moveTo")}
          className="-me-1"
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={MoreHorizontalIcon} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuLabel>{runtime.word("moveTo")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {columns
          .filter((each) => each !== current)
          .map((each) => (
            <MoveItem column={each} key={each} onMove={onMove} />
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const MoveItem = ({
  column,
  onMove,
}: {
  column: string;
  onMove: (column: string) => void;
}) => {
  const runtime = useRuntime();
  const onSelect = useCallback(() => onMove(column), [column, onMove]);
  return (
    <DropdownMenuItem onSelect={onSelect}>
      {runtime.optionLabel(column)}
    </DropdownMenuItem>
  );
};

const BoardCard = ({
  c,
  columns,
  current,
  row,
}: {
  c: Of<"board">;
  columns: readonly string[];
  current: string;
  row: Row;
}) => {
  const runtime = useRuntime();
  const id = rowId(row);
  const { handlers } = runtime;
  const onMove = useCallback(
    (column: string) => {
      handlers
        .updateRecord(id, { [c.group_by]: column })
        .catch(() => undefined);
    },
    [c.group_by, handlers, id]
  );
  const onDragStart = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.dataTransfer.setData("text/plain", id);
      event.dataTransfer.effectAllowed = "move";
    },
    [id]
  );
  const meta =
    c.meta === undefined
      ? ""
      : showValue(
          runtime,
          row[c.meta] ?? null,
          fieldFormat(runtime.app, c.source, c.meta, c.meta_format)
        );
  const badge = c.badge === undefined ? "" : textOf(runtime, row[c.badge]);
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: dragging is a pointer shortcut; the card's "Move to" menu does the same from the keyboard.
    <article
      aria-label={String(row[c.title] ?? "")}
      className={cn(
        "bg-card flex min-w-0 flex-col gap-1.5 rounded-lg border p-3 shadow-xs",
        c.movable ? "cursor-grab active:cursor-grabbing" : null
      )}
      data-slot="board-card"
      draggable={c.movable === true}
      onDragStart={c.movable ? onDragStart : undefined}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <Clickable
          action={c.on_card_click}
          className="min-w-0 text-sm font-medium break-words"
          row={row}
        >
          {String(row[c.title] ?? "")}
        </Clickable>
        {c.movable ? (
          <MoveMenu columns={columns} current={current} onMove={onMove} />
        ) : null}
      </div>
      {c.subtitle && row[c.subtitle] ? (
        <span className="text-fg-2 truncate text-xs">
          {textOf(runtime, row[c.subtitle])}
        </span>
      ) : null}
      {meta || badge ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-fg-2 text-xs tabular-nums">{meta}</span>
          {badge ? <ToneBadge tone={undefined}>{badge}</ToneBadge> : null}
        </div>
      ) : null}
      {c.card_actions?.length ? (
        <RowMenu actions={c.card_actions} row={row} />
      ) : null}
    </article>
  );
};

const BoardColumn = ({
  c,
  column,
  columns,
  rows,
}: {
  c: Of<"board">;
  column: string;
  columns: readonly string[];
  rows: readonly Row[];
}) => {
  const runtime = useRuntime();
  const [over, setOver] = useState(false);
  const { handlers } = runtime;
  const onDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setOver(true);
  }, []);
  const onDragLeave = useCallback(() => setOver(false), []);
  const onDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      setOver(false);
      const id = event.dataTransfer.getData("text/plain");
      if (id) {
        handlers
          .updateRecord(id, { [c.group_by]: column })
          .catch(() => undefined);
      }
    },
    [c.group_by, column, handlers]
  );
  const tone = c.tones?.[column] as Tone | undefined;
  const total =
    c.total === undefined
      ? null
      : showValue(
          runtime,
          rows.reduce((sum, row) => sum + (Number(row[c.total ?? ""]) || 0), 0),
          valueFormatOf(runtime, c.source, c.total)
        );
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: a drop target for the pointer shortcut; each card's "Move to" menu does the same from the keyboard.
    <section
      aria-label={runtime.optionLabel(column)}
      className={cn(
        "bg-surface-2 flex w-72 shrink-0 flex-col gap-2 rounded-xl p-2 transition-colors",
        over ? "ring-brand ring-2" : null
      )}
      data-slot="board-column"
      onDragLeave={c.movable ? onDragLeave : undefined}
      onDragOver={c.movable ? onDragOver : undefined}
      onDrop={c.movable ? onDrop : undefined}
    >
      <header className="flex items-center justify-between gap-2 px-1 pt-0.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ background: toneVar(tone) ?? "var(--fg-3)" }}
          />
          <span className="truncate">{runtime.optionLabel(column)}</span>
          <span className="text-fg-3 tabular-nums">{rows.length}</span>
        </span>
        {total === null ? null : (
          <span className="text-fg-2 text-xs tabular-nums">{total}</span>
        )}
      </header>
      <div className="flex min-h-16 flex-col gap-2">
        {rows.map((row) => (
          <BoardCard
            c={c}
            columns={columns}
            current={column}
            key={rowId(row)}
            row={row}
          />
        ))}
      </div>
    </section>
  );
};

const valueFormatOf = (runtime: AppRuntime, sourceId: string, key: string) =>
  fieldFormat(runtime.app, sourceId, key, undefined);

export const BoardView = ({ c }: { c: Of<"board"> }) => {
  const runtime = useRuntime();
  const rows = runtime.sources[c.source] ?? [];
  const options = fieldOf(runtime.app, c.source, c.group_by)?.options;
  const columns = boardColumns(c, rows, options);
  const byColumn = useMemo(() => {
    const out = new Map<string, Row[]>(columns.map((each) => [each, []]));
    for (const row of rows) {
      out.get(String(row[c.group_by] ?? ""))?.push(row);
    }
    return out;
  }, [c.group_by, columns, rows]);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div
        className="-mx-1 flex min-w-0 gap-3 overflow-x-auto px-1 pb-2"
        data-slot="board"
      >
        {columns.map((column) => (
          <BoardColumn
            c={c}
            column={column}
            columns={columns}
            key={column}
            rows={byColumn.get(column) ?? []}
          />
        ))}
      </div>
    </div>
  );
};

// ---- Calendar -------------------------------------------------------------------------------

const WEEKDAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}/u;
const DAY_MS = 86_400_000;

/** A weekday's index (Monday 0) from "Mon", "monday", "Lundi"…, or -1. */
export const weekdayIndex = (raw: unknown): number => {
  const text = String(raw ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 3);
  return WEEKDAY_KEYS.indexOf(text as (typeof WEEKDAY_KEYS)[number]);
};

const isoOf = (date: Date): string => date.toISOString().slice(0, 10);
const dateOf = (iso: string): Date => new Date(`${iso}T00:00:00Z`);
const mondayOf = (iso: string): string => {
  const date = dateOf(iso);
  return isoOf(
    new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS)
  );
};
const addDays = (iso: string, days: number): string =>
  isoOf(new Date(dateOf(iso).getTime() + days * DAY_MS));
const monthStart = (iso: string): string => `${iso.slice(0, 7)}-01`;
const addMonths = (iso: string, months: number): string => {
  const date = dateOf(monthStart(iso));
  date.setUTCMonth(date.getUTCMonth() + months);
  return isoOf(date);
};

const weekdayNames = (locale: string, style: "short" | "long"): string[] => {
  const format = new Intl.DateTimeFormat(locale, {
    weekday: style,
    timeZone: "UTC",
  });
  // 2024-01-01 was a Monday.
  return WEEKDAY_KEYS.map((_, index) =>
    format.format(dateOf(addDays("2024-01-01", index)))
  );
};

interface CalendarItem {
  day: string;
  row: Row;
  time: string;
}

const CalendarChip = ({
  c,
  item,
}: {
  c: Of<"calendar">;
  item: CalendarItem;
}) => {
  const runtime = useRuntime();
  const tone =
    c.tone_by === undefined
      ? undefined
      : (c.tones?.[String(item.row[c.tone_by] ?? "")] as Tone | undefined);
  const hue = toneVar(tone) ?? "var(--brand)";
  return (
    <Clickable
      action={c.on_item_click}
      className="flex w-full min-w-0 items-start gap-1.5 rounded-md bg-[color-mix(in_oklch,var(--c)_12%,transparent)] px-1.5 py-1 text-xs no-underline hover:no-underline"
      row={item.row}
    >
      <span
        aria-hidden="true"
        className="mt-0.5 h-3 w-0.5 shrink-0 rounded-full"
        style={{ background: hue }}
      />
      {item.time ? (
        <span className="text-fg-2 shrink-0 tabular-nums">{item.time}</span>
      ) : null}
      <span
        className="min-w-0 font-medium break-words"
        style={{ ["--c" as string]: hue }}
      >
        {textOf(runtime, item.row[c.title])}
      </span>
    </Clickable>
  );
};

const NavArrows = ({
  label,
  onNext,
  onPrevious,
}: {
  label: string;
  onNext: () => void;
  onPrevious: () => void;
}) => {
  const runtime = useRuntime();
  return (
    <div className="flex items-center gap-1">
      <Button
        aria-label={runtime.word("previous")}
        className="rtl:[&_svg]:rotate-180"
        onClick={onPrevious}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={ArrowLeft01Icon} />
      </Button>
      <span className="min-w-36 text-center text-sm font-medium">{label}</span>
      <Button
        aria-label={runtime.word("next")}
        className="rtl:[&_svg]:rotate-180"
        onClick={onNext}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={ArrowRight01Icon} />
      </Button>
    </div>
  );
};

const DayCell = ({
  c,
  dim,
  items,
  label,
  today,
}: {
  c: Of<"calendar">;
  dim?: boolean;
  items: readonly CalendarItem[];
  label: string;
  today?: boolean;
}) => (
  <div
    className={cn(
      "bg-card flex min-h-24 min-w-0 flex-col gap-1 p-1.5",
      dim ? "bg-surface-2/60" : null
    )}
    data-slot="calendar-day"
  >
    <span
      className={cn(
        "grid h-5 min-w-5 place-items-center self-start rounded-full px-1 text-xs tabular-nums",
        today ? "bg-brand text-brand-foreground font-semibold" : "text-fg-2"
      )}
    >
      {label}
    </span>
    {items.map((item) => (
      <CalendarChip c={c} item={item} key={rowId(item.row)} />
    ))}
  </div>
);

const byTime = (a: CalendarItem, b: CalendarItem) =>
  a.time.localeCompare(b.time);

const useCalendarItems = (c: Of<"calendar">) => {
  const runtime = useRuntime();
  const rows = runtime.sources[c.source] ?? [];
  return useMemo(() => {
    const items: CalendarItem[] = rows.map((row) => ({
      row,
      day: String(row[c.date] ?? ""),
      time: c.time === undefined ? "" : String(row[c.time] ?? ""),
    }));
    return items.sort(byTime);
  }, [c.date, c.time, rows]);
};

export const CalendarView = ({ c }: { c: Of<"calendar"> }) => {
  const runtime = useRuntime();
  const items = useCalendarItems(c);
  const locale = runtime.language ?? "en";
  const weekly =
    items.length > 0 && items.every((item) => weekdayIndex(item.day) >= 0);
  const view = weekly ? "week" : (c.view ?? "month");
  const [anchor, setAnchor] = useState(runtime.today);
  const step = view === "month" ? 1 : 7;
  const onPrevious = useCallback(
    () => setAnchor((at) => (step === 1 ? addMonths(at, -1) : addDays(at, -7))),
    [step]
  );
  const onNext = useCallback(
    () => setAnchor((at) => (step === 1 ? addMonths(at, 1) : addDays(at, 7))),
    [step]
  );
  const onDay = (day: string) =>
    items.filter((item) => item.day.slice(0, 10) === day);
  if (weekly) {
    const names = weekdayNames(locale, "long");
    return (
      <div
        className="grid min-w-0 grid-cols-1 gap-px overflow-hidden rounded-xl border bg-[var(--border)] @2xl:grid-cols-7"
        data-slot="calendar"
      >
        {names.map((name, index) => (
          <div className="bg-card flex min-w-0 flex-col" key={name}>
            <span className="text-fg-2 border-b px-2 py-1.5 text-xs font-medium">
              {name}
            </span>
            <DayCell
              c={c}
              items={items.filter((item) => weekdayIndex(item.day) === index)}
              label=""
            />
          </div>
        ))}
      </div>
    );
  }
  if (view === "agenda") {
    const days = [
      ...new Set(
        items
          .map((item) => item.day.slice(0, 10))
          .filter((day) => ISO_DAY.test(day) && day >= runtime.today)
      ),
    ].sort();
    const format = new Intl.DateTimeFormat(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    });
    return (
      <div className="flex min-w-0 flex-col gap-3" data-slot="calendar">
        {days.map((day) => (
          <section className="flex flex-col gap-1.5" key={day}>
            <h4 className="text-fg-2 text-xs font-medium">
              {format.format(dateOf(day))}
            </h4>
            {onDay(day).map((item) => (
              <CalendarChip c={c} item={item} key={rowId(item.row)} />
            ))}
          </section>
        ))}
      </div>
    );
  }
  const start =
    view === "week" ? mondayOf(anchor) : mondayOf(monthStart(anchor));
  const cells = view === "week" ? 7 : 42;
  const month = anchor.slice(0, 7);
  const label =
    view === "week"
      ? new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        }).formatRange(dateOf(start), dateOf(addDays(start, 6)))
      : new Intl.DateTimeFormat(locale, {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(dateOf(monthStart(anchor)));
  const names = weekdayNames(locale, "short");
  return (
    <div className="flex min-w-0 flex-col gap-2" data-slot="calendar">
      <div className="flex justify-end">
        <NavArrows label={label} onNext={onNext} onPrevious={onPrevious} />
      </div>
      <div className="grid min-w-0 grid-cols-7 gap-px overflow-hidden rounded-xl border bg-[var(--border)]">
        {names.map((name) => (
          <span
            className="bg-surface-2 text-fg-2 px-2 py-1 text-xs font-medium"
            key={name}
          >
            {name}
          </span>
        ))}
        {Array.from({ length: cells }, (_, index) => {
          const day = addDays(start, index);
          return (
            <DayCell
              c={c}
              dim={view === "month" && day.slice(0, 7) !== month}
              items={onDay(day)}
              key={day}
              label={String(Number(day.slice(8)))}
              today={day === runtime.today}
            />
          );
        })}
      </div>
    </div>
  );
};

// ---- Sheet ----------------------------------------------------------------------------------

export const SheetBlock = ({ c }: { c: Of<"sheet"> }) => {
  const runtime = useRuntime();
  const raw = runtime.state[c.state];
  const open = raw !== null && raw !== undefined && raw !== "" && raw !== false;
  const { render, setState } = runtime;
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        setState(c.state, null);
      }
    },
    [c.state, setState]
  );
  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-md"
        side={runtime.language && isRtl(runtime.language) ? "left" : "right"}
      >
        <SheetHeader>
          <SheetTitle>{c.title}</SheetTitle>
          {c.description ? (
            <SheetDescription>{c.description}</SheetDescription>
          ) : null}
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-4">
          {c.children.map((id) => render(id))}
        </div>
      </SheetContent>
    </Sheet>
  );
};

const RTL_LANGUAGES = new Set(["ar", "he", "fa", "ur"]);
const isRtl = (language: string): boolean =>
  RTL_LANGUAGES.has(language.split("-")[0] ?? "");
