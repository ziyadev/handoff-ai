import type { FileDiffOptions } from "@pierre/diffs/react";
import { lazy, Suspense, useMemo } from "react";
import { CodeSkeleton } from "#/components/files/code-preview.tsx";
import { useTheme } from "#/lib/theme.ts";

// One change to an agent file, before → after, as a unified diff: the
// @pierre/diffs viewer the file preview uses, loaded on first open and
// mapped onto the app's tokens the same way (code-preview.tsx).

const THEMES = { light: "pierre-light", dark: "pierre-dark" };

const UNSAFE_CSS = `
:host {
  --diffs-light-bg: var(--sunken);
  --diffs-dark-bg: var(--sunken);
  --diffs-light: var(--foreground);
  --diffs-dark: var(--foreground);
  --diffs-fg-number-override: var(--fg-4);
  --diffs-font-family: var(--font-mono-face), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --diffs-font-size: 12px;
  --diffs-line-height: 19px;
}
`;

const LazyDiff = lazy(() =>
  import("@pierre/diffs/react").then((module) => ({
    default: module.MultiFileDiff,
  }))
);

interface FileChangeDiffProps {
  after: string;
  before: string;
  /** The change's id: keys the highlight cache. */
  id: string;
  /** The file's path ("AGENT.md", "skills/x/SKILL.md"): picks the language. */
  path: string;
}

export const FileChangeDiff = ({
  after,
  before,
  id,
  path,
}: FileChangeDiffProps) => {
  const { theme } = useTheme();
  const name = path.split("/").at(-1) ?? path;
  const oldFile = useMemo(
    () => ({
      name,
      contents: before,
      cacheKey: `${id}:before`,
    }),
    [before, id, name]
  );
  const newFile = useMemo(
    () => ({
      name,
      contents: after,
      cacheKey: `${id}:after`,
    }),
    [after, id, name]
  );
  const options = useMemo<FileDiffOptions<unknown, unknown>>(
    () => ({
      diffStyle: "unified",
      disableFileHeader: true,
      overflow: "wrap",
      theme: THEMES,
      themeType: theme,
      unsafeCSS: UNSAFE_CSS,
    }),
    [theme]
  );
  return (
    <div
      className="bg-sunken max-h-80 overflow-y-auto rounded-lg border py-1"
      data-selectable
    >
      <Suspense fallback={<CodeSkeleton className="p-3" />}>
        <LazyDiff newFile={newFile} oldFile={oldFile} options={options} />
      </Suspense>
    </div>
  );
};
