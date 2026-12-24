import { env } from "@handoff/env/web-client";
import { IS_STATIC_SITE } from "#/lib/static-site.ts";

export const SITE_NAME = "Handoff AI";
export const SITE_TAGLINE = "Hand off the work. Keep the thread.";
export const HOME_TITLE = `${SITE_NAME} — ${SITE_TAGLINE}`;
export const DEFAULT_DESCRIPTION =
  "Hand work to a team of AI coding agents. An orchestrator plans each thread, agents work in sandboxes and open pull requests, and you see what every thread costs.";

/** The social card. Width/height are emitted as og:image:width/height. */
export const OG_IMAGE = {
  path: "/og-image.png",
  width: 1200,
  height: 630,
  alt: "Handoff AI: Hand off the work. Keep the thread. A threads board column with two cards and a live cost bar.",
} as const;

/** Public origin without a trailing slash. */
export const siteUrl = env.VITE_SITE_URL.replace(/\/+$/u, "");

/** Host of siteUrl, e.g. "localhost:4000" or the production host. */
export const siteHost = new URL(siteUrl).host;

/** Absolute URL for a site path (or pass-through for absolute URLs). */
export const absoluteUrl = (path: string): string => {
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  return `${siteUrl}${path.startsWith("/") ? path : `/${path}`}`;
};

export interface SeoInput {
  description?: string;
  /** Site path or absolute URL. Defaults to OG_IMAGE.path. */
  image?: string;
  /** Defaults to OG_IMAGE.alt when image is the default. */
  imageAlt?: string;
  noindex?: boolean;
  /** Site path of the page; adds og:url (skipped for noindex pages). */
  path?: string;
  /** "Inbox" becomes "Inbox · Handoff AI". Omit for HOME_TITLE. */
  title?: string;
}

type MetaDescriptor = Record<string, string>;

/**
 * Returns a TanStack `head().meta` array: title, description, Open Graph,
 * Twitter card, og:url when `path` is given, and an optional robots noindex.
 * Later routes override earlier ones by name/property, so a child route's
 * `seo()` replaces the root defaults.
 */
export const seo = ({
  title,
  description,
  image,
  imageAlt,
  noindex,
  path,
}: SeoInput = {}): MetaDescriptor[] => {
  const fullTitle = title ? `${title} · ${SITE_NAME}` : HOME_TITLE;
  const desc = description ?? DEFAULT_DESCRIPTION;
  const usesDefaultImage = image === undefined;
  const img = absoluteUrl(image ?? OG_IMAGE.path);
  const alt = imageAlt ?? (usesDefaultImage ? OG_IMAGE.alt : undefined);
  const meta: MetaDescriptor[] = [
    { title: fullTitle },
    { name: "description", content: desc },
    { property: "og:site_name", content: SITE_NAME },
    { property: "og:type", content: "website" },
    { property: "og:title", content: fullTitle },
    { property: "og:description", content: desc },
    { property: "og:image", content: img },
  ];
  if (usesDefaultImage) {
    meta.push(
      { property: "og:image:width", content: String(OG_IMAGE.width) },
      { property: "og:image:height", content: String(OG_IMAGE.height) }
    );
  }
  if (alt) {
    meta.push({ property: "og:image:alt", content: alt });
  }
  if (path !== undefined && !noindex) {
    meta.push({ property: "og:url", content: absoluteUrl(path) });
  }
  meta.push(
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: fullTitle },
    { name: "twitter:description", content: desc },
    { name: "twitter:image", content: img }
  );
  if (alt) {
    meta.push({ name: "twitter:image:alt", content: alt });
  }
  if (noindex) {
    meta.push({ name: "robots", content: "noindex, nofollow" });
  }
  return meta;
};

/** Canonical link entry for a site path. */
export const canonicalLink = (path: string) => ({
  rel: "canonical" as const,
  href: absoluteUrl(path),
});

/** head() result for a public page: seo meta + canonical (omitted when noindex). */
export const pageHead = (input: SeoInput & { path: string }) => ({
  meta: seo(input),
  links: input.noindex ? [] : [canonicalLink(input.path)],
});

/** Every public page's copy in one table. */
export const PUBLIC_PAGES = {
  home: { path: "/", description: DEFAULT_DESCRIPTION },
  features: {
    path: "/features",
    title: "Features",
    description:
      "Plans, agents, a live board, signals, budgets, approvals and memory: everything Handoff does with the work you hand it.",
  },
  howItWorks: {
    path: "/how-it-works",
    title: "How it works",
    description:
      "From one sentence to a pull request: how Handoff plans a job, runs coding agents in sandboxes and brings the result back.",
  },
  team: {
    path: "/team",
    title: "Meet the team",
    description:
      "Twenty-four hand-painted agents, from Investigator to Night shift, and how to add your own.",
  },
  download: {
    path: "/download",
    title: "Download",
    description:
      "Download Handoff for macOS, Windows and Linux. It runs on your computer, with the subscription you already have.",
  },
  brand: {
    path: "/brand",
    title: "Brand",
    description:
      "The Handoff logo, colours, type and painted characters, with files to download and rules for using them.",
  },
  changelog: {
    path: "/changelog",
    title: "Changelog",
    description: "What's new in Handoff.",
  },
  security: {
    path: "/security",
    title: "Security",
    description:
      "Where your code runs, what agents may touch, and how Handoff keeps secrets away from them.",
  },
  signIn: {
    path: "/sign-in",
    title: "Sign in",
    description: "Sign in to your Handoff AI workspace.",
  },
  signUp: {
    path: "/sign-up",
    title: "Create your account",
    description:
      "Create a Handoff AI workspace and hand your first thread to an AI coding agent.",
  },
  forgotPassword: {
    path: "/forgot-password",
    title: "Reset password",
    description: "Get a link to reset your Handoff AI password.",
    noindex: true,
  },
  resetPassword: {
    path: "/reset-password",
    title: "Choose a new password",
    description: "Set a new password for your Handoff AI account.",
    noindex: true,
  },
  verifyEmail: {
    path: "/verify-email",
    title: "Verify email",
    description: "Confirm your email address to finish setting up Handoff AI.",
    noindex: true,
  },
  invite: {
    path: "/invite",
    title: "Workspace invitation",
    description: "Accept an invitation to a Handoff AI workspace.",
    noindex: true,
  },
  privacy: {
    path: "/privacy",
    title: "Privacy policy",
    description: "How Handoff AI collects, uses and protects your data. Draft.",
    noindex: true,
  },
  terms: {
    path: "/terms",
    title: "Terms of service",
    description: "The terms for using Handoff AI. Draft.",
    noindex: true,
  },
  notFound: {
    path: "/404",
    title: "Page not found",
    description: "This page doesn't exist.",
    noindex: true,
  },
} as const satisfies Record<string, SeoInput & { path: string }>;

/** Pages that need a server, so a static export leaves them out. */
const ACCOUNT_PATHS: ReadonlySet<string> = new Set([
  PUBLIC_PAGES.signIn.path,
  PUBLIC_PAGES.signUp.path,
]);

/** Indexable public paths, for the sitemap. */
export const INDEXABLE_PATHS: readonly string[] = Object.values(PUBLIC_PAGES)
  .flatMap((page) => ("noindex" in page && page.noindex ? [] : [page.path]))
  .filter((path) => !(IS_STATIC_SITE && ACCOUNT_PATHS.has(path)));
