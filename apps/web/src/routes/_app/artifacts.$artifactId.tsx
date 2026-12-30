import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { isAppKind } from "@handoff/backend/convex/appContent";
import { ArrowLeft01Icon, FileSearchIcon } from "@hugeicons/core-free-icons";
import {
  createFileRoute,
  useCanGoBack,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback } from "react";
import { AppGoneState } from "#/components/apps/app-lifecycle-menu.tsx";
import { ArtifactBody } from "#/components/artifacts/artifact-body.tsx";
import { ArtifactHeader } from "#/components/artifacts/artifact-panel.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useArtifact } from "#/lib/artifacts.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { flagParam, numberParam, searchParams } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";

// An artifact on its own page (the panel's "Open full screen", an Apps card):
// the same header and body, the whole width. `?v=` shows an older version.
// Back returns where you came from, or to Apps for an app opened from a link;
// the desktop app has none of its own here (its top bar has Back).
// `?adapt=true`: an app just made from a template offers "Ask an agent to
// adapt it" (Apps, "Start from a template").

export const Route = createFileRoute("/_app/artifacts/$artifactId")({
  validateSearch: searchParams({ v: numberParam, adapt: flagParam }),
  head: () => ({ meta: seo({ title: "Artifact" }) }),
  component: ArtifactRoute,
});

/** Back to the page before, or to Apps / Home when this page was opened first. */
const BackButton = ({ isApp }: { isApp: boolean }) => {
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const navigate = useNavigate();
  const onBack = useCallback(() => {
    if (canGoBack) {
      router.history.back();
      return;
    }
    navigate({ to: isApp ? "/apps" : "/dashboard" }).catch(() => undefined);
  }, [canGoBack, isApp, navigate, router]);
  return (
    <Button
      className="-ml-2 self-start"
      data-artifact-back
      onClick={onBack}
      size="sm"
      variant="ghost"
    >
      <Icon icon={ArrowLeft01Icon} />
      Back
    </Button>
  );
};

function ArtifactRoute() {
  const { artifactId } = Route.useParams();
  const { v, adapt } = Route.useSearch();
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
      <AppGoneState
        artifactId={artifactId}
        fallback={
          <EmptyState
            description="It may have been removed, or it belongs to someone else's chat."
            icon={FileSearchIcon}
            title="This isn't here"
          />
        }
      />
    );
  }
  return (
    <div
      className={cn(
        "animate-rise-in mx-auto flex flex-col gap-5 px-6 pb-16 max-sm:px-4",
        IS_DESKTOP ? "pt-6" : "pt-4",
        isAppKind(view.artifact.kind) ? "max-w-[1200px]" : "max-w-[960px]"
      )}
      data-artifact-page
    >
      <div className="flex flex-col gap-2">
        {IS_DESKTOP ? null : (
          <BackButton isApp={isAppKind(view.artifact.kind)} />
        )}
        <ArtifactHeader fullPage onVersion={onVersion} view={view} />
      </div>
      <ArtifactBody adapt={adapt === true} linkPages view={view} />
    </div>
  );
}
