import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { isAppKind } from "@handoff/backend/convex/appContent";
import { FileSearchIcon } from "@hugeicons/core-free-icons";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback } from "react";
import { ArtifactBody } from "#/components/artifacts/artifact-body.tsx";
import { ArtifactHeader } from "#/components/artifacts/artifact-panel.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useArtifact } from "#/lib/artifacts.ts";
import { numberParam, searchParams } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";

// An artifact on its own page (the panel's "full page"): the same header and
// body, the whole width. `?v=` shows an older version.

export const Route = createFileRoute("/_app/artifacts/$artifactId")({
  validateSearch: searchParams({ v: numberParam }),
  head: () => ({ meta: seo({ title: "Artifact" }) }),
  component: ArtifactRoute,
});

function ArtifactRoute() {
  const { artifactId } = Route.useParams();
  const { v } = Route.useSearch();
  const navigate = useNavigate();
  const { view, isPending } = useArtifact(artifactId as Id<"artifacts">, v);
  const onVersion = useCallback(
    (version: number | undefined) =>
      navigate({
        to: "/artifacts/$artifactId",
        params: { artifactId },
        search: version === undefined ? {} : { v: version },
      }),
    [artifactId, navigate]
  );
  if (isPending) {
    return (
      <div className="mx-auto flex max-w-[960px] flex-col gap-3 px-6 pt-7">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!view) {
    return (
      <EmptyState
        description="It may have been removed, or it belongs to someone else's chat."
        icon={FileSearchIcon}
        title="This isn't here"
      />
    );
  }
  return (
    <div
      className={cn(
        "animate-rise-in mx-auto flex flex-col gap-5 px-6 pt-6 pb-16 max-sm:px-4",
        isAppKind(view.artifact.kind) ? "max-w-[1200px]" : "max-w-[960px]"
      )}
    >
      <ArtifactHeader fullPage onVersion={onVersion} view={view} />
      <ArtifactBody view={view} />
    </div>
  );
}
