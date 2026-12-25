import { convexClient } from "@convex-dev/better-auth/client/plugins";
import { ac, roles } from "@handoff/backend/convex/permissions";
import { organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { clearComposerDrafts } from "#/lib/composer-draft.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";

/**
 * Where signing out lands. On the desktop app plain /sign-in would sign this
 * computer's account straight back in, so it asks first.
 */
const SIGNED_OUT_PATH = IS_DESKTOP ? "/sign-in?signedOut=true" : "/sign-in";

// Same-origin client: requests go to /api/auth/* on the web app, which proxies
// them to Convex (routes/api/auth/$.ts). No crossDomain plugin with Start.
// organizationClient: workspaces (Better Auth organizations) with the shared
// access control from packages/backend/convex/permissions.ts. Reads go through
// reactive Convex queries (lib/workspace.ts); writes through these endpoints.
export const authClient = createAuthClient({
  plugins: [
    convexClient(),
    organizationClient({ ac, roles, dynamicAccessControl: { enabled: true } }),
  ],
});

/**
 * Signs out and reloads the page. The reload is the documented recommendation:
 * `expectAuth` only applies before the first authentication, so a full reload
 * resets the Convex client cleanly. Use this from the user menu.
 */
export const signOut = async (redirectTo = SIGNED_OUT_PATH) => {
  await authClient.signOut({
    fetchOptions: {
      onSuccess: () => {
        clearComposerDrafts();
        window.location.assign(redirectTo);
      },
    },
  });
};
