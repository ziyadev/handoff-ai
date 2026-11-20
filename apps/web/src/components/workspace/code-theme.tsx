import type { BaseCodeOptions } from "@pierre/diffs";
import type {
  File as FileComponent,
  FileDiff as FileDiffComponent,
  MultiFileDiff as MultiFileDiffComponent,
} from "@pierre/diffs/react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useTheme } from "#/lib/theme.ts";

// Shared code theme for the Session Workspace (Changes and Files tabs).
// @pierre/diffs renders into a shadow root and highlights with Shiki, so:
// - it only renders on the client (`CodeThemeScope` waits for mount, then
//   suspends on the lazily loaded components below), which keeps Shiki out of
//   the SSR pass and the initial bundle;
// - `useDiffsTheme()` drives `themeType` from the app's real mode (the `dark`
//   class on <html>, which also covers dark-only presets), not the system;
// - `DIFFS_UNSAFE_CSS` maps the library's `--diffs-*` variables to the app
//   tokens. App custom properties inherit into the shadow root, so the code
//   view follows the active theme preset, accent and font without re-rendering.

/** Shiki themes for syntax tokens; backgrounds and diff colours come from app tokens. */
export const DIFFS_THEMES = { light: "pierre-light", dark: "pierre-dark" };

/**
 * Injected into every diff/file shadow root (`@layer unsafe`, after the
 * library's theme layer), so these win over the Shiki theme's colours.
 */
export const DIFFS_UNSAFE_CSS = `
:host {
  --diffs-light-bg: var(--background);
  --diffs-dark-bg: var(--background);
  --diffs-light: var(--foreground);
  --diffs-dark: var(--foreground);
  --diffs-addition-color-override: var(--green);
  --diffs-deletion-color-override: var(--red);
  --diffs-modified-color-override: var(--brand);
  --diffs-fg-number-override: var(--fg-4);
  --diffs-bg-separator-override: var(--sunken);
  --diffs-bg-buffer-override: var(--sunken);
  --diffs-font-family: var(--font-mono-face), ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --diffs-header-font-family: var(--font-sans-face), ui-sans-serif, system-ui, sans-serif;
  --diffs-font-size: 12px;
  --diffs-line-height: 20px;
  --diffs-annotation-bg: var(--background);
}
[data-separator] { color: var(--fg-3); }
/* Comment threads sit on the page background, never tinted by hover or selection. */
[data-line-annotation], [data-gutter-buffer=annotation] {
  --diffs-line-bg: var(--diffs-bg);
}
[data-utility-button] { border-radius: var(--radius-xs); }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb {
  background: var(--border-strong);
  background-clip: padding-box;
  border: 3px solid transparent;
  border-radius: 10px;
}
`;

/**
 * Centres a code line vertically without scrolling sideways: rows are wider
 * than the viewport, so a plain `scrollIntoView` also shifts the horizontally
 * scrolling `<code>` and slides the text under the sticky line numbers.
 */
export const scrollLineIntoView = (target: Element) => {
  const code = target.closest("code");
  const left = code?.scrollLeft ?? 0;
  target.scrollIntoView({ block: "center", inline: "nearest" });
  if (code) {
    code.scrollLeft = left;
  }
};

export type CodeThemeType = "light" | "dark";

/** The app's current mode (follows the `dark` class, re-renders on change). */
export const useCodeThemeType = (): CodeThemeType => useTheme().theme;

export type DiffsThemeOptions = Required<
  Pick<BaseCodeOptions, "theme" | "themeType" | "unsafeCSS">
>;

/**
 * Theme options to spread into any @pierre/diffs `options`
 * (`{ ...useDiffsTheme(), diffStyle: "split" }`). Stable per mode.
 */
export const useDiffsTheme = (): DiffsThemeOptions => {
  const themeType = useCodeThemeType();
  return useMemo(
    () => ({ theme: DIFFS_THEMES, themeType, unsafeCSS: DIFFS_UNSAFE_CSS }),
    [themeType]
  );
};

/** True after the first client render (false during SSR and hydration). */
export const useMounted = () => {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  return mounted;
};

// Lazily loaded @pierre/diffs React components (one shared chunk). Use them
// inside <CodeThemeScope>, which provides the Suspense boundary.
const loadReact = () => import("@pierre/diffs/react");

export const LazyFile = lazy(() =>
  loadReact().then((mod) => ({ default: mod.File }))
) as unknown as typeof FileComponent;

export const LazyFileDiff = lazy(() =>
  loadReact().then((mod) => ({ default: mod.FileDiff }))
) as unknown as typeof FileDiffComponent;

export const LazyMultiFileDiff = lazy(() =>
  loadReact().then((mod) => ({ default: mod.MultiFileDiff }))
) as unknown as typeof MultiFileDiffComponent;

const SKELETON_WIDTHS = ["w-2/5", "w-3/5", "w-1/2", "w-4/5", "w-1/3", "w-2/3"];

/** Shimmer rows shaped like code, shown while the highlighter loads. */
export const CodeSkeleton = ({
  className,
  lines = 6,
}: {
  className?: string;
  lines?: number;
}) => (
  <div aria-hidden="true" className={cn("flex flex-col gap-2 p-4", className)}>
    {Array.from({ length: lines }, (_, index) => (
      <Skeleton
        className={cn(
          "rounded-pill h-3",
          SKELETON_WIDTHS[index % SKELETON_WIDTHS.length]
        )}
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder rows
        key={index}
      />
    ))}
  </div>
);

interface CodeThemeScopeProps {
  children: ReactNode;
  className?: string;
  /** Shown during SSR/hydration and while the diff chunk loads. */
  fallback?: ReactNode;
}

/**
 * Client-only boundary for @pierre/diffs: renders `fallback` on the server and
 * until the lazy chunk resolves. Wrap every Lazy* component (or a lazily
 * imported module that uses @pierre/diffs directly) in it.
 */
export const CodeThemeScope = ({
  children,
  className,
  fallback = <CodeSkeleton />,
}: CodeThemeScopeProps) => {
  const mounted = useMounted();
  const themeType = useCodeThemeType();
  if (!mounted) {
    return <div className={className}>{fallback}</div>;
  }
  return (
    <div className={className} data-code-theme={themeType}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </div>
  );
};
