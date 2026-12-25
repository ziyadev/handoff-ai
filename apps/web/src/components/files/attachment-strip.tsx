import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import { PlayIcon } from "@hugeicons/core-free-icons";
import type { SyntheticEvent } from "react";
import { useCallback, useState } from "react";
import { useFolderEntries } from "#/components/files/file-actions.ts";
import { FileGlyph } from "#/components/files/file-glyph.tsx";
import { useFileOpener } from "#/components/files/file-opener.ts";
import { useImage } from "#/components/files/use-image.ts";
import { Icon } from "#/components/ui/icon.tsx";
import { CAN_SHOW_LOCAL_FILES, useFileUrl } from "#/lib/local-files.ts";
import { formatFileSize, kindLabel } from "#/lib/presented-files.ts";

// What an agent presents under its message: images as thumbnails, videos as
// a poster frame with a play mark, everything else as a compact card (icon,
// name, kind and size; folders with their item count). Each opens the file
// viewer of the message's `FilesScope`.

const THUMB_HEIGHT = 112;
const THUMB_MIN_WIDTH = 84;
const THUMB_MAX_WIDTH = 240;
const VIDEO_WIDTH = 200;
const SECONDS_PER_MINUTE = 60;
const TWO_DIGITS = 10;

const isMedia = (file: PresentedFile) =>
  CAN_SHOW_LOCAL_FILES && (file.kind === "image" || file.kind === "video");

/** The strip's order (thumbnails, then cards): the viewer steps the same way. */
export const orderForStrip = (
  files: readonly PresentedFile[]
): PresentedFile[] => [
  ...files.filter(isMedia),
  ...files.filter((file) => !isMedia(file)),
];

const TILE =
  "relative block overflow-hidden rounded-lg bg-sunken shadow-[0_0_0_1px_var(--border)] outline-none transition-shadow hover:shadow-[0_0_0_1px_var(--border-strong)] focus-visible:shadow-[0_0_0_2px_var(--ring)]";

const useOpen = (file: PresentedFile) => {
  const opener = useFileOpener();
  return useCallback(() => opener?.open(file), [file, opener]);
};

const formatDuration = (seconds: number): string => {
  const whole = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(whole / SECONDS_PER_MINUTE);
  const rest = whole % SECONDS_PER_MINUTE;
  return `${minutes}:${rest < TWO_DIGITS ? "0" : ""}${rest}`;
};

const FolderMeta = ({ path }: { path: string }) => {
  const { data } = useFolderEntries(path);
  if (!data) {
    return <>Folder</>;
  }
  return (
    <>
      Folder · {data.length} {data.length === 1 ? "item" : "items"}
    </>
  );
};

const FileCard = ({
  file,
  missing = false,
}: {
  file: PresentedFile;
  /** Its thumbnail didn't load: the file is gone. */
  missing?: boolean;
}) => {
  const open = useOpen(file);
  const size = formatFileSize(file.size);
  let meta = (
    <>
      {kindLabel(file.kind)}
      {size ? ` · ${size}` : ""}
    </>
  );
  if (missing) {
    meta = <>Not found</>;
  } else if (file.kind === "folder" && CAN_SHOW_LOCAL_FILES) {
    meta = <FolderMeta path={file.path} />;
  }
  return (
    <button
      aria-label={`Preview ${file.name}`}
      className="bg-background hover:bg-surface-2 flex h-11 w-[232px] max-w-full items-center gap-2.5 rounded-lg pr-3 pl-1.5 text-left shadow-[0_0_0_1px_var(--border)] transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      onClick={open}
      title={file.path}
      type="button"
    >
      <FileGlyph kind={file.kind} />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-medium">{file.name}</span>
        <span className="text-fg-3 text-2xs truncate tabular-nums">{meta}</span>
      </span>
    </button>
  );
};

const ImageThumb = ({ file, src }: { file: PresentedFile; src: string }) => {
  const open = useOpen(file);
  const image = useImage(src);
  if (image.status === "failed") {
    return <FileCard file={file} missing />;
  }
  const width =
    image.status === "ready"
      ? Math.min(
          THUMB_MAX_WIDTH,
          Math.max(
            THUMB_MIN_WIDTH,
            Math.round((THUMB_HEIGHT * image.width) / image.height)
          )
        )
      : THUMB_HEIGHT;
  return (
    <button
      aria-label={`Preview ${file.name}`}
      className={TILE}
      onClick={open}
      style={{ height: THUMB_HEIGHT, width }}
      type="button"
    >
      {image.status === "ready" ? (
        <img
          alt=""
          className="size-full object-cover"
          draggable={false}
          height={THUMB_HEIGHT}
          src={src}
          width={width}
        />
      ) : (
        <span className="bg-surface-3 animate-shimmer block size-full" />
      )}
    </button>
  );
};

const VideoThumb = ({ file, src }: { file: PresentedFile; src: string }) => {
  const open = useOpen(file);
  const [duration, setDuration] = useState<number>();
  const [failed, setFailed] = useState(false);
  const onMetadata = useCallback(
    (event: SyntheticEvent<HTMLVideoElement>) =>
      setDuration(event.currentTarget.duration),
    []
  );
  const fail = useCallback(() => setFailed(true), []);
  if (failed) {
    return <FileCard file={file} missing />;
  }
  return (
    <button
      aria-label={`Play ${file.name}`}
      className={TILE}
      onClick={open}
      style={{ height: THUMB_HEIGHT, width: VIDEO_WIDTH }}
      type="button"
    >
      {/* The first frame as the poster: `#t` seeks to it with no download. */}
      <video
        aria-hidden="true"
        className="pointer-events-none size-full bg-black object-cover"
        muted
        onError={fail}
        onLoadedMetadata={onMetadata}
        playsInline
        preload="metadata"
        src={`${src}#t=0.1`}
        tabIndex={-1}
      />
      <span className="absolute inset-0 grid place-items-center">
        <span className="grid size-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm">
          <Icon className="size-4 translate-x-px" icon={PlayIcon} />
        </span>
      </span>
      {duration && Number.isFinite(duration) ? (
        <span className="absolute right-1.5 bottom-1.5 rounded-xs bg-black/60 px-1 font-mono text-[11px] leading-4 text-white tabular-nums">
          {formatDuration(duration)}
        </span>
      ) : null}
    </button>
  );
};

/** A tile's placeholder until the files token is in. */
const PendingThumb = () => (
  <span
    aria-hidden="true"
    className={`${TILE} bg-surface-3 animate-shimmer`}
    style={{ height: THUMB_HEIGHT, width: THUMB_HEIGHT }}
  />
);

const MediaThumb = ({ file }: { file: PresentedFile }) => {
  const src = useFileUrl(file.path);
  if (!src) {
    return <PendingThumb />;
  }
  return file.kind === "video" ? (
    <VideoThumb file={file} src={src} />
  ) : (
    <ImageThumb file={file} src={src} />
  );
};

/** A message's presented files, under its text. */
export const AttachmentStrip = ({
  files,
}: {
  files: readonly PresentedFile[] | undefined;
}) => {
  if (!files || files.length === 0) {
    return null;
  }
  const ordered = orderForStrip(files);
  const media = ordered.filter(isMedia);
  const others = ordered.filter((file) => !isMedia(file));
  return (
    <div className="mt-2 flex flex-col gap-1.5" data-attachment-strip>
      {media.length > 0 ? (
        <ul aria-label="Shared media" className="flex flex-wrap gap-1.5">
          {media.map((file) => (
            <li key={file.path}>
              <MediaThumb file={file} />
            </li>
          ))}
        </ul>
      ) : null}
      {others.length > 0 ? (
        <ul aria-label="Shared files" className="flex flex-wrap gap-1.5">
          {others.map((file) => (
            <li className="max-w-full" key={file.path}>
              <FileCard file={file} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};
