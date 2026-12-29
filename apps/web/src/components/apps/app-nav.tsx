import type {
  AppPage,
  Scalar,
  SpecApp,
} from "@handoff/backend/convex/appModel";
import { pageTrail } from "@handoff/backend/convex/appModel";
import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "#/components/ui/icon.tsx";
import { glyphOf } from "./app-icon.tsx";

// An app's pages as places: nested under each other (a sidebar with
// sections and sub-pages, tabs with sub-tabs), detail pages reached from a
// row with the record they show kept in the link (a reload or a shared
// link opens the same record), breadcrumbs and a back button.

const HASH_PAGE = "p";
const HASH_MARK = /^#/u;

interface Place {
  page: string;
  params: Record<string, Scalar>;
}

/** The place a link's hash names (#p=order&order_id=…), if a page of the app. */
export const placeOfHash = (app: SpecApp, hash: string): Place | null => {
  const search = new URLSearchParams(hash.replace(HASH_MARK, ""));
  const pageId = search.get(HASH_PAGE);
  const page = app.pages.find((each) => each.id === pageId);
  if (!page) {
    return null;
  }
  const params: Record<string, Scalar> = {};
  if (page.param) {
    const raw = search.get(page.param);
    if (raw !== null) {
      params[page.param] = raw;
    }
  }
  return { page: page.id, params };
};

/** The hash for a place: its page and the record it shows. */
export const hashOfPlace = (
  app: SpecApp,
  page: string,
  state: Record<string, Scalar>
): string => {
  const search = new URLSearchParams({ [HASH_PAGE]: page });
  const param = app.pages.find((each) => each.id === page)?.param;
  const value = param ? state[param] : undefined;
  if (param && value !== undefined && value !== null && value !== "") {
    search.set(param, String(value));
  }
  return `#${search.toString()}`;
};

export interface AppNav {
  back: () => void;
  /** Whether back goes anywhere (a page before, or a parent). */
  canGoBack: boolean;
  go: (page: string, set?: Record<string, Scalar>) => void;
  page: string;
}

/**
 * The page shown and how it changes. `linked`: the place is kept in the
 * window's hash (one app on the page), so reload and browser back work.
 */
export const useAppNav = ({
  app,
  initialPage,
  linked,
  setStates,
  state,
}: {
  app: SpecApp;
  initialPage: string | undefined;
  linked: boolean;
  setStates: (values: Record<string, Scalar>) => void;
  state: Record<string, Scalar>;
}): AppNav => {
  const firstPage = app.pages.find((each) => !each.hidden) ?? app.pages[0];
  const [page, setPage] = useState(() =>
    initialPage && app.pages.some((each) => each.id === initialPage)
      ? initialPage
      : (firstPage?.id ?? "")
  );
  const stack = useRef<Place[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Open where the link says (a reload, a shared link), and follow the
  // browser's back and forward.
  useEffect(() => {
    if (!linked) {
      return;
    }
    const apply = () => {
      const place = placeOfHash(app, window.location.hash);
      if (place) {
        setStates(place.params);
        setPage(place.page);
      }
    };
    apply();
    window.addEventListener("popstate", apply);
    return () => window.removeEventListener("popstate", apply);
  }, [app, linked, setStates]);

  const go = useCallback(
    (next: string, set: Record<string, Scalar> = {}) => {
      stack.current = [
        ...stack.current,
        { page, params: paramsOf(app, page, stateRef.current) },
      ].slice(-50);
      setStates(set);
      setPage(next);
      if (linked) {
        window.history.pushState(
          null,
          "",
          hashOfPlace(app, next, { ...stateRef.current, ...set })
        );
      }
    },
    [app, linked, page, setStates]
  );

  const back = useCallback(() => {
    const previous = stack.current.at(-1);
    if (previous) {
      stack.current = stack.current.slice(0, -1);
      setStates(previous.params);
      setPage(previous.page);
      if (linked) {
        window.history.replaceState(
          null,
          "",
          hashOfPlace(app, previous.page, {
            ...stateRef.current,
            ...previous.params,
          })
        );
      }
      return;
    }
    const parent = app.pages.find((each) => each.id === page)?.parent;
    if (parent) {
      setPage(parent);
      if (linked) {
        window.history.replaceState(
          null,
          "",
          hashOfPlace(app, parent, stateRef.current)
        );
      }
    }
  }, [app, linked, page, setStates]);

  const parent = app.pages.find((each) => each.id === page)?.parent;
  return {
    back,
    canGoBack: stack.current.length > 0 || parent !== undefined,
    go,
    page,
  };
};

const paramsOf = (
  app: SpecApp,
  page: string,
  state: Record<string, Scalar>
): Record<string, Scalar> => {
  const param = app.pages.find((each) => each.id === page)?.param;
  return param ? { [param]: state[param] ?? null } : {};
};

// ---- Navigation -----------------------------------------------------------------------------

interface NavItem {
  depth: number;
  page: AppPage;
}

interface NavSection {
  items: NavItem[];
  label: string | undefined;
}

/** The pages listed in the navigation, by section, each sub-page after its parent. */
export const navSections = (pages: readonly AppPage[]): NavSection[] => {
  const shown = pages.filter((each) => !each.hidden);
  const ids = new Set(shown.map((each) => each.id));
  const childrenOf = (id: string) => shown.filter((each) => each.parent === id);
  const sections: NavSection[] = [];
  // A section per run of pages: a labelled one is joined by its later
  // pages; unlabelled pages stay where they are written (Settings last).
  const sectionFor = (label: string | undefined) => {
    const found =
      label === undefined
        ? undefined
        : sections.find((each) => each.label === label);
    const last = sections.at(-1);
    if (found) {
      return found;
    }
    if (last && last.label === undefined && label === undefined) {
      return last;
    }
    const made: NavSection = { label, items: [] };
    sections.push(made);
    return made;
  };
  const add = (section: NavSection, page: AppPage, depth: number) => {
    section.items.push({ page, depth });
    for (const child of childrenOf(page.id)) {
      add(section, child, depth + 1);
    }
  };
  for (const page of shown) {
    const top = page.parent === undefined || !ids.has(page.parent);
    if (top) {
      add(sectionFor(page.group), page, 0);
    }
  }
  return sections;
};

const NavButton = ({
  active,
  depth,
  layout,
  on,
  onPage,
  page,
}: {
  active: boolean;
  depth: number;
  layout: "tabs" | "sidebar";
  on: boolean;
  onPage: (page: string) => void;
  page: AppPage;
}) => {
  const onClick = useCallback(() => onPage(page.id), [onPage, page.id]);
  const sidebar = layout === "sidebar";
  return (
    <button
      aria-current={on ? "page" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-2 rounded-md text-sm font-medium transition-colors [&_svg]:size-3.5",
        sidebar ? "h-8 px-2.5" : "h-7 px-3",
        sidebar && depth > 0 ? "@3xl:ms-4 @3xl:h-7 @3xl:text-[13px]" : null,
        on && sidebar ? "bg-brand-soft text-brand" : null,
        on && !sidebar ? "bg-card text-foreground shadow-sm" : null,
        !on && active ? "text-foreground" : null,
        on || active
          ? null
          : "text-fg-2 hover:bg-surface-2 hover:text-foreground"
      )}
      onClick={onClick}
      type="button"
    >
      {page.icon && depth === 0 ? <Icon icon={glyphOf(page.icon)} /> : null}
      {page.title}
    </button>
  );
};

/** The app's navigation: tabs (sub-pages as a second row) or a sidebar with sections. */
export const PageNav = ({
  app,
  current,
  label,
  layout,
  onPage,
}: {
  app: SpecApp;
  current: string;
  label: string;
  layout: "tabs" | "sidebar";
  onPage: (page: string) => void;
}) => {
  const trail = pageTrail(app, current).map((each) => each.id);
  const sections = navSections(app.pages);
  if (layout === "sidebar") {
    return (
      <nav
        aria-label={label}
        className="flex flex-row gap-1 overflow-x-auto @3xl:w-52 @3xl:shrink-0 @3xl:flex-col @3xl:gap-0.5"
      >
        {sections.map((section) => (
          <Fragment key={section.label ?? section.items[0]?.page.id}>
            {section.label ? (
              <span className="text-fg-3 hidden px-2.5 pt-3 pb-1 text-[11px] font-semibold tracking-wide uppercase @3xl:block">
                {section.label}
              </span>
            ) : null}
            {section.items.map((item) => (
              <NavButton
                active={trail.includes(item.page.id)}
                depth={item.depth}
                key={item.page.id}
                layout={layout}
                on={item.page.id === current}
                onPage={onPage}
                page={item.page}
              />
            ))}
          </Fragment>
        ))}
      </nav>
    );
  }
  const tops = sections.flatMap((section) =>
    section.items.filter((item) => item.depth === 0)
  );
  const openTop = tops.find((item) => trail.includes(item.page.id));
  const subs = openTop
    ? sections
        .flatMap((section) => section.items)
        .filter((item) => item.page.parent === openTop.page.id)
    : [];
  return (
    <div className="flex flex-col gap-2">
      <nav
        aria-label={label}
        className="bg-surface-3 flex w-fit flex-row gap-1 overflow-x-auto rounded-lg p-0.5"
      >
        {tops.map((item) => (
          <NavButton
            active={trail.includes(item.page.id)}
            depth={0}
            key={item.page.id}
            layout={layout}
            on={item.page.id === current || trail.includes(item.page.id)}
            onPage={onPage}
            page={item.page}
          />
        ))}
      </nav>
      {subs.length > 0 && openTop ? (
        <nav
          aria-label={openTop.page.title}
          className="flex flex-row gap-1 overflow-x-auto"
        >
          {[openTop, ...subs].map((item) => (
            <NavButton
              active={false}
              depth={1}
              key={item.page.id}
              layout="sidebar"
              on={item.page.id === current}
              onPage={onPage}
              page={item.page}
            />
          ))}
        </nav>
      ) : null}
    </div>
  );
};

const Crumb = ({
  onPage,
  page,
}: {
  onPage: (page: string) => void;
  page: AppPage;
}) => {
  const onClick = useCallback(() => onPage(page.id), [onPage, page.id]);
  return (
    <button
      className="text-fg-2 hover:text-foreground truncate"
      onClick={onClick}
      type="button"
    >
      {page.title}
    </button>
  );
};

/** Where a sub-page or detail page sits, with back; its own title from the data. */
export const PageTrail = ({
  app,
  backLabel,
  current,
  heading,
  label,
  nav,
}: {
  app: SpecApp;
  backLabel: string;
  current: string;
  heading: string;
  label: string;
  nav: AppNav;
}) => {
  const trail = pageTrail(app, current);
  const [page] = trail;
  const onCrumb = useCallback((id: string) => nav.go(id), [nav]);
  if (!page || (trail.length < 2 && !page.hidden)) {
    return null;
  }
  const ancestors = trail.slice(1).reverse();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <nav
        aria-label={label}
        className="flex min-w-0 items-center gap-1.5 text-sm"
      >
        {nav.canGoBack ? (
          <button
            aria-label={backLabel}
            className="text-fg-2 hover:bg-surface-2 hover:text-foreground -ms-1 grid size-7 shrink-0 place-items-center rounded-md [&_svg]:size-4 rtl:[&_svg]:rotate-180"
            onClick={nav.back}
            type="button"
          >
            <Icon icon={ArrowLeft01Icon} />
          </button>
        ) : null}
        {ancestors.map((each) => (
          <Fragment key={each.id}>
            <Crumb onPage={onCrumb} page={each} />
            <span
              aria-hidden="true"
              className="text-fg-4 [&_svg]:size-3 rtl:[&_svg]:rotate-180"
            >
              <Icon icon={ArrowRight01Icon} />
            </span>
          </Fragment>
        ))}
        <span aria-current="page" className="truncate font-medium">
          {heading}
        </span>
      </nav>
    </div>
  );
};
