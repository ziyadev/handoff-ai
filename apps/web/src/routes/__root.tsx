import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import type { ConvexQueryClient } from "@convex-dev/react-query";
import { TanStackDevtools } from "@tanstack/react-devtools";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
  useRouteContext,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import type { ReactNode } from "react";
import { Toaster } from "#/components/ui/sonner.tsx";
import { TooltipProvider } from "#/components/ui/tooltip.tsx";
import TanStackQueryDevtools from "#/integrations/tanstack-query/devtools.tsx";
import { appearanceInitScript } from "#/lib/appearance.ts";
import { authClient } from "#/lib/auth-client.ts";
import { getAuthToken } from "#/lib/auth-functions.ts";
import { seo } from "#/lib/seo.ts";
import { themeInitScript } from "#/lib/theme.ts";
import appCss from "#/styles.css?url";

interface RouterContext {
  convexQueryClient: ConvexQueryClient;
  queryClient: QueryClient;
}

interface RootAuthContext {
  isAuthenticated: boolean;
  token: string | undefined;
}

// Client-only (never set on the server, so requests never share it): the auth
// state resolved for this page load. See the root beforeLoad below.
let clientAuth: RootAuthContext | undefined;

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      ...seo(),
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
    // Applies the stored/system theme and appearance (accent, density) before
    // first paint (no flash).
    scripts: [
      { children: themeInitScript },
      { children: appearanceInitScript },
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
  beforeLoad: async ({ context }) => {
    if (clientAuth) {
      return clientAuth;
    }
    const token = await getAuthToken();
    // serverHttpClient only exists during SSR.
    if (token) {
      context.convexQueryClient.serverHttpClient?.setAuth(token);
    }
    const auth: RootAuthContext = { isAuthenticated: Boolean(token), token };
    if (typeof document !== "undefined") {
      clientAuth = auth;
    }
    return auth;
  },
  component: RootComponent,
});

function RootComponent() {
  const context = useRouteContext({ from: Route.id });
  // Hydration reuses the SSR beforeLoad result without re-running it; seed the
  // client cache from it so the first client navigation is instant too.
  if (typeof document !== "undefined" && !clientAuth) {
    clientAuth = {
      isAuthenticated: context.isAuthenticated,
      token: context.token,
    };
  }
  return (
    <ConvexBetterAuthProvider
      authClient={authClient}
      client={context.convexQueryClient.convexClient}
      initialToken={context.token}
    >
      <RootDocument>
        <Outlet />
      </RootDocument>
    </ConvexBetterAuthProvider>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    // The theme script toggles `class="dark"` before hydration.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* DESIGN.md `bg` token (light / dark). Rendered here, not via head():
            the router dedupes metas by name, which would drop one of the two. */}
        <meta
          content="#fbfaf8"
          media="(prefers-color-scheme: light)"
          name="theme-color"
        />
        <meta
          content="#1a1a19"
          media="(prefers-color-scheme: dark)"
          name="theme-color"
        />
        <HeadContent />
      </head>
      <body>
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster position="bottom-right" />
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
