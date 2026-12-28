// The agent peek's URL contract (DESIGN.md 5.16, docs: ux-audit WP2). Any
// page shows an agent or a team beside itself by setting one search param on
// the current route:
//
//   ?peek=role:<role slug>     an agent (agent role)
//   ?peek=team:<team slug>     a team (orchestrator)
//
// The shell's peek host (components/team/peek/agent-peek-host.tsx) reads it,
// so a peek works on every page, survives a reload and back / forward, and
// can be linked to. Everything else only sets the param: link with
// `search={withPeek(target)}`, close with `search={withoutPeek}`.

export type PeekKind = "role" | "team";

export interface PeekTarget {
  kind: PeekKind;
  slug: string;
}

/** The search param's name. */
export const PEEK_PARAM = "peek";

/** Slugs the backend makes (teamModel.freeSlug): lowercase words and dashes. */
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/u;
const KINDS: ReadonlySet<string> = new Set<PeekKind>(["role", "team"]);

/** `{ kind, slug }` from a param value; null for anything malformed. */
export const parsePeek = (value: unknown): PeekTarget | null => {
  if (typeof value !== "string") {
    return null;
  }
  const split = value.indexOf(":");
  if (split <= 0) {
    return null;
  }
  const kind = value.slice(0, split);
  const slug = value.slice(split + 1).toLowerCase();
  if (!(KINDS.has(kind) && SLUG.test(slug))) {
    return null;
  }
  return { kind: kind as PeekKind, slug };
};

/** The param value for a target: `role:fixer`. */
export const formatPeek = ({ kind, slug }: PeekTarget): string =>
  `${kind}:${slug}`;

/**
 * `validateSearch` reader for `?peek=` (lib/search-params.ts): a well-formed
 * value, normalised; anything else reads as unset, so a mangled link still
 * opens the page without a peek.
 */
export const peekParam = (value: unknown): string | undefined => {
  const target = parsePeek(value);
  return target ? formatPeek(target) : undefined;
};

type Search = Record<string, unknown>;

/** Search updater that opens `target` over the current page. */
export const withPeek =
  (target: PeekTarget) =>
  <S extends Search>(prev: S): S & { peek: string } => ({
    ...prev,
    peek: formatPeek(target),
  });

/** Search updater that closes the peek and keeps every other param. */
export const withoutPeek = <S extends Search>(prev: S): Omit<S, "peek"> => {
  const { peek: _closed, ...rest } = prev;
  return rest;
};

/** Same agent or team. */
export const samePeek = (
  a: PeekTarget | null | undefined,
  b: PeekTarget | null | undefined
): boolean => Boolean(a && b && a.kind === b.kind && a.slug === b.slug);

/**
 * The next target in `order` from `current` (`J` / `K` while a peek is open),
 * wrapping at the ends. `current` missing from the list: the first (or last).
 */
export const stepPeek = (
  order: readonly PeekTarget[],
  current: PeekTarget | null,
  direction: 1 | -1
): PeekTarget | null => {
  if (order.length === 0) {
    return null;
  }
  const index = order.findIndex((item) => samePeek(item, current));
  if (index === -1) {
    return direction === 1 ? (order[0] ?? null) : (order.at(-1) ?? null);
  }
  const next = (index + direction + order.length) % order.length;
  return order[next] ?? null;
};
