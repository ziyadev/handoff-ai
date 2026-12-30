import { api } from "@handoff/backend/convex/_generated/api";
import { isAppKind } from "@handoff/backend/convex/appContent";
import {
  Cancel01Icon,
  Download04Icon,
  MaximizeScreenIcon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useConvex } from "convex/react";
import { useCallback, useEffect, useMemo } from "react";
import { toast } from "sonner";
import { AppIconTile } from "#/components/apps/app-icon.tsx";
import {
  AppGoneState,
  AppHeaderMenu,
  ArchivedNotice,
} from "#/components/apps/app-lifecycle-menu.tsx";
import { ArtifactBody } from "#/components/artifacts/artifact-body.tsx";
import { useArtifactPanel } from "#/components/artifacts/artifact-panel-context.tsx";
import { ArtifactKindIcon } from "#/components/artifacts/kind-icon.tsx";
import { CopyButton } from "#/components/thread/copy-button.tsx";
import { PanelResizeHandle } from "#/components/thread/panel-resize-handle.tsx";
import { usePanelWidth } from "#/components/thread/use-panel-width.ts";
import { Button } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { appOfVersion } from "#/lib/apps.ts";
import type { ArtifactView, Download } from "#/lib/artifacts.ts";
import {
  copyText,
  downloadsFor,
  entriesCsv,
  fileNameOf,
  kindLabel,
  saveDownload,
  useArtifact,
} from "#/lib/artifacts.ts";
import { formatClock } from "#/lib/threads.ts";

// The artifact panel (DESIGN.md 5.16 drawer recipe, resizable like the
// thread's side panel): what an agent made, beside the chat, with its
// versions, Copy, Download and "Open full screen". One for the whole app
// (AppShell), opened from a chip in a chat or Results; Apps opens full page.

const RECORDS_EXPORT_MAX = 1000;

const VersionPicker = ({
  onVersion,
  view,
}: {
  onVersion: (version: number | undefined) => void;
  view: ArtifactView;
}) => {
  const { artifact, version, versions } = view;
  const onValue = useCallback(
    (value: string) => {
      const next = Number(value);
      onVersion(next === artifact.latestVersion ? undefined : next);
    },
    [artifact.latestVersion, onVersion]
  );
  if (versions.length < 2) {
    return null;
  }
  return (
    <Select onValueChange={onValue} value={String(version.version)}>
      <SelectTrigger
        aria-label="Version"
        className="h-6.5 w-auto gap-1 text-xs"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {versions.map((item) => (
          <SelectItem key={item.version} value={String(item.version)}>
            {item.version === artifact.latestVersion
              ? `Latest (v${item.version})`
              : `v${item.version}`}
            {item.note ? ` · ${item.note}` : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const DownloadItem = ({ download }: { download: Download }) => {
  const onSelect = useCallback(() => saveDownload(download), [download]);
  return (
    <DropdownMenuItem onSelect={onSelect}>{download.label}</DropdownMenuItem>
  );
};

const ExportItem = ({
  label,
  name,
  onExport,
}: {
  label: string;
  name: string;
  onExport: (name: string, label: string) => Promise<void>;
}) => {
  const onSelect = useCallback(
    () => onExport(name, label),
    [label, name, onExport]
  );
  return (
    <DropdownMenuItem onSelect={onSelect}>
      {label} (.csv, opens in Excel)
    </DropdownMenuItem>
  );
};

const DownloadMenu = ({ view }: { view: ArtifactView }) => {
  const convex = useConvex();
  const { artifact, version } = view;
  const downloads = downloadsFor(artifact.title, version.content);
  const { content } = version;
  const app = useMemo(() => {
    const read = appOfVersion(content, artifact.title);
    return read.ok ? read.app : null;
  }, [artifact.title, content]);
  const collections = Object.entries(app?.collections ?? {});
  const exportRecords = useCallback(
    async (name: string, label: string) => {
      const fields = app?.collections?.[name]?.fields ?? [];
      try {
        const records = await convex.query(api.apps.records, {
          artifactId: artifact._id,
          collections: [name],
        });
        saveDownload({
          label,
          name: fileNameOf(
            collections.length > 1
              ? `${artifact.title} ${label}`
              : artifact.title,
            "csv"
          ),
          mime: "text/csv",
          data: `\uFEFF${entriesCsv(fields, (records[name] ?? []).slice(0, RECORDS_EXPORT_MAX))}`,
        });
      } catch {
        toast.error("Couldn't export the records.");
      }
    },
    [app, artifact._id, artifact.title, collections.length, convex]
  );
  if (downloads.length === 0 && collections.length === 0) {
    return null;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button aria-label="Download" size="icon-sm" variant="ghost">
          <Icon icon={Download04Icon} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {downloads.map((download) => (
          <DownloadItem download={download} key={download.name} />
        ))}
        {collections.map(([name, collection]) => (
          <ExportItem
            key={name}
            label={collection.label}
            name={name}
            onExport={exportRecords}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** Title, kind, who made it, versions and the actions: panel and full page. */
export const ArtifactHeader = ({
  fullPage,
  onClose,
  onVersion,
  view,
}: {
  fullPage?: boolean;
  onClose?: () => void;
  onVersion: (version: number | undefined) => void;
  view: ArtifactView;
}) => {
  const { artifact, version } = view;
  return (
    <header className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        {artifact.app ? (
          <AppIconTile
            accent={artifact.app.accent}
            className="mr-1"
            icon={artifact.app.icon}
            size="sm"
          />
        ) : (
          <span className="bg-surface-2 text-fg-2 mr-1 grid size-7 shrink-0 place-items-center rounded-md">
            <ArtifactKindIcon className="size-3.5" kind={artifact.kind} />
          </span>
        )}
        <h2
          className={cn(
            "min-w-0 flex-1 truncate font-semibold tracking-[-0.01em]",
            fullPage ? "text-xl" : "text-md"
          )}
        >
          {artifact.title}
        </h2>
        <VersionPicker onVersion={onVersion} view={view} />
        <CopyButton label="Copy" text={copyText(version.content)} />
        <DownloadMenu view={view} />
        {isAppKind(artifact.kind) ? (
          <AppHeaderMenu app={artifact} onClose={onClose} />
        ) : null}
        {fullPage ? null : (
          <Button asChild className="ml-1" size="sm" variant="secondary">
            {/* The page takes over from the panel, so the panel closes. */}
            <Link
              data-open-full-screen
              onClick={onClose}
              params={{ artifactId: artifact._id }}
              to="/artifacts/$artifactId"
            >
              <Icon icon={MaximizeScreenIcon} />
              Open full screen
            </Link>
          </Button>
        )}
        {onClose ? (
          <Button
            aria-label="Close"
            onClick={onClose}
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={Cancel01Icon} />
          </Button>
        ) : null}
      </div>
      {artifact.app?.description ? (
        <p className="text-fg-2 pl-9 text-sm">{artifact.app.description}</p>
      ) : null}
      <p className="text-fg-3 pl-9 text-xs">
        {kindLabel(artifact.kind)} · made by {artifact.createdByName}
        {version.version > 1
          ? ` · version ${version.version}, by ${version.authorName}, ${formatClock(version.createdAt)}`
          : ` · ${formatClock(version.createdAt)}`}
        {" · "}
        {artifact.thread.chat ? "from a chat" : `for ${artifact.thread.key}`}
      </p>
      {isAppKind(artifact.kind) ? (
        <div className="pt-2">
          <ArchivedNotice app={artifact} />
        </div>
      ) : null}
    </header>
  );
};

const PANEL_MIN = 380;
const PANEL_MAX = 960;

/** The panel beside the page; nothing when no artifact is open. */
export const ArtifactPanel = () => {
  const panel = useArtifactPanel();
  const opened = panel?.opened ?? null;
  const { view, isPending } = useArtifact(opened?.artifactId, opened?.version);
  const width = usePanelWidth<HTMLElement>({
    storageKey: "handoff:artifact-panel",
    defaultWidth: 560,
    minWidth: PANEL_MIN,
    maxWidth: (viewport) => Math.min(PANEL_MAX, viewport * 0.62),
  });
  const close = panel?.close;
  const setVersion = panel?.setVersion;
  const onVersion = useCallback(
    (version: number | undefined) => setVersion?.(version),
    [setVersion]
  );
  // Esc closes it, unless something on top (a dialog, a menu) takes the key.
  useEffect(() => {
    if (!(opened && close)) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        const target = event.target as HTMLElement | null;
        if (target?.closest("[role=dialog],[role=menu],[role=listbox]")) {
          return;
        }
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, opened]);

  if (!opened) {
    return null;
  }
  let body = isPending ? (
    <p className="text-fg-3 px-5 py-6 text-sm">Opening…</p>
  ) : (
    <AppGoneState
      artifactId={opened.artifactId}
      fallback={
        <p className="text-fg-3 px-5 py-6 text-sm">
          This is gone, or you can't see it.
        </p>
      }
    />
  );
  if (view) {
    body = (
      <>
        <div className="border-b px-4 py-3">
          <ArtifactHeader onClose={close} onVersion={onVersion} view={view} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-8">
          <ArtifactBody view={view} />
        </div>
      </>
    );
  }
  return (
    <aside
      aria-label="Artifact"
      className={cn(
        "bg-background max-wide:fixed max-wide:inset-0 max-wide:z-30 wide:w-(--panel-w) relative flex shrink-0 flex-col border-l",
        width.animate &&
          "transition-[width] duration-140 ease-[cubic-bezier(0.23,1,0.32,1)]"
      )}
      data-artifact-panel
      ref={width.containerRef}
      style={width.style}
    >
      <PanelResizeHandle
        className="max-wide:hidden"
        handleProps={width.handleProps}
        label="Resize artifact panel"
      />
      {view ? null : (
        <div className="flex justify-end px-2 pt-2">
          <Button
            aria-label="Close"
            onClick={close}
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={Cancel01Icon} />
          </Button>
        </div>
      )}
      {body}
    </aside>
  );
};
