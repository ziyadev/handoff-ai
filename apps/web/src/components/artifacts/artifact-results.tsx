import { useCallback } from "react";
import { useArtifactPanel } from "#/components/artifacts/artifact-panel-context.tsx";
import { ArtifactKindIcon } from "#/components/artifacts/kind-icon.tsx";
import type { ArtifactSummary } from "#/lib/artifacts.ts";
import { kindLabel, useArtifactResults } from "#/lib/artifacts.ts";
import { formatAgoAt } from "#/lib/threads.ts";

// Results, above the files agents presented: what they made inside Handoff
// (documents, tables, forms, checklists...), newest first. One click opens
// it beside the page.

const ResultCard = ({
  artifact,
  now,
}: {
  artifact: ArtifactSummary;
  now: number;
}) => {
  const panel = useArtifactPanel();
  const onOpen = useCallback(
    () => panel?.open({ artifactId: artifact._id }),
    [artifact._id, panel]
  );
  return (
    <button
      className="bg-card hover:border-border-strong flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      onClick={onOpen}
      type="button"
    >
      <span className="bg-surface-2 text-fg-2 grid size-8 shrink-0 place-items-center rounded-md">
        <ArtifactKindIcon className="size-4" kind={artifact.kind} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{artifact.title}</span>
        <span className="text-fg-3 truncate text-xs">
          {kindLabel(artifact.kind)} · {artifact.createdByName}
          {artifact.thread.chat ? "" : ` · ${artifact.thread.key}`} ·{" "}
          {formatAgoAt(artifact.updatedAt, now)}
        </span>
      </span>
    </button>
  );
};

/** The section; nothing when agents haven't made anything here yet. */
export const ArtifactResults = () => {
  const { artifacts } = useArtifactResults();
  if (artifacts.length === 0) {
    return null;
  }
  const now = Date.now();
  return (
    <section aria-label="Made in Handoff" className="mb-5 flex flex-col gap-2">
      <h2 className="text-base font-semibold">Made in Handoff</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2">
        {artifacts.map((artifact) => (
          <ResultCard artifact={artifact} key={artifact._id} now={now} />
        ))}
      </div>
    </section>
  );
};

/** Whether the workspace has any artifacts (Results hides its empty state then). */
export const useHasArtifacts = (): boolean =>
  useArtifactResults().artifacts.length > 0;
