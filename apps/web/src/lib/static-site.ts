/**
 * The public pages exported as plain files (`scripts/export-site.ts`), for a
 * host without a server. Nobody can sign in there, so the site leads to the
 * download instead.
 */
export const IS_STATIC_SITE = import.meta.env.VITE_STATIC_SITE === "1";

const BASE = import.meta.env.BASE_URL.replace(/\/+$/u, "");

/** URL of a file in `public/`, also when the site lives under a sub-path. */
export const publicFile = (path: `/${string}`): string => `${BASE}${path}`;
