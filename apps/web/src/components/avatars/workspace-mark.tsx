import { cn } from "cn";
import { stableHash } from "#/lib/person-color.ts";

// The mark a workspace gets until it has a real logo: two geometric cells
// mirrored through the centre, one of them orange, on an ink tile. It is
// derived from the workspace id, so it is stable across renames.

/** Cells on a 7-unit square; each is turned by quarter steps. */
const CELLS = [
  "M0 0h7a7 7 0 0 1-7 7z",
  "M0 7V3.5A3.5 3.5 0 0 1 3.5 0H7v3.5A3.5 3.5 0 0 1 3.5 7z",
  "M3.5 0a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z",
  "M0 0h3.5a3.5 3.5 0 0 1 0 7H0z",
] as const;
const TURNS = 4;
const MIRROR = "rotate(180 12 12)";

const cellOf = (hash: number) => ({
  path: CELLS[hash % CELLS.length] ?? CELLS[0],
  turn: (Math.floor(hash / CELLS.length) % TURNS) * 90,
});

interface WorkspaceMarkProps {
  className?: string;
  /** Workspace id. */
  seed: string;
  size: number;
}

export const WorkspaceMark = ({
  className,
  seed,
  size,
}: WorkspaceMarkProps) => {
  const hash = stableHash(seed);
  const strong = cellOf(hash);
  const soft = cellOf(Math.floor(hash / 64));
  const pair = (
    <>
      <path
        d={strong.path}
        transform={`translate(4.75 4.75) rotate(${strong.turn} 3.5 3.5)`}
      />
      <path
        d={soft.path}
        fill="var(--mark-accent)"
        transform={`translate(12.25 4.75) rotate(${soft.turn} 3.5 3.5)`}
      />
    </>
  );
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block shrink-0 rounded-md", className)}
      style={{ background: "var(--mark-ink)", height: size, width: size }}
    >
      <svg
        aria-hidden="true"
        className="block size-full"
        fill="var(--background)"
        focusable="false"
        viewBox="0 0 24 24"
      >
        {pair}
        <g transform={MIRROR}>{pair}</g>
      </svg>
    </span>
  );
};
