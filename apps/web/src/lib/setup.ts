import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";

export type SetupStatus = NonNullable<
  FunctionReturnType<typeof api.setup.status>
>;

/** What the workspace has connected so far (coding agents, GitHub). */
export const setupStatusQuery = convexQuery(api.setup.status, {});

/** The setup state; undefined while loading or without a workspace. */
export const useSetupStatus = (): SetupStatus | undefined => {
  const { data } = useQuery(setupStatusQuery);
  return data ?? undefined;
};
