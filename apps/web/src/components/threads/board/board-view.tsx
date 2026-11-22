import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useCallback, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { BoardColumn } from "#/components/threads/board/board-column.tsx";
import type {
  BoardCard,
  BoardFilters,
} from "#/components/threads/board/board-model.ts";
import {
  BOARD_COLUMNS,
  boardStatusLabel,
  CANCELLED_COLUMN,
  confirmsWhenLive,
  MOVE_TARGETS,
} from "#/components/threads/board/board-model.ts";
import { ThreadCardGhost } from "#/components/threads/board/thread-card.tsx";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import {
  useSetThreadPriority,
  useSetThreadStatus,
} from "#/components/threads/thread-writes.ts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import { useNow } from "#/lib/signals.ts";
import type { ThreadStatus } from "#/lib/thread-types.ts";
import { useCan } from "#/lib/workspace.ts";

// The board view of /threads (DESIGN.md 5.7): Backlog, Todo, In progress,
// In review, Done (last 14 days), Failed (collapsed while empty), and
// Cancelled behind its filter. Dragging a card calls `threads.setStatus`,
// which tells the orchestrator "X moved the thread to Y"; each card's "…"
// menu does the same from the keyboard.

/** A small move starts a drag; a plain click still opens the thread. */
const DRAG_DISTANCE_PX = 6;
/** Touch: press and hold, so the board still scrolls. */
const TOUCH_DELAY_MS = 250;
const TOUCH_TOLERANCE_PX = 6;

const cardOf = (data: unknown): BoardCard | undefined => {
  if (typeof data !== "object" || data === null || !("card" in data)) {
    return;
  }
  return (data as { card: BoardCard }).card;
};

const statusOf = (id: unknown): ThreadStatus | undefined =>
  MOVE_TARGETS.find((status) => status === id);

interface PendingMove {
  card: BoardCard;
  status: ThreadStatus;
}

/**
 * Asks before closing a thread an agent is still working on. A person's move
 * doesn't stop sessions; it tells the orchestrator, which decides.
 */
const ConfirmMoveDialog = ({
  onCancel,
  onConfirm,
  pending,
}: {
  onCancel: () => void;
  onConfirm: () => void;
  pending: PendingMove | null;
}) => {
  const change = useCallback(
    (open: boolean) => {
      if (!open) {
        onCancel();
      }
    },
    [onCancel]
  );
  const label = pending ? boardStatusLabel[pending.status] : "";
  return (
    <AlertDialog onOpenChange={change} open={pending !== null}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Move {pending?.card.key} to {label}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {pending?.status === "backlog"
              ? "Agents are still working on this thread. Parking it in Backlog won't stop them, and the thread may move back to In progress when they report."
              : `An agent is still working on this thread. Moving it doesn't stop that work by itself: the orchestrator is told you moved it to ${label} and decides what to wrap up.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            Move to {label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

interface BoardViewProps {
  filters: BoardFilters;
  /** "+" on Backlog / Todo. */
  onAdd?: (status: ThreadStatus) => void;
  showCancelled: boolean;
}

export const BoardView = ({
  filters,
  onAdd,
  showCancelled,
}: BoardViewProps) => {
  const dndId = useId();
  const now = useNow();
  const canEdit = useCan("thread:create");
  const setStatus = useSetThreadStatus();
  const setPriority = useSetThreadPriority();
  const [active, setActive] = useState<BoardCard | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  // The ghost is portalled to <body>: the page's entrance animation leaves a
  // transform that would offset a `position: fixed` overlay.
  const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null);
  useEffect(() => setOverlayRoot(document.body), []);
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: DRAG_DISTANCE_PX },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: TOUCH_DELAY_MS,
        tolerance: TOUCH_TOLERANCE_PX,
      },
    })
  );

  const move = useCallback(
    (card: BoardCard, status: ThreadStatus) => {
      if (card.status === status) {
        return;
      }
      if (card.live && confirmsWhenLive(status)) {
        setPending({ card, status });
        return;
      }
      setStatus(card._id, status).catch(() => undefined);
    },
    [setStatus]
  );
  const changePriority = useCallback(
    (card: BoardCard, priority: ThreadPriority) =>
      setPriority(card._id, priority),
    [setPriority]
  );
  const confirm = useCallback(() => {
    if (pending) {
      setStatus(pending.card._id, pending.status).catch(() => undefined);
    }
    setPending(null);
  }, [pending, setStatus]);
  const cancel = useCallback(() => setPending(null), []);

  const dragStart = useCallback((event: DragStartEvent) => {
    setActive(cardOf(event.active.data.current) ?? null);
  }, []);
  const dragEnd = useCallback(
    (event: DragEndEvent) => {
      setActive(null);
      const card = cardOf(event.active.data.current);
      const status = statusOf(event.over?.id);
      if (card && status) {
        move(card, status);
      }
    },
    [move]
  );
  const dragCancel = useCallback(() => setActive(null), []);

  const columns = showCancelled
    ? [...BOARD_COLUMNS, CANCELLED_COLUMN]
    : BOARD_COLUMNS;
  const actions = canEdit ? { onMove: move, onPriority: changePriority } : {};

  return (
    <DndContext
      id={dndId}
      onDragCancel={dragCancel}
      onDragEnd={dragEnd}
      onDragStart={dragStart}
      sensors={sensors}
    >
      <section
        aria-label="Thread board"
        className="max-nav:-mx-4 max-nav:px-4 relative -mx-6 flex items-start gap-3 overflow-x-auto px-6 pt-0.5 pb-6"
      >
        {columns.map((def) => (
          <BoardColumn
            def={def}
            filters={filters}
            key={def.status}
            now={now}
            onAdd={
              canEdit && (def.status === "backlog" || def.status === "todo")
                ? onAdd
                : undefined
            }
            {...actions}
          />
        ))}
        <div aria-hidden="true" className="w-2 shrink-0" />
      </section>
      {overlayRoot
        ? createPortal(
            <DragOverlay dropAnimation={null}>
              {active ? <ThreadCardGhost card={active} /> : null}
            </DragOverlay>,
            overlayRoot
          )
        : null}
      <ConfirmMoveDialog
        onCancel={cancel}
        onConfirm={confirm}
        pending={pending}
      />
    </DndContext>
  );
};
