import type { ArtifactContent } from "@handoff/backend/convex/artifactModel";
import { File01Icon, Folder01Icon } from "@hugeicons/core-free-icons";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import { AppProblem, AppView } from "#/components/apps/app-view.tsx";
import { ChecklistView } from "#/components/artifacts/checklist-view.tsx";
import { TableView } from "#/components/artifacts/table-view.tsx";
import { Markdown } from "#/components/markdown.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { appOfVersion } from "#/lib/apps.ts";
import type { ArtifactView } from "#/lib/artifacts.ts";
import { sandboxedSrcDoc } from "#/lib/artifacts.ts";
import { openPath, revealLabel, revealPath } from "#/lib/local-files.ts";

// One version of an artifact, drawn for its kind: the artifact panel and the
// full page show the same thing. Only the newest version is filled in or
// edited; an older one is read-only.

/** A one-sentence summary on top of a document: what it is, what to do. */
export const SummaryLine = ({ summary }: { summary: string }) => (
  <p className="bg-brand-soft text-foreground rounded-lg px-3.5 py-2.5 text-[15px] leading-[1.55]">
    <span className="text-brand mr-1.5 text-xs font-semibold tracking-wide uppercase">
      Summary
    </span>
    {summary}
  </p>
);

/**
 * A document reads like a page, not like code: a comfortable measure, roomy
 * lines, real headings. Its summary sits on top.
 */
const DocumentView = ({
  content,
}: {
  content: Extract<ArtifactContent, { kind: "document" }>;
}) => (
  <article className="flex max-w-[68ch] flex-col gap-4" data-artifact-document>
    {content.summary ? <SummaryLine summary={content.summary} /> : null}
    <Markdown
      className="gap-3 text-[15px] leading-[1.7] [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:my-0.5"
      text={content.markdown}
    />
  </article>
);

const ImagesView = ({
  content,
  urls,
}: {
  content: Extract<ArtifactContent, { kind: "images" }>;
  urls: Map<string, string>;
}) => (
  <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
    {content.images.map((image) => {
      const src = image.path ? urls.get(image.path) : image.url;
      const name = image.caption ?? image.path ?? image.url ?? "Image";
      return (
        <figure
          className="flex flex-col gap-1.5"
          key={image.path ?? image.url ?? name}
        >
          {src ? (
            <img
              alt={name}
              className="bg-surface-2 aspect-[4/3] w-full rounded-lg border object-cover"
              height={240}
              src={src}
              width={320}
            />
          ) : (
            <div className="bg-surface-2 text-fg-3 grid aspect-[4/3] place-items-center rounded-lg border text-xs">
              Opens in the desktop app
            </div>
          )}
          {image.caption ? (
            <figcaption className="text-fg-2 text-xs">
              {image.caption}
            </figcaption>
          ) : null}
        </figure>
      );
    })}
  </div>
);

/**
 * A page runs sandboxed: scripts yes, but no same-origin (no access to
 * Handoff, its storage or this window), and its own policy blocks every
 * network request (lib/artifacts.ts `sandboxedSrcDoc`).
 */
const PageView = ({
  content,
  title,
}: {
  content: Extract<ArtifactContent, { kind: "page" }>;
  title: string;
}) => {
  const srcDoc = useMemo(() => sandboxedSrcDoc(content.html), [content.html]);
  return (
    <iframe
      className="h-[70vh] w-full rounded-lg border bg-white"
      referrerPolicy="no-referrer"
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      title={title}
    />
  );
};

const FileView = ({
  content,
}: {
  content: Extract<ArtifactContent, { kind: "file" }>;
}) => {
  const onOpen = useCallback(async () => {
    const result = await openPath(content.path);
    if (!result.ok) {
      toast.error(result.message);
    }
  }, [content.path]);
  const onReveal = useCallback(async () => {
    const result = await revealPath(content.path);
    if (!result.ok) {
      toast.error(result.message);
    }
  }, [content.path]);
  return (
    <div className="bg-card flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center gap-2.5">
        <span className="bg-surface-2 text-fg-2 grid size-9 place-items-center rounded-md">
          <Icon className="size-4" icon={File01Icon} />
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{content.name}</span>
          <span className="text-fg-3 truncate text-xs" title={content.path}>
            {content.path}
          </span>
        </div>
      </div>
      {content.note ? (
        <p className="text-fg-2 text-sm">{content.note}</p>
      ) : null}
      <div className="flex gap-1.5">
        <Button onClick={onOpen} size="sm">
          Open
        </Button>
        <Button onClick={onReveal} size="sm" variant="secondary">
          <Icon icon={Folder01Icon} />
          {revealLabel()}
        </Button>
      </div>
    </div>
  );
};

/**
 * An app (a form reads as one): drawn from its definition, or why it
 * can't be. The page's own header names it, so the app's is hidden.
 */
const AppBody = ({
  adapt,
  linkPages,
  view,
}: {
  adapt: boolean;
  linkPages: boolean;
  view: ArtifactView;
}) => {
  const { artifact, version } = view;
  const read = useMemo(
    () => appOfVersion(version.content, artifact.title),
    [artifact.title, version.content]
  );
  if (!read.ok) {
    return <AppProblem message={read.error} />;
  }
  return (
    <AppView
      adapt={adapt}
      app={read.app}
      appId={artifact._id}
      linkPages={linkPages}
      sampleRows={artifact.sampleRows ?? 0}
      showHeader={false}
    />
  );
};

export const ArtifactBody = ({
  adapt = false,
  linkPages = false,
  view,
}: {
  /** Its own page: an app's page and record are kept in the link. */
  linkPages?: boolean;
  /** An app just made from a template: offer "Ask an agent to adapt it". */
  adapt?: boolean;
  view: ArtifactView;
}) => {
  const { artifact, version } = view;
  const latest = version.version === artifact.latestVersion;
  const urls = useMemo(
    () => new Map(view.fileUrls.map((item) => [item.path, item.url])),
    [view.fileUrls]
  );
  const { content } = version;
  switch (content.kind) {
    case "document":
      return <DocumentView content={content} />;
    case "table":
      return (
        <TableView
          artifactId={artifact._id}
          columns={content.columns}
          editable={latest}
          rows={content.rows}
        />
      );
    case "images":
      return <ImagesView content={content} urls={urls} />;
    case "page":
      return <PageView content={content} title={artifact.title} />;
    case "file":
      return <FileView content={content} />;
    case "checklist":
      return (
        <ChecklistView
          artifactId={artifact._id}
          checked={artifact.checked ?? []}
          readOnly={!latest}
          steps={content.steps}
          {...(content.note ? { note: content.note } : {})}
        />
      );
    default:
      return <AppBody adapt={adapt} linkPages={linkPages} view={view} />;
  }
};
