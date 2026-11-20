import { cn } from "cn";
import type { PanelHandleProps } from "#/components/thread/use-panel-width.ts";

interface PanelResizeHandleProps {
  className?: string;
  handleProps: PanelHandleProps;
  label?: string;
}

/**
 * 8px hit area straddling the panel's left border. The visible 1px line turns
 * `border-strong` on hover and brand while dragging or focused. A focusable
 * `separator` is the ARIA window-splitter pattern (←/→, Home/End, Enter).
 */
export const PanelResizeHandle = ({
  className,
  handleProps,
  label = "Resize panel",
}: PanelResizeHandleProps) => {
  const {
    dragging,
    max,
    min,
    now,
    onDoubleClick,
    onKeyDown,
    onPointerDown,
    onPointerEnd,
    onPointerMove,
  } = handleProps;
  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> can't take focus or hold the hit area; this is the APG window splitter
    <div
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemax={max}
      aria-valuemin={min}
      aria-valuenow={now}
      className={cn(
        "group/handle absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize touch-none outline-none select-none",
        className
      )}
      data-dragging={dragging || undefined}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      onLostPointerCapture={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      role="separator"
      tabIndex={0}
    >
      <span
        aria-hidden="true"
        className="group-hover/handle:bg-border-strong group-focus-visible/handle:bg-ring group-data-[dragging]/handle:bg-brand absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-focus-visible/handle:w-0.5 group-data-[dragging]/handle:w-0.5"
      />
    </div>
  );
};
