import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { ArtifactRef } from "@handoff/backend/convex/artifactModel";
import type { UiBlock } from "@handoff/backend/convex/uiBlockModel";
import { ArrowExpand01Icon } from "@hugeicons/core-free-icons";
import { useCallback } from "react";
import { ArtifactChip } from "#/components/artifacts/artifact-chip.tsx";
import { useArtifactPanel } from "#/components/artifacts/artifact-panel-context.tsx";
import { ChecklistView } from "#/components/artifacts/checklist-view.tsx";
import { ArtifactKindIcon } from "#/components/artifacts/kind-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { UiBlocks } from "#/components/ui-blocks/ui-blocks.tsx";
import { useArtifact } from "#/lib/artifacts.ts";

// What rides under an agent's message: what it made (chips that open the
// artifact panel; a checklist shows its steps right in the chat, to tick
// off without opening anything) and its UI blocks.

const InlineChecklist = ({ artifact }: { artifact: ArtifactRef }) => {
  const { view } = useArtifact(artifact.artifactId);
  const panel = useArtifactPanel();
  const onOpen = useCallback(
    () => panel?.open({ artifactId: artifact.artifactId }),
    [artifact.artifactId, panel]
  );
  const content = view?.version.content;
  if (!(view && content?.kind === "checklist")) {
    return <ArtifactChip artifact={artifact} />;
  }
  return (
    <section
      aria-label={artifact.title}
      className="bg-card max-w-[560px] rounded-lg border px-3.5 pt-2.5 pb-1"
      data-inline-checklist
    >
      <div className="mb-1 flex items-center gap-2">
        <ArtifactKindIcon className="text-fg-3 size-3.5" kind="checklist" />
        <h4 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {artifact.title}
        </h4>
        {panel ? (
          <Button
            aria-label="Open beside the chat"
            onClick={onOpen}
            size="icon-xs"
            variant="ghost"
          >
            <Icon icon={ArrowExpand01Icon} />
          </Button>
        ) : null}
      </div>
      <ChecklistView
        artifactId={artifact.artifactId}
        checked={view.artifact.checked ?? []}
        compact
        {...(content.note ? { note: content.note } : {})}
        steps={content.steps}
      />
    </section>
  );
};

export const MessageParts = ({
  activityId,
  artifacts,
  blocks,
  chat,
  threadId,
}: {
  /** The message the parts belong to (its buttons run from there). */
  activityId?: string;
  artifacts?: ArtifactRef[];
  blocks?: UiBlock[];
  chat: boolean;
  threadId: Id<"threads"> | undefined;
}) => {
  const hasArtifacts = artifacts !== undefined && artifacts.length > 0;
  if (!(hasArtifacts || (blocks && blocks.length > 0))) {
    return null;
  }
  return (
    <>
      {hasArtifacts ? (
        <div className="mt-2 flex flex-col gap-1.5">
          {artifacts.map((artifact) =>
            artifact.kind === "checklist" ? (
              <InlineChecklist artifact={artifact} key={artifact.artifactId} />
            ) : (
              <ArtifactChip artifact={artifact} key={artifact.artifactId} />
            )
          )}
        </div>
      ) : null}
      <UiBlocks
        activityId={activityId}
        blocks={blocks}
        chat={chat}
        threadId={threadId}
      />
    </>
  );
};
