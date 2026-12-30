import type {
  CollisionDetection,
  DragEndEvent,
  DragStartEvent,
  KeyboardCoordinateGetter,
  UniqueIdentifier,
} from "@dnd-kit/core";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { Row } from "@handoff/backend/convex/appData";
import type { AppActionRef, Tone } from "@handoff/backend/convex/appModel";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  DragDropVerticalIcon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode, SyntheticEvent } from "react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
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
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "#/components/ui/tabs.tsx";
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

/** Under this width a board shows one column at a time, picked from tabs. */
export const BOARD_TABS_BELOW = 520;
/** A column is never narrower than this; wider boards share the width. */
const COLUMN_MIN_REM = 15;

export type BoardLayout = "columns" | "tabs";

/** Columns side by side (wrapping as needed), or tabs on a narrow screen. */
export const boardLayout = (width: number): BoardLayout =>
  width > 0 && width < BOARD_TABS_BELOW ? "tabs" : "columns";

interface Box {
  height: number;
  left: number;
  top: number;
  width: number;
}

const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowRight: { x: 1, y: 0 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowDown: { x: 0, y: 1 },
  ArrowUp: { x: 0, y: -1 },
};

/**
 * The drop target nearest to `from` in an arrow key's direction, by where
 * targets are on screen: columns side by side, wrapped onto a second row,
 * tabs, or right to left all move the way the arrow points.
 */
export const nearestInDirection = <Id,>(
  from: Box,
  targets: readonly { box: Box; id: Id }[],
  key: string
): Id | undefined => {
  const arrow = ARROWS[key];
  if (!arrow) {
    return;
  }
  const fromX = from.left + from.width / 2;
  const fromY = from.top + Math.min(from.height / 2, 24);
  let best: Id | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const target of targets) {
    const { box } = target;
    const contains =
      fromX >= box.left &&
      fromX <= box.left + box.width &&
      fromY >= box.top &&
      fromY <= box.top + box.height;
    if (contains) {
      continue;
    }
    const dx = box.left + box.width / 2 - fromX;
    const dy = box.top + Math.min(box.height / 2, 24) - fromY;
    const along = dx * arrow.x + dy * arrow.y;
    if (along <= 1) {
      continue;
    }
    const across = Math.abs(dx * arrow.y) + Math.abs(dy * arrow.x);
    const score = along + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = target.id;
    }
  }
  return best;
};

/** Keyboard dragging: each arrow press lands on the next column (or tab). */
const jumpToColumn: KeyboardCoordinateGetter = (
  event,
  { context: { collisionRect, droppableContainers, droppableRects } }
) => {
  if (!(collisionRect && event.code in ARROWS)) {
    return;
  }
  event.preventDefault();
  const targets = droppableContainers.getEnabled().flatMap((container) => {
    const box = droppableRects.get(container.id);
    return box ? [{ box, id: container.id }] : [];
  });
  const next = nearestInDirection(collisionRect, targets, event.code);
  const box = next === undefined ? undefined : droppableRects.get(next);
  if (!box) {
    return;
  }
  return {
    x: box.left + Math.min(8, box.width / 4),
    y: box.top + Math.min(8, box.height / 4),
  };
};

/**
 * Where a card is dropped: the target under the pointer or finger, else
 * (keyboard) the one under the card's corner.
 */
const dropTarget: CollisionDetection = (args) => {
  const pointed = pointerWithin(args);
  if (pointed.length > 0) {
    return pointed;
  }
  const { collisionRect } = args;
  const x = collisionRect.left + 2;
  const y = collisionRect.top + 2;
  return args.droppableContainers.flatMap((container) => {
    const box = args.droppableRects.get(container.id);
    const inside =
      box &&
      x >= box.left &&
      x <= box.left + box.width &&
      y >= box.top &&
      y <= box.top + box.height;
    return inside
      ? [{ id: container.id, data: { droppableContainer: container } }]
      : [];
  });
};

/** A small move starts a drag, so a click on the card still opens it. */
const DRAG_DISTANCE_PX = 6;
/** Touch: press and hold, so the page still scrolls under a finger. */
const TOUCH_DELAY_MS = 200;
const TOUCH_TOLERANCE_PX = 8;

interface DropData {
  column: string;
}

const columnOfDrop = (data: unknown): string | undefined =>
  typeof data === "object" && data !== null && "column" in data
    ? String((data as DropData).column)
    : undefined;

const CardBody = ({
  c,
  columns,
  current,
  handle,
  row,
}: {
  c: Of<"board">;
  columns: readonly string[];
  current: string;
  handle?: ReactNode;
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
    <>
      <div className="flex min-w-0 items-start justify-between gap-1">
        {handle}
        <Clickable
          action={c.on_card_click}
          className="min-w-0 flex-1 text-sm font-medium break-words"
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
    </>
  );
};

/**
 * One of a draggable's listeners: the whole card starts a drag from the
 * mouse or a finger, only its handle from the keyboard.
 */
const listenerOf = (
  listeners: Record<string, unknown> | undefined,
  name: "onKeyDown" | "onMouseDown" | "onTouchStart"
): ((event: SyntheticEvent) => void) | undefined => {
  const found = listeners?.[name];
  return typeof found === "function"
    ? (event) => {
        found(event);
      }
    : undefined;
};

const CARD_CLASS =
  "bg-card flex min-w-0 flex-col gap-1.5 rounded-lg border p-3 shadow-xs";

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
  const title = String(row[c.title] ?? "");
  const movable = c.movable === true;
  const { attributes, isDragging, listeners, setActivatorNodeRef, setNodeRef } =
    useDraggable({
      id,
      data: { column: current },
      disabled: !movable,
    });
  const handle = movable ? (
    <button
      aria-label={runtime.word("dragCard", { title })}
      className="text-fg-3 hover:text-foreground focus-visible:outline-ring -ms-1 mt-0.5 grid size-5 shrink-0 cursor-grab touch-none place-items-center rounded-sm focus-visible:outline-2 active:cursor-grabbing [&_svg]:size-3.5"
      onKeyDown={listenerOf(listeners, "onKeyDown")}
      ref={setActivatorNodeRef}
      type="button"
      {...attributes}
    >
      <Icon icon={DragDropVerticalIcon} />
    </button>
  ) : undefined;
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: dragging the card is a pointer and touch shortcut; its handle drags from the keyboard and its "Move to" menu does the same.
    <article
      aria-label={title}
      className={cn(
        CARD_CLASS,
        "transition-opacity",
        isDragging ? "opacity-40" : null
      )}
      data-slot="board-card"
      onMouseDown={listenerOf(listeners, "onMouseDown")}
      onTouchStart={listenerOf(listeners, "onTouchStart")}
      ref={setNodeRef}
    >
      <CardBody
        c={c}
        columns={columns}
        current={current}
        handle={handle}
        row={row}
      />
    </article>
  );
};

const columnTotal = (
  runtime: AppRuntime,
  c: Of<"board">,
  rows: readonly Row[]
): string | null =>
  c.total === undefined
    ? null
    : showValue(
        runtime,
        rows.reduce((sum, row) => sum + (Number(row[c.total ?? ""]) || 0), 0),
        valueFormatOf(runtime, c.source, c.total)
      );

const ColumnDot = ({ c, column }: { c: Of<"board">; column: string }) => (
  <span
    aria-hidden="true"
    className="size-2 shrink-0 rounded-full"
    style={{
      background:
        toneVar(c.tones?.[column] as Tone | undefined) ?? "var(--fg-3)",
    }}
  />
);

const BoardColumn = ({
  c,
  column,
  columns,
  header = true,
  rows,
}: {
  c: Of<"board">;
  column: string;
  columns: readonly string[];
  header?: boolean;
  rows: readonly Row[];
}) => {
  const runtime = useRuntime();
  const { isOver, setNodeRef } = useDroppable({
    id: `column:${column}`,
    data: { column } satisfies DropData,
    disabled: c.movable !== true,
  });
  const total = columnTotal(runtime, c, rows);
  return (
    <section
      aria-label={runtime.optionLabel(column)}
      className={cn(
        "bg-surface-2 flex min-w-0 flex-col gap-2 rounded-xl p-2 transition-colors",
        isOver ? "ring-brand ring-2" : null
      )}
      data-slot="board-column"
      ref={setNodeRef}
    >
      {header ? (
        <header className="flex items-center justify-between gap-2 px-1 pt-0.5">
          <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <ColumnDot c={c} column={column} />
            <span className="truncate">{runtime.optionLabel(column)}</span>
            <span className="text-fg-3 tabular-nums">{rows.length}</span>
          </span>
          {total === null ? null : (
            <span className="text-fg-2 text-xs tabular-nums">{total}</span>
          )}
        </header>
      ) : null}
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

/** A column's tab on a narrow board; dropping a card on it moves the card there. */
const ColumnTab = ({
  c,
  column,
  count,
}: {
  c: Of<"board">;
  column: string;
  count: number;
}) => {
  const runtime = useRuntime();
  const { isOver, setNodeRef } = useDroppable({
    id: `tab:${column}`,
    data: { column } satisfies DropData,
    disabled: c.movable !== true,
  });
  return (
    <TabsTrigger
      className={cn(
        "h-8 flex-none px-2.5",
        isOver ? "ring-brand ring-2" : null
      )}
      ref={setNodeRef}
      value={column}
    >
      <ColumnDot c={c} column={column} />
      {runtime.optionLabel(column)}
      <span className="text-fg-3 tabular-nums">{count}</span>
    </TabsTrigger>
  );
};

const useBoardWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    setWidth(node.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry?.contentRect.width ?? 0);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
};

const TabbedBoard = ({
  byColumn,
  c,
  columns,
}: {
  byColumn: Map<string, Row[]>;
  c: Of<"board">;
  columns: readonly string[];
}) => {
  const runtime = useRuntime();
  const [picked, setPicked] = useState<string | undefined>();
  const current =
    picked && columns.includes(picked) ? picked : (columns[0] ?? "");
  const rows = byColumn.get(current) ?? [];
  const total = columnTotal(runtime, c, rows);
  return (
    <Tabs onValueChange={setPicked} value={current}>
      <TabsList
        aria-label={runtime.word("columns")}
        className="h-auto w-full flex-wrap justify-start"
      >
        {columns.map((column) => (
          <ColumnTab
            c={c}
            column={column}
            count={byColumn.get(column)?.length ?? 0}
            key={column}
          />
        ))}
      </TabsList>
      <TabsContent className="flex flex-col gap-2" value={current}>
        {total === null ? null : (
          <span className="text-fg-2 px-1 text-xs tabular-nums">{total}</span>
        )}
        <BoardColumn
          c={c}
          column={current}
          columns={columns}
          header={false}
          rows={rows}
        />
      </TabsContent>
    </Tabs>
  );
};

const useBoardDrag = (
  c: Of<"board">,
  rows: readonly Row[],
  columns: readonly string[]
) => {
  const runtime = useRuntime();
  const { handlers, optionLabel, word } = runtime;
  const [dragging, setDragging] = useState<Row | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: DRAG_DISTANCE_PX },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: TOUCH_DELAY_MS,
        tolerance: TOUCH_TOLERANCE_PX,
      },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: jumpToColumn })
  );
  const titleOf = useCallback(
    (id: UniqueIdentifier): string => {
      const row = rows.find((each) => rowId(each) === String(id));
      return row ? String(row[c.title] ?? "") : "";
    },
    [c.title, rows]
  );
  const onDragStart = useCallback(
    (event: DragStartEvent) => {
      setDragging(
        rows.find((each) => rowId(each) === String(event.active.id)) ?? null
      );
    },
    [rows]
  );
  const onDragCancel = useCallback(() => setDragging(null), []);
  const onDragEnd = useCallback(
    (event: DragEndEvent) => {
      setDragging(null);
      const to = columnOfDrop(event.over?.data.current);
      const from = columnOfDrop(event.active.data.current);
      if (to === undefined || to === from || !columns.includes(to)) {
        return;
      }
      handlers
        .updateRecord(String(event.active.id), { [c.group_by]: to })
        .catch(() => undefined);
    },
    [c.group_by, columns, handlers]
  );
  const accessibility = useMemo(
    () => ({
      screenReaderInstructions: { draggable: word("dragHint") },
      announcements: {
        onDragStart: ({ active }: { active: { id: UniqueIdentifier } }) =>
          word("dragPicked", { title: titleOf(active.id) }),
        onDragOver: ({
          over,
        }: {
          over: { data: { current?: unknown } } | null;
        }) => {
          const column = columnOfDrop(over?.data.current);
          return column === undefined
            ? undefined
            : word("dragOver", { column: optionLabel(column) });
        },
        onDragEnd: ({
          active,
          over,
        }: {
          active: { id: UniqueIdentifier };
          over: { data: { current?: unknown } } | null;
        }) => {
          const column = columnOfDrop(over?.data.current);
          return column === undefined
            ? word("dragCancelled")
            : word("dragDropped", {
                title: titleOf(active.id),
                column: optionLabel(column),
              });
        },
        onDragCancel: () => word("dragCancelled"),
      },
    }),
    [optionLabel, titleOf, word]
  );
  return {
    accessibility,
    dragging,
    onDragCancel,
    onDragEnd,
    onDragStart,
    sensors,
  };
};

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
  const dndId = useId();
  const drag = useBoardDrag(c, rows, columns);
  const { ref, width } = useBoardWidth();
  const layout = boardLayout(width);
  const dragColumn = drag.dragging
    ? String(drag.dragging[c.group_by] ?? "")
    : "";
  return (
    <div
      className="flex min-w-0 flex-col gap-2"
      data-layout={layout}
      data-slot="board"
      ref={ref}
    >
      <DndContext
        accessibility={drag.accessibility}
        collisionDetection={dropTarget}
        id={dndId}
        onDragCancel={drag.onDragCancel}
        onDragEnd={drag.onDragEnd}
        onDragStart={drag.onDragStart}
        sensors={drag.sensors}
      >
        {layout === "tabs" ? (
          <TabbedBoard byColumn={byColumn} c={c} columns={columns} />
        ) : (
          <div
            className="grid min-w-0 gap-3"
            style={{
              gridTemplateColumns: `repeat(auto-fit, minmax(min(${COLUMN_MIN_REM}rem, 100%), 1fr))`,
            }}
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
        )}
        <DragOverlay dropAnimation={null}>
          {drag.dragging ? (
            <div className={cn(CARD_CLASS, "rotate-1 shadow-lg")}>
              <CardBody
                c={c}
                columns={columns}
                current={dragColumn}
                row={drag.dragging}
              />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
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
