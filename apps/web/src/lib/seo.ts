import { env } from "@handoff/env/web-client";

export const SITE_NAME = "Handoff AI";
export const SITE_TAGLINE = "Hand off the work. Keep the thread.";
export const HOME_TITLE = `${SITE_NAME} — ${SITE_TAGLINE}`;
export const DEFAULT_DESCRIPTION =
  "Handoff AI is the workspace where you hand work to AI agents, review what comes back, and keep every thread in one place.";
export const DEFAULT_IMAGE = "/og-image.png";

/** Public origin without a trailing slash. */
export const siteUrl = env.VITE_SITE_URL.replace(/\/+$/u, "");

/** Absolute URL for a site path (or pass-through for absolute URLs). */
export const absoluteUrl = (path: string): string => {
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  return `${siteUrl}${path.startsWith("/") ? path : `/${path}`}`;
};

interface SeoInput {
  description?: string;
  image?: string;
  noindex?: boolean;
  /** Page title. "Inbox" becomes "Inbox · Handoff AI". Omit for the home title. */
  title?: string;
}

/**
 * Returns a TanStack `head().meta` array: title, description, Open Graph,
 * Twitter card, and an optional robots noindex. Later routes override
 * earlier ones by name/property, so a child route's `seo()` replaces the root defaults.
 */
export const seo = ({ title, description, image, noindex }: SeoInput = {}) => {
  const fullTitle = title ? `${title} · ${SITE_NAME}` : HOME_TITLE;
  const desc = description ?? DEFAULT_DESCRIPTION;
  const img = absoluteUrl(image ?? DEFAULT_IMAGE);
  return [
    { title: fullTitle },
    { name: "description", content: desc },
    { property: "og:site_name", content: SITE_NAME },
    { property: "og:type", content: "website" },
    { property: "og:title", content: fullTitle },
    { property: "og:description", content: desc },
    { property: "og:image", content: img },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: fullTitle },
    { name: "twitter:description", content: desc },
    { name: "twitter:image", content: img },
    ...(noindex ? [{ name: "robots", content: "noindex, nofollow" }] : []),
  ];
};

/** Canonical link entry for a site path. */
export const canonicalLink = (path: string) => ({
  rel: "canonical",
  href: absoluteUrl(path),
});
