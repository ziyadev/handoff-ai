import { isAppKind } from "@handoff/backend/convex/appContent";
import type { ArtifactRef } from "@handoff/backend/convex/artifactModel";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback } from "react";
import { useArtifactPanel } from "#/components/artifacts/artifact-panel-context.tsx";
import { ArtifactKindIcon } from "#/components/artifacts/kind-icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useAppGone } from "#/lib/app-lifecycle.ts";
import { kindLabel } from "#/lib/artifacts.ts";

// What an agent made, under its message: one card per artifact that opens
// it beside the chat. It reads as the result itself ("Launch plan ·
// Document"), not as a link, so anyone sees at a glance what they got.

const CARD =
  "group/artifact bg-card hover:border-border-strong flex w-full max-w-[460px] items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]";

/** "fill in" / "open", or that the app was deleted or archived since. */
const actionWord = (
  artifact: ArtifactRef,
  gone: ReturnType<typeof useAppGone>
): string => {
  if (gone?.status === "deleted") {
    return "deleted";
  }
  if (gone?.status === "archived") {
    return "archived";
  }
  return artifact.kind === "form" ? "fill in" : "open";
};

const Body = ({ artifact }: { artifact: ArtifactRef }) => {
  const gone = useAppGone(
    isAppKind(artifact.kind) ? artifact.artifactId : undefined
  );
  return (
    <>
      <span className="bg-surface-2 text-fg-2 grid size-8 shrink-0 place-items-center rounded-md">
        <ArtifactKindIcon className="size-4" kind={artifact.kind} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{artifact.title}</span>
        {artifact.summary ? (
          <span className="text-fg-2 line-clamp-2 text-xs">
            {artifact.summary}
          </span>
        ) : null}
        <span className="text-fg-3 text-xs">
          {kindLabel(artifact.kind)}
          {artifact.version > 1 ? ` · version ${artifact.version}` : ""}
          {` · ${actionWord(artifact, gone)}`}
        </span>
      </span>
      <Icon
        aria-hidden="true"
        className="text-fg-4 size-3.5 transition-transform duration-140 group-hover/artifact:translate-x-0.5"
        icon={ArrowRight01Icon}
      />
    </>
  );
};

export const ArtifactChip = ({
  artifact,
  className,
}: {
  artifact: ArtifactRef;
  className?: string;
}) => {
  const panel = useArtifactPanel();
  const onClick = useCallback(
    () => panel?.open({ artifactId: artifact.artifactId }),
    [artifact.artifactId, panel]
  );
  if (!panel) {
    return (
      <Link
        className={cn(CARD, className)}
        data-artifact-chip
        params={{ artifactId: artifact.artifactId }}
        to="/artifacts/$artifactId"
      >
        <Body artifact={artifact} />
      </Link>
    );
  }
  return (
    <button
      className={cn(CARD, className)}
      data-artifact-chip
      onClick={onClick}
      type="button"
    >
      <Body artifact={artifact} />
    </button>
  );
};
