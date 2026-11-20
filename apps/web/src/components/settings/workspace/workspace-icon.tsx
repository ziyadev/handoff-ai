import { cn } from "cn";
import { WorkspaceTile } from "#/components/entity-avatars.tsx";
import type { EntityColor } from "#/lib/mock-data.ts";

// Letter-tile palette for workspaces without an uploaded icon. The colour is
// derived from the workspace id, so it is stable across renames.
const TILE_COLORS: EntityColor[] = [
  "indigo",
  "blue",
  "violet",
  "teal",
  "rose",
  "amber",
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
  /** Uploaded icon URL; the first letter of `name` shows when missing. */
  logo: string | null;
  name: string;
  size?: number;
}

/** Workspace icon: the uploaded image, else a coloured letter tile (DESIGN.md 6). */
export const WorkspaceIcon = ({
  id,
  name,
  logo,
  size = 22,
  className,
}: WorkspaceIconProps) => {
  if (logo) {
    return (
      <img
        alt=""
        aria-hidden="true"
        className={cn("shrink-0 rounded-md object-cover", className)}
        height={size}
        src={logo}
        style={{ width: size, height: size }}
        width={size}
      />
    );
  }
  return (
    <WorkspaceTile
      className={className}
      color={workspaceColor(id)}
      name={name || "W"}
      size={size}
    />
  );
};
