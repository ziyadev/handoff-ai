import type { FileOptions } from "@pierre/diffs/react";
import { cn } from "cn";
import { lazy, Suspense, useMemo } from "react";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useTheme } from "#/lib/theme.ts";

// Highlighted, read-only code for the file viewer: @pierre/diffs `File`
// (Shiki), loaded on first use so the highlighter stays out of the main
// bundle. It renders into a shadow root; the CSS below maps its variables to
// the app's tokens, which inherit into the shadow root, so the code follows
// the theme preset, mode and mono font.

const THEMES = { light: "pierre-light", dark: "pierre-dark" };

const UNSAFE_CSS = `
:host {
  --diffs-light-bg: var(--background);
  --diffs-dark-bg: var(--background);
  --diffs-light: var(--foreground);
  --diffs-dark: var(--foreground);
  --diffs-fg-number-override: var(--fg-4);
  --diffs-font-family: var(--font-mono-face), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --diffs-font-size: 12px;
  --diffs-line-height: 20px;
}
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb {
  background: var(--border-strong);
  background-clip: padding-box;
  border: 3px solid transparent;
  border-radius: 10px;
}
`;

const LazyFile = lazy(() =>
  import("@pierre/diffs/react").then((module) => ({ default: module.File }))
);

const SKELETON_WIDTHS = ["w-2/5", "w-3/5", "w-1/2", "w-4/5", "w-1/3", "w-2/3"];
const SKELETON_LINES = 12;

/** Shimmer rows shaped like code, while the file or the highlighter loads. */
export const CodeSkeleton = ({ className }: { className?: string }) => (
  <div aria-hidden="true" className={cn("flex flex-col gap-2 p-5", className)}>
    {Array.from({ length: SKELETON_LINES }, (_, index) => (
      <Skeleton
        className={cn(
          "h-3",
          SKELETON_WIDTHS[index % SKELETON_WIDTHS.length] ?? "w-1/2"
        )}
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder rows
        key={index}
      />
    ))}
  </div>
);

interface CodePreviewProps {
  contents: string;
  /** The file name: picks the language. */
  name: string;
  /** The file's path: keys the highlight cache. */
  path: string;
}

/** A whole file, highlighted, with line numbers. */
export const CodePreview = ({ contents, name, path }: CodePreviewProps) => {
  const { theme } = useTheme();
  const file = useMemo(
    () => ({ cacheKey: path, contents, name }),
    [contents, name, path]
  );
  const options = useMemo<FileOptions<unknown, unknown>>(
    () => ({
      disableFileHeader: true,
      overflow: "scroll",
      theme: THEMES,
      themeType: theme,
      unsafeCSS: UNSAFE_CSS,
    }),
    [theme]
  );
  return (
    <div className="bg-background min-h-full py-2" data-selectable>
      <Suspense fallback={<CodeSkeleton />}>
        <LazyFile file={file} options={options} />
      </Suspense>
    </div>
  );
};
