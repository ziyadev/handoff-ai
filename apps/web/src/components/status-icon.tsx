import { cn } from "cn";
import type { ThreadStatus } from "#/lib/mock-data.ts";

const statusColor: Record<ThreadStatus, string> = {
  backlog: "var(--st-backlog)",
  todo: "var(--st-todo)",
  progress: "var(--st-progress)",
  review: "var(--st-review)",
  done: "var(--st-done)",
  failed: "var(--red)",
  cancelled: "var(--st-backlog)",
};

export const statusLabel: Record<ThreadStatus, string> = {
  backlog: "Backlog",
  todo: "To do",
  progress: "In progress",
  review: "Ready for review",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

interface StatusIconProps {
  className?: string;
  status: ThreadStatus;
}

// DESIGN.md section 6: custom 14x14 glyph (r=5.4, stroke 1.5), never Lucide.
export const StatusIcon = ({ status, className }: StatusIconProps) => {
  const color = statusColor[status];
  const ring = (
    <circle
      cx="7"
      cy="7"
      fill="none"
      r="5.4"
      stroke={color}
      strokeDasharray={status === "backlog" ? "1.9 2.1" : undefined}
      strokeWidth="1.5"
    />
  );

  let fill: React.ReactNode = null;
  if (status === "progress") {
    fill = <path d="M7 3.4A3.6 3.6 0 0 1 7 10.6Z" fill={color} />;
  } else if (status === "review") {
    fill = <path d="M7 3.4A3.6 3.6 0 1 1 3.4 7L7 7Z" fill={color} />;
  } else if (status === "cancelled") {
    fill = (
      <path
        d="M3.8 10.2 10.2 3.8"
        stroke={color}
        strokeLinecap="round"
        strokeWidth="1.5"
      />
    );
  }

  if (status === "done") {
    return (
      <svg
        aria-label={statusLabel[status]}
        className={cn("size-3.5 shrink-0", className)}
        role="img"
        viewBox="0 0 14 14"
      >
        <circle cx="7" cy="7" fill={color} r="6.2" />
        <path
          d="M4.4 7.2 6.2 9 9.7 5.3"
          fill="none"
          stroke="var(--background)"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (status === "failed") {
    return (
      <svg
        aria-label={statusLabel[status]}
        className={cn("size-3.5 shrink-0", className)}
        role="img"
        viewBox="0 0 14 14"
      >
        <circle cx="7" cy="7" fill={color} r="6.2" />
        <path
          d="M7 3.8v4"
          stroke="var(--background)"
          strokeLinecap="round"
          strokeWidth="1.7"
        />
        <circle cx="7" cy="10.1" fill="var(--background)" r="0.95" />
      </svg>
    );
  }

  return (
    <svg
      aria-label={statusLabel[status]}
      className={cn("size-3.5 shrink-0", className)}
      role="img"
      viewBox="0 0 14 14"
    >
      {ring}
      {fill}
    </svg>
  );
};
