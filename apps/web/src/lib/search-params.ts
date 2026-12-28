// Typed readers for a route's `validateSearch`. Search validation runs in the
// first bundle of every page, so this stays a few lines instead of a schema
// library. A missing or malformed param reads as unset: a mangled link still
// opens the page.

type Reader<T> = (value: unknown) => T | undefined;

type Shape = Record<string, Reader<unknown>>;

type SearchOf<S extends Shape> = {
  [K in keyof S]?: S[K] extends Reader<infer T> ? T : never;
};

/** A non-empty string. The router parses `?id=12` as a number; keep it as text. */
export const textParam: Reader<string> = (value) => {
  if (typeof value === "number") {
    return String(value);
  }
  return typeof value === "string" && value !== "" ? value : undefined;
};

/** `?new=true` or `?new=false`. */
export const flagParam: Reader<boolean> = (value) =>
  typeof value === "boolean" ? value : undefined;

/** A positive whole number (`?v=2`). */
export const numberParam: Reader<number> = (value) => {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isInteger(number) && number > 0
    ? number
    : undefined;
};

/** One of `options`. */
export const choiceParam =
  <const T extends string>(options: readonly T[]): Reader<T> =>
  (value) =>
    options.find((option) => option === value);

/**
 * Builds a `validateSearch` that keeps only the params in `shape`.
 *
 * ```ts
 * validateSearch: searchParams({ role: textParam, new: flagParam }),
 * ```
 */
export const searchParams =
  <const S extends Shape>(shape: S) =>
  (search: Record<string, unknown>): SearchOf<S> => {
    const result: Record<string, unknown> = {};
    for (const [key, read] of Object.entries(shape)) {
      const value = read(search[key]);
      if (value !== undefined) {
        result[key] = value;
      }
    }
    return result as SearchOf<S>;
  };
