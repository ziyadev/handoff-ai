import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import {
  Alert02Icon,
  ArrowUpRight01Icon,
  FileNotFoundIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { CodePreview, CodeSkeleton } from "#/components/files/code-preview.tsx";
import {
  openInDefaultApp,
  useFileText,
  useFolderEntries,
} from "#/components/files/file-actions.ts";
import { FileGlyph, FileKindIcon } from "#/components/files/file-glyph.tsx";
import { useImage } from "#/components/files/use-image.ts";
import { Markdown } from "#/components/markdown.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { FolderEntry, LocalFileProblem } from "#/lib/local-files.ts";
import {
  CAN_SHOW_LOCAL_FILES,
  fileUrl,
  localFileProblem,
  useFilesToken,
} from "#/lib/local-files.ts";
import {
  formatFileSize,
  isTooLargeForPreview,
  kindLabel,
  TEXT_PREVIEW_LIMIT,
} from "#/lib/presented-files.ts";

// What the file viewer shows for each kind, plus its loading, missing,
// too-large and web-only states (DESIGN.md §5.18: a glyph, a title, a line
// of body, one action; skeletons, not spinners, while content loads).

const OpenButton = ({ path }: { path: string }) => {
  const open = useCallback(() => openInDefaultApp(path), [path]);
  return (
    <Button onClick={open} size="sm" variant="secondary">
      <Icon icon={ArrowUpRight01Icon} />
      Open
    </Button>
  );
};

interface PreviewStateProps {
  action?: ReactNode;
  body: string;
  glyph: ReactNode;
  title: string;
}

/** A centred empty/error state inside the viewer. */
export const PreviewState = ({
  action,
  body,
  glyph,
  title,
}: PreviewStateProps) => (
  <div
    className="flex h-full min-h-60 flex-col items-center justify-center gap-1.5 px-6 py-14 text-center"
    role="status"
  >
    {glyph}
    <p className="text-md mt-1.5 font-semibold tracking-[-0.01em]">{title}</p>
    <p className="text-fg-2 mb-2.5 max-w-[340px] text-sm">{body}</p>
    {action}
  </div>
);

const StateIcon = ({ icon, tone }: { icon: AppIcon; tone?: "red" }) => (
  <Icon
    className={cn("size-[22px]", tone === "red" ? "text-red" : "text-fg-4")}
    icon={icon}
  />
);

const TOO_LARGE_BODY = `Previews show text files up to ${formatFileSize(TEXT_PREVIEW_LIMIT)}. Open it in its app instead.`;

/** Missing, too large, or unreadable: says which, and offers its app. */
export const ProblemState = ({
  file,
  problem,
}: {
  file: PresentedFile;
  problem: LocalFileProblem | "error";
}) => {
  if (problem === "missing") {
    return (
      <PreviewState
        body={
          file.ephemeral
            ? "It stayed in the agent's workspace (too large to keep a copy of), which is cleared when the agent finishes."
            : "It may have been moved, renamed or deleted since the agent shared it."
        }
        glyph={<StateIcon icon={FileNotFoundIcon} />}
        title="File not found"
      />
    );
  }
  if (problem === "too-large") {
    return (
      <PreviewState
        action={<OpenButton path={file.path} />}
        body={TOO_LARGE_BODY}
        glyph={<FileGlyph kind={file.kind} size="lg" />}
        title="Too large to preview"
      />
    );
  }
  return (
    <PreviewState
      action={<OpenButton path={file.path} />}
      body="Something went wrong reading it. It may still open in its app."
      glyph={<StateIcon icon={Alert02Icon} tone="red" />}
      title="Couldn't show this file"
    />
  );
};

/** On the web: there's no computer to read the file from. */
const WebOnlyState = ({ file }: { file: PresentedFile }) => (
  <PreviewState
    body="This file is on the computer the agent ran on. Open Handoff there to see it."
    glyph={<FileGlyph kind={file.kind} size="lg" />}
    title="Opens in the desktop app"
  />
);

const NoPreviewState = ({ file }: { file: PresentedFile }) => {
  const size = formatFileSize(file.size);
  return (
    <PreviewState
      action={<OpenButton path={file.path} />}
      body={`${kindLabel(file.kind)}${size ? ` · ${size}` : ""}. There's no preview for this kind of file.`}
      glyph={<FileGlyph kind={file.kind} size="lg" />}
      title={file.name}
    />
  );
};

// ---- Media -------------------------------------------------------------------------------

const ImagePreview = ({ file, src }: { file: PresentedFile; src: string }) => {
  const [actual, setActual] = useState(false);
  const image = useImage(src);
  const toggle = useCallback(() => setActual((current) => !current), []);
  if (image.status === "loading") {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <Skeleton className="aspect-[4/3] w-1/2 rounded-lg" />
      </div>
    );
  }
  if (image.status === "failed") {
    return <ProblemState file={file} problem="missing" />;
  }
  return (
    <div
      className={cn(
        "flex h-full w-full overflow-auto",
        actual ? "items-start justify-start" : "items-center justify-center p-6"
      )}
    >
      <button
        aria-label={actual ? "Fit to window" : "Zoom to actual size"}
        aria-pressed={actual}
        className={cn(
          "shrink-0 rounded-md outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
          actual ? "m-auto cursor-zoom-out" : "max-h-full cursor-zoom-in"
        )}
        onClick={toggle}
        type="button"
      >
        <img
          alt={file.name}
          className={cn(
            "block",
            actual
              ? "max-w-none"
              : "h-auto max-h-[calc(80vh-8rem)] w-auto max-w-full object-contain"
          )}
          draggable={false}
          height={image.height}
          src={src}
          width={image.width}
        />
      </button>
    </div>
  );
};

const VideoPreview = ({ file, src }: { file: PresentedFile; src: string }) => {
  const [failed, setFailed] = useState(false);
  const fail = useCallback(() => setFailed(true), []);
  if (failed) {
    return <ProblemState file={file} problem="missing" />;
  }
  return (
    <div className="flex h-full w-full items-center justify-center p-6">
      {/* biome-ignore lint/a11y/useMediaCaption: agents' videos have no captions to offer. */}
      <video
        aria-label={file.name}
        className="max-h-full max-w-full rounded-lg bg-black"
        controls
        onError={fail}
        playsInline
        preload="metadata"
        src={src}
      />
    </div>
  );
};

const AudioPreview = ({ file, src }: { file: PresentedFile; src: string }) => {
  const [failed, setFailed] = useState(false);
  const fail = useCallback(() => setFailed(true), []);
  if (failed) {
    return <ProblemState file={file} problem="missing" />;
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 p-6">
      <FileGlyph kind="audio" size="lg" />
      {/* biome-ignore lint/a11y/useMediaCaption: agents' audio has no captions to offer. */}
      <audio
        aria-label={file.name}
        className="w-full max-w-[460px]"
        controls
        onError={fail}
        preload="metadata"
        src={src}
      />
    </div>
  );
};

/** PDFs in the webview's own viewer; HTML sandboxed (no scripts, no origin). */
const FramePreview = ({ file, src }: { file: PresentedFile; src: string }) => (
  <iframe
    className="bg-background block h-full w-full border-0"
    sandbox={file.kind === "html" ? "" : undefined}
    src={src}
    title={file.name}
  />
);

// ---- Text --------------------------------------------------------------------------------

const TextPreview = ({ file }: { file: PresentedFile }) => {
  const { data, error, isPending } = useFileText(file.path);
  if (isPending) {
    return <CodeSkeleton className="bg-background min-h-full" />;
  }
  if (error) {
    return (
      <ProblemState file={file} problem={localFileProblem(error) ?? "error"} />
    );
  }
  if (file.kind === "markdown") {
    return (
      <div className="bg-background min-h-full">
        <Markdown
          className="mx-auto max-w-[720px] px-8 py-7 text-base leading-[1.6] [overflow-wrap:anywhere]"
          text={data}
        />
      </div>
    );
  }
  if (file.kind === "code") {
    return <CodePreview contents={data} name={file.name} path={file.path} />;
  }
  return (
    <pre
      className="bg-background min-h-full px-5 py-4 font-mono text-xs leading-[1.6] [overflow-wrap:anywhere] whitespace-pre-wrap"
      data-selectable
    >
      {data}
    </pre>
  );
};

// ---- Folders -----------------------------------------------------------------------------

const FOLDER_SKELETON_ROWS = 6;

const entryMeta = (entry: FolderEntry): string =>
  entry.kind === "folder"
    ? "Folder"
    : formatFileSize(entry.size) || kindLabel(entry.kind);

const countLabel = (count: number) =>
  `${count} ${count === 1 ? "item" : "items"}`;

/** One row of a folder: opens the entry in the viewer. */
const FolderRow = ({
  entry,
  onOpen,
}: {
  entry: FolderEntry;
  onOpen: (entry: FolderEntry) => void;
}) => {
  const open = useCallback(() => onOpen(entry), [entry, onOpen]);
  return (
    <li>
      <button
        className="hover:bg-surface-2 focus-visible:bg-surface-2 flex min-h-[38px] w-full items-center gap-2.5 rounded-md px-2.5 text-left outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
        onClick={open}
        title={entry.path}
        type="button"
      >
        <FileKindIcon className="size-4" kind={entry.kind} />
        <span className="min-w-0 flex-1 truncate text-base">{entry.name}</span>
        <span className="text-fg-3 shrink-0 text-xs tabular-nums">
          {entryMeta(entry)}
        </span>
      </button>
    </li>
  );
};

const FolderPreview = ({
  file,
  onOpenEntry,
}: {
  file: PresentedFile;
  onOpenEntry: (entry: FolderEntry, entries: FolderEntry[]) => void;
}) => {
  const { data, error, isPending } = useFolderEntries(file.path);
  const open = useCallback(
    (entry: FolderEntry) => onOpenEntry(entry, data ?? []),
    [data, onOpenEntry]
  );
  if (isPending) {
    return (
      <div aria-hidden="true" className="flex flex-col gap-3 p-5">
        {Array.from({ length: FOLDER_SKELETON_ROWS }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder rows
          <Skeleton className="h-4 w-1/2" key={index} />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <ProblemState file={file} problem={localFileProblem(error) ?? "error"} />
    );
  }
  if (data.length === 0) {
    return (
      <PreviewState
        body="Nothing in this folder yet."
        glyph={<FileGlyph kind="folder" size="lg" />}
        title="Empty folder"
      />
    );
  }
  return (
    <div className="bg-background min-h-full px-2 py-2">
      <p className="text-fg-3 text-2xs px-2.5 pt-1 pb-1.5 font-semibold tracking-[0.06em] uppercase">
        {countLabel(data.length)}
      </p>
      <ul aria-label={`Files in ${file.name}`} className="flex flex-col">
        {data.map((entry) => (
          <FolderRow entry={entry} key={entry.path} onOpen={open} />
        ))}
      </ul>
    </div>
  );
};

// ---- The preview for a file --------------------------------------------------------------

interface FilePreviewProps {
  file: PresentedFile;
  /** A folder's entry was clicked: show it next. */
  onOpenEntry: (entry: FolderEntry, entries: FolderEntry[]) => void;
}

/** The body of the viewer for one file, by kind. */
export const FilePreview = ({ file, onOpenEntry }: FilePreviewProps) => {
  const token = useFilesToken();
  if (!CAN_SHOW_LOCAL_FILES) {
    return <WebOnlyState file={file} />;
  }
  if (!token) {
    return <Skeleton className="m-5 h-40" />;
  }
  const src = fileUrl(file.path, token);
  if (isTooLargeForPreview(file)) {
    return <ProblemState file={file} problem="too-large" />;
  }
  switch (file.kind) {
    case "image":
      return <ImagePreview file={file} src={src} />;
    case "video":
      return <VideoPreview file={file} src={src} />;
    case "audio":
      return <AudioPreview file={file} src={src} />;
    case "pdf":
    case "html":
      return <FramePreview file={file} src={src} />;
    case "markdown":
    case "code":
    case "text":
      return <TextPreview file={file} />;
    case "folder":
      return <FolderPreview file={file} onOpenEntry={onOpenEntry} />;
    default:
      return <NoPreviewState file={file} />;
  }
};
