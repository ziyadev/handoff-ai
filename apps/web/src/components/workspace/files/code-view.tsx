import type { FileOptions, SelectedLineRange } from "@pierre/diffs/react";
import { useEffect, useMemo, useRef } from "react";
import {
  CodeSkeleton,
  CodeThemeScope,
  DIFFS_UNSAFE_CSS,
  LazyFile,
  scrollLineIntoView,
  useDiffsTheme,
} from "#/components/workspace/code-theme.tsx";
import type { LineRange } from "#/components/workspace/types.ts";

// Read-only, highlighted file view (@pierre/diffs `File`, the same Shiki
// highlighter as the Changes tab). Line numbers are clickable: click selects a
// line, shift-click / drag a range; the selection goes to the URL (`?line=`)
// and the selected lines get the brand-soft wash. A `line` from the URL (deep
// link, quick open) scrolls into view once the code has rendered.

/** Selected lines read as `bg-brand-soft` (solid, so it also covers the gutter). */
const SELECTION_CSS = `
:host {
  --diffs-bg-selection-override: var(--brand);
  --diffs-bg-selection-number-override: var(--brand);
}
[data-selected-line] {
  --diffs-computed-selected-line-bg: color-mix(in srgb, var(--brand) 10%, var(--background));
}
[data-selected-line] [data-column-number],
[data-selected-line][data-column-number] {
  color: var(--brand);
}
`;

const FILE_UNSAFE_CSS = `${DIFFS_UNSAFE_CSS}\n${SELECTION_CSS}`;

/** How long to wait for the lazy highlighter chunk + first paint, in ms. */
const SCROLL_TIMEOUT_MS = 4000;

const toLineRange = (range: SelectedLineRange | null): LineRange | undefined =>
  range
    ? {
        start: Math.min(range.start, range.end),
        end: Math.max(range.start, range.end),
      }
    : undefined;

/** Scrolls `line` (1-based) of the file under `root` into the middle of view. */
const useScrollToLine = (
  root: HTMLElement | null,
  line: number | undefined,
  skip: { current: boolean }
) => {
  useEffect(() => {
    if (!(root && line)) {
      return;
    }
    if (skip.current) {
      // The user just clicked this line; it is already where they are looking.
      skip.current = false;
      return;
    }
    // The view paints plain text first and re-renders once Shiki has
    // highlighted it (fresh line nodes, briefly collapsing the height), so
    // keep re-centring whenever the line's node is replaced, until the user
    // scrolls or the deadline passes.
    let frame = 0;
    let placed: Element | null = null;
    const deadline = performance.now() + SCROLL_TIMEOUT_MS;
    const tryScroll = () => {
      const host = root.querySelector("diffs-container");
      const target = host?.shadowRoot?.querySelector(
        `[data-line="${line}"]:not([data-column-number])`
      );
      if (
        target &&
        target !== placed &&
        target.getBoundingClientRect().height > 0
      ) {
        scrollLineIntoView(target);
        placed = target;
      }
      if (performance.now() < deadline) {
        frame = requestAnimationFrame(tryScroll);
      }
    };
    const stop = () => cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tryScroll);
    root.addEventListener("wheel", stop, { passive: true });
    root.addEventListener("touchstart", stop, { passive: true });
    root.addEventListener("keydown", stop);
    return () => {
      stop();
      root.removeEventListener("wheel", stop);
      root.removeEventListener("touchstart", stop);
      root.removeEventListener("keydown", stop);
    };
  }, [line, root, skip]);
};

interface CodeViewProps {
  /** Highlight-cache key (session + path). */
  cacheKey: string;
  contents: string;
  line: LineRange | undefined;
  /** User selected lines via the gutter (`undefined` clears). */
  onSelectLines: (range: LineRange | undefined) => void;
  path: string;
  /** The scroll container the view lives in (for scroll-to-line). */
  scrollRoot: HTMLElement | null;
}

const FileView = ({
  cacheKey,
  contents,
  line,
  onSelectLines,
  path,
  scrollRoot,
}: CodeViewProps) => {
  const theme = useDiffsTheme();
  const userSelected = useRef(false);
  const latest = useRef({ line, onSelectLines });
  useEffect(() => {
    latest.current = { line, onSelectLines };
  });

  const file = useMemo(
    () => ({ name: path, contents, cacheKey }),
    [cacheKey, contents, path]
  );
  const options = useMemo<FileOptions<undefined, undefined>>(
    () => ({
      ...theme,
      unsafeCSS: FILE_UNSAFE_CSS,
      disableFileHeader: true,
      overflow: "scroll",
      lineHoverHighlight: "number",
      enableLineSelection: true,
      controlledSelection: true,
      onLineSelected: (range) => {
        // The view also reports the controlled selection it was given; only
        // a different range is the user's own click / drag.
        const next = toLineRange(range);
        const current = latest.current.line;
        if (next?.start === current?.start && next?.end === current?.end) {
          return;
        }
        userSelected.current = true;
        latest.current.onSelectLines(next);
      },
    }),
    [theme]
  );
  const selectedLines = useMemo<SelectedLineRange | null>(
    () => (line ? { start: line.start, end: line.end } : null),
    [line]
  );

  useScrollToLine(scrollRoot, line?.start, userSelected);

  return (
    <LazyFile file={file} options={options} selectedLines={selectedLines} />
  );
};

/** Client-only code view with a code-shaped skeleton while Shiki loads. */
export const CodeView = (props: CodeViewProps) => (
  <CodeThemeScope fallback={<CodeSkeleton lines={14} />}>
    <FileView {...props} />
  </CodeThemeScope>
);
