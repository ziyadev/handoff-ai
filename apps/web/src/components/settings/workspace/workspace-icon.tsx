import { cn } from "cn";
import { WorkspaceMark } from "#/components/avatars/workspace-mark.tsx";
import type { EntityColor } from "#/lib/mock-data.ts";
import { entityColor } from "#/lib/mock-data.ts";

// Mark palette for workspaces without a logo. The colour is
// derived from the workspace id, so it is stable across renames.
const TILE_COLORS: EntityColor[] = [
  "indigo",
  "blue",
  "violet",
  "teal",
  "rose",
  "slate",
  "green",
  "orange",
];

const HASH_SHIFT = 5;

export const workspaceColor = (seed: string): EntityColor => {
  let hash = 0;
  for (const char of seed) {
    // biome-ignore lint/suspicious/noBitwiseOperators: string hash.
    hash = ((hash << HASH_SHIFT) - hash + (char.codePointAt(0) ?? 0)) | 0;
  }
  return TILE_COLORS[Math.abs(hash) % TILE_COLORS.length] ?? "indigo";
};

interface WorkspaceIconProps {
  className?: string;
  /** Workspace id (colour seed). */
  id: string;
  /** Logo URL (uploaded or found); a generated mark shows when missing. */
  logo: string | null;
  name?: string;
  size?: number;
}

/** Workspace logo: the real one, else a mark derived from the workspace id. */
export const WorkspaceIcon = ({
  id,
  logo,
  size = 22,
  className,
}: WorkspaceIconProps) => {
  if (logo) {
    return (
      <img
        alt=""
        aria-hidden="true"
        className={cn(
          // White plate: found logos are often dark artwork on transparency.
          "shrink-0 rounded-md bg-white object-cover shadow-[0_0_0_1px_var(--border)]",
          className
        )}
        height={size}
        src={logo}
        style={{ width: size, height: size }}
        width={size}
      />
    );
  }
  return (
    <WorkspaceMark
      className={className}
      color={entityColor[workspaceColor(id)]}
      seed={id}
      size={size}
    />
  );
};
