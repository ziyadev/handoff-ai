import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useSuspenseQuery } from "@tanstack/react-query";

/**
 * TanStack Query options for the signed-in user (`null` when signed out):
 * `{ _id, name, email, emailVerified, image, createdAt, updatedAt }`.
 *
 * ```ts
 * const { data: user } = useQuery(currentUserQuery);              // component
 * await context.queryClient.ensureQueryData(currentUserQuery);    // loader (SSR)
 * ```
 */
export const currentUserQuery = convexQuery(api.auth.getCurrentUser, {});

/** What the shell renders for the signed-in user (name, email, avatar). */
export interface DisplayUser {
  email: string;
  /** Stable user id (picks the generated avatar). */
  id: string;
  image: string | null;
  name: string;
}

const SIGNED_OUT_NAME = "Account";

/**
 * The signed-in user for UI inside the `_app` layout, which preloads
 * `currentUserQuery` in its loader (so this never suspends there). Falls back
 * to the email's local part when the user has no name.
 */
export const useCurrentUser = (): DisplayUser => {
  const { data: user } = useSuspenseQuery(currentUserQuery);
  const email = user?.email ?? "";
  const name = user?.name?.trim() || email.split("@")[0] || SIGNED_OUT_NAME;
  return { id: user?._id ?? "", name, email, image: user?.image ?? null };
};
