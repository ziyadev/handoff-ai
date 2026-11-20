import type {
  DiffLineAnnotation,
  FileDiffMetadata,
  SelectedLineRange,
} from "@pierre/diffs";
import { parseDiffFromFile } from "@pierre/diffs";
import type { FileDiffOptions } from "@pierre/diffs/react";
import { FileDiff } from "@pierre/diffs/react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type {
  DiffStyle,
  ThreadAnnotation,
} from "#/components/workspace/changes/changes-model.ts";
import { useDiffsTheme } from "#/components/workspace/code-theme.tsx";
import type { ChangedFile, DiffSide } from "#/lib/mock-workspace.ts";

// The @pierre/diffs part of the Changes tab, loaded lazily (Shiki + jsdiff
// stay out of the route chunk). One instance per changed file; the stacked
// layout, sticky headers and review state live in changes-tab.tsx.

/** First line of a change block, for `n` / `p`. */
export interface ChangeTarget {
  line: number;
  side: DiffSide;
}

/** Each run of consecutive +/− lines, in file order. */
const changeTargets = (diff: FileDiffMetadata): ChangeTarget[] => {
  const targets: ChangeTarget[] = [];
  for (const hunk of diff.hunks) {
    for (const block of hunk.hunkContent) {
      if (block.type !== "change") {
        continue;
      }
      targets.push(
        block.additions > 0
          ? {
              side: "additions",
              line:
                hunk.additionStart +
                (block.additionLineIndex - hunk.additionLineIndex),
            }
          : {
              side: "deletions",
              line:
                hunk.deletionStart +
                (block.deletionLineIndex - hunk.deletionLineIndex),
            }
      );
    }
  }
  return targets;
};

export interface DiffLineEvent {
  line: number;
  side: DiffSide;
}

export interface DiffFileHandlers {
  /** The `+` in the gutter (hover a line). */
  onComment: (event: DiffLineEvent) => void;
  /** Hover tracking, so `c` can comment on the line under the pointer. */
  onLineEnter: (event: DiffLineEvent) => void;
  /** Taps on a line's code (phones open the comment sheet). */
  onLineTap: (event: DiffLineEvent) => void;
  /** A line (or range) picked by clicking/dragging line numbers. */
  onSelect: (range: SelectedLineRange | null) => void;
}

interface DiffFileProps {
  annotations: DiffLineAnnotation<ThreadAnnotation>[];
  diffStyle: DiffStyle;
  file: ChangedFile;
  handlers: DiffFileHandlers;
  /** Reports the file's change blocks once parsed. */
  onTargets: (path: string, targets: ChangeTarget[]) => void;
  renderThread: (
    thread: ThreadAnnotation,
    anchor: { line: number; side: DiffSide }
  ) => ReactNode;
  selected: SelectedLineRange | null;
  /** Soft-wrap long lines (narrow columns) instead of scrolling sideways. */
  wrap: boolean;
}

export const DiffFile = ({
  annotations,
  diffStyle,
  file,
  handlers,
  onTargets,
  renderThread,
  selected,
  wrap,
}: DiffFileProps) => {
  const theme = useDiffsTheme();
  const fileDiff = useMemo(
    () =>
      parseDiffFromFile(
        file.status === "added"
          ? null
          : { name: file.path, contents: file.oldContents },
        file.status === "deleted"
          ? null
          : { name: file.path, contents: file.newContents }
      ),
    [file]
  );

  useEffect(() => {
    onTargets(file.path, changeTargets(fileDiff));
  }, [file.path, fileDiff, onTargets]);

  // Handlers change every render upstream; the options object must not, or
  // the diff re-renders. Read the latest through a ref.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const options = useMemo(
    (): FileDiffOptions<ThreadAnnotation, undefined> => ({
      ...theme,
      diffStyle,
      lineDiffType: "word-alt",
      diffIndicators: "bars",
      hunkSeparators: "line-info",
      overflow: wrap ? "wrap" : "scroll",
      disableFileHeader: true,
      lineHoverHighlight: "both",
      enableGutterUtility: true,
      enableLineSelection: true,
      onGutterUtilityClick: (range) => {
        handlersRef.current.onComment({
          line: range.end,
          side: range.endSide ?? range.side ?? "additions",
        });
      },
      onLineSelected: (range) => handlersRef.current.onSelect(range),
      onLineEnter: ({ lineNumber, annotationSide }) =>
        handlersRef.current.onLineEnter({
          line: lineNumber,
          side: annotationSide,
        }),
      onLineClick: ({ lineNumber, annotationSide }) =>
        handlersRef.current.onLineTap({
          line: lineNumber,
          side: annotationSide,
        }),
    }),
    [diffStyle, theme, wrap]
  );

  const renderAnnotation = useCallback(
    (annotation: DiffLineAnnotation<ThreadAnnotation>) =>
      renderThread(annotation.metadata, {
        line: annotation.lineNumber,
        side: annotation.side,
      }),
    [renderThread]
  );

  return (
    <FileDiff<ThreadAnnotation>
      disableWorkerPool
      fileDiff={fileDiff}
      lineAnnotations={annotations}
      options={options}
      renderAnnotation={renderAnnotation}
      selectedLines={selected}
    />
  );
};
