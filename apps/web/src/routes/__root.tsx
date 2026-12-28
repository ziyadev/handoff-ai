import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import type { ConvexQueryClient } from "@convex-dev/react-query";
import { TanStackDevtools } from "@tanstack/react-devtools";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  redirect,
  Scripts,
  useRouteContext,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { ConvexProvider } from "convex/react";
import type { ReactNode } from "react";
import { DesktopShell } from "#/components/desktop/desktop-shell.tsx";
import { DevAgentation } from "#/components/dev-agentation.tsx";
import { RootErrorPage } from "#/components/public/error-page.tsx";
import { NotFoundPage } from "#/components/public/not-found-page.tsx";
import { Toaster } from "#/components/ui/sonner.tsx";
import { TooltipProvider } from "#/components/ui/tooltip.tsx";
import TanStackQueryDevtools from "#/integrations/tanstack-query/devtools.tsx";
import { appearanceInitScript } from "#/lib/appearance.ts";
import { authClient } from "#/lib/auth-client.ts";
import { getAuthToken } from "#/lib/auth-functions.ts";
import { DESKTOP_HIDDEN_PATHS, IS_DESKTOP } from "#/lib/desktop.ts";
import { desktopInitScript } from "#/lib/desktop-shell.ts";
import { PUBLIC_PAGES, seo } from "#/lib/seo.ts";
import { IS_STATIC_SITE, publicFile } from "#/lib/static-site.ts";
import appCss from "#/styles.css?url";

interface RouterContext {
  convexQueryClient: ConvexQueryClient;
  queryClient: QueryClient;
}

interface RootAuthContext {
  isAuthenticated: boolean;
  /** Server render time, so relative times hydrate as they were rendered. */
  renderedAt: number;
  token: string | undefined;
}

// Client-only (never set on the server, so requests never share it): the auth
// state resolved for this page load. See the root beforeLoad below.
let clientAuth: RootAuthContext | undefined;

export const Route = createRootRouteWithContext<RouterContext>()({
  head: ({ matches }: { matches: readonly { _notFound?: boolean }[] }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      ...seo(),
      // Unknown URLs render the root notFoundComponent. The router flags the
      // not-found boundary match (`_notFound`) before head() runs, so the 404
      // gets its own title and noindex in SSR and on the client (HTTP status
      // is already 404).
      ...(matches.some((match) => match._notFound)
        ? seo(PUBLIC_PAGES.notFound)
        : []),
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: publicFile("/favicon.svg"), type: "image/svg+xml" },
      { rel: "icon", href: publicFile("/favicon.ico"), sizes: "48x48" },
      { rel: "apple-touch-icon", href: publicFile("/apple-touch-icon.png") },
      // The manifest opens the app, which a static export doesn't have.
      ...(IS_STATIC_SITE
        ? []
        : [{ rel: "manifest", href: publicFile("/site.webmanifest") }]),
    ],
    // Applies the cached theme preset, mode, radius, accent and density
    // before first paint (no flash). See lib/appearance.ts.
    // Desktop app: marks <html data-desktop> (desktop.css) and sets its
    // fixed zoom level before first paint.
    scripts: [
      { children: appearanceInitScript },
      ...(IS_DESKTOP ? [{ children: desktopInitScript }] : []),
    ],
  }),
  // Per the Convex Better Auth TanStack Start guide: read the session token on
  // the server, use it for SSR Convex queries, and expose auth state to every
  // route's beforeLoad (see lib/auth-guard.ts).
  //
  // On the client the result is resolved once per page load and reused:
  // re-running the server function on every navigation/preload added a full
  // server + Convex round trip (~400ms) before each page could render. After
  // the first load ConvexBetterAuthProvider owns the token (it refreshes it
  // itself), and every auth transition (sign-in, sign-out, account deletion)
  // does a full page load, which resets this cache.
  beforeLoad: async ({ context, location }): Promise<RootAuthContext> => {
    // The desktop app is the app, not the website: /team (the website's
    // team page) is the app's Team page there.
    if (IS_DESKTOP && location.pathname === "/team") {
      throw redirect({ to: "/teams" });
    }
    if (IS_DESKTOP && DESKTOP_HIDDEN_PATHS.has(location.pathname)) {
      throw redirect({ to: "/" });
    }
    if (clientAuth) {
      return clientAuth;
    }
    const token = IS_STATIC_SITE ? undefined : await getAuthToken();
    // serverHttpClient only exists during SSR.
    if (token) {
      context.convexQueryClient.serverHttpClient?.setAuth(token);
    }
    const auth: RootAuthContext = {
      isAuthenticated: Boolean(token),
      token,
      renderedAt: Date.now(),
    };
    if (typeof document !== "undefined") {
      clientAuth = auth;
    }
    return auth;
  },
  shellComponent: RootDocument,
  component: RootComponent,
  notFoundComponent: NotFoundPage,
  errorComponent: RootErrorPage,
});

function RootComponent() {
  const context = useRouteContext({ from: Route.id });
  // Hydration reuses the SSR beforeLoad result without re-running it; seed the
  // client cache from it so the first client navigation is instant too.
  if (typeof document !== "undefined" && !clientAuth) {
    clientAuth = {
      isAuthenticated: context.isAuthenticated,
      renderedAt: context.renderedAt,
      token: context.token,
    };
  }
  if (IS_STATIC_SITE) {
    // No sign-in, so no auth provider. The client never opens a connection
    // here: shared parts such as the theme button only expect it to exist.
    return (
      <ConvexProvider client={context.convexQueryClient.convexClient}>
        <Outlet />
      </ConvexProvider>
    );
  }
  return (
    <ConvexBetterAuthProvider
      authClient={authClient}
      client={context.convexQueryClient.convexClient}
      initialToken={context.token}
    >
      <Outlet />
    </ConvexBetterAuthProvider>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    // The theme script toggles `class="dark"` before hydration.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* The theme preset's `--app-bg`: the init script and
            lib/appearance.ts update it to the active theme and mode. */}
        <meta content="#fbfaf8" name="theme-color" suppressHydrationWarning />
        <HeadContent />
      </head>
      <body>
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster position="bottom-right" />
        {IS_DESKTOP ? <DesktopShell /> : null}
        <DevAgentation />
        <TanStackDevtools
          config={{ position: "bottom-right" }}
          plugins={[
            {
              name: "TanStack Router",
              render: <TanStackRouterDevtoolsPanel />,
            },
            TanStackQueryDevtools,
          ]}
        />
        <Scripts />
      </body>
    </html>
  );
}
