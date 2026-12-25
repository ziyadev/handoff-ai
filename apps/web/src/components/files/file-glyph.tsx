import type { PresentedFileKind } from "@handoff/backend/convex/presentedFileModel";
import {
  File01Icon,
  Folder01Icon,
  Html5Icon,
  Image01Icon,
  MusicNote01Icon,
  Note01Icon,
  Pdf01Icon,
  SourceCodeIcon,
  TextIcon,
  Video01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { CSSProperties } from "react";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// One look per file kind, in the file-type colours of DESIGN.md §6 (img
// teal, pdf red, doc blue, code amber, media violet, zip/other gray): a
// tinted tile (`color-mix` 14%) with the kind's icon, or the bare icon in a
// chip. Folders stay ink.

interface KindLook {
  /** A palette token (`--teal`); folders use the foreground. */
  color: string;
  icon: AppIcon;
}

const LOOKS: Readonly<Record<PresentedFileKind, KindLook>> = {
  image: { color: "var(--teal)", icon: Image01Icon },
  video: { color: "var(--violet)", icon: Video01Icon },
  audio: { color: "var(--violet)", icon: MusicNote01Icon },
  pdf: { color: "var(--red)", icon: Pdf01Icon },
  markdown: { color: "var(--blue)", icon: Note01Icon },
  html: { color: "var(--amber)", icon: Html5Icon },
  code: { color: "var(--amber)", icon: SourceCodeIcon },
  text: { color: "var(--blue)", icon: TextIcon },
  folder: { color: "var(--fg-2)", icon: Folder01Icon },
  other: { color: "var(--gray)", icon: File01Icon },
};

const TILE_SIZES = {
  sm: "size-6 rounded-sm [&_svg]:size-3.5",
  md: "size-8 rounded-md [&_svg]:size-4",
  lg: "size-12 rounded-lg [&_svg]:size-6",
} as const;

/** A kind's icon in a tile tinted with its colour. */
export const FileGlyph = ({
  className,
  kind,
  size = "md",
}: {
  className?: string;
  kind: PresentedFileKind;
  size?: keyof typeof TILE_SIZES;
}) => {
  const look = LOOKS[kind];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center bg-[color-mix(in_srgb,var(--c)_14%,transparent)] text-(--c)",
        TILE_SIZES[size],
        className
      )}
      style={{ "--c": look.color } as CSSProperties}
    >
      <Icon icon={look.icon} />
    </span>
  );
};

/** A kind's bare icon in its colour (inline chips, folder rows). */
export const FileKindIcon = ({
  className,
  kind,
}: {
  className?: string;
  kind: PresentedFileKind;
}) => {
  const look = LOOKS[kind];
  return (
    <Icon
      className={cn("shrink-0", className)}
      icon={look.icon}
      style={{ color: look.color }}
    />
  );
};
