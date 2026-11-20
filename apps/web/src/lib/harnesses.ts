import { useMemo, useSyncExternalStore } from "react";
import { harnessDefinitions } from "#/lib/harness-catalog.ts";
import type {
  HarnessClient,
  HarnessConnection,
  HarnessDefinition,
  HarnessStatus,
  HarnessWithConnection,
} from "#/lib/harness-types.ts";
import { mockHarnessClient } from "#/lib/harnesses-mock.ts";

// Harnesses: the coding agents Handoff hands threads to. The UI only talks to
// the `HarnessClient` below through the hooks in this file, so swapping the
// mock for Convex means implementing `HarnessClient` (or replacing the hooks
// with `useQuery` / `useMutation` / `useAction`) — components stay unchanged.
//
// Static facts (names, auth methods, models, docs) live in harness-catalog.ts,
// shared types in harness-types.ts. Per-workspace state (connections) comes
// from the client: today the MOCK in harnesses-mock.ts.

/** The one place to swap the mock for the real client. */
export const harnessClient: HarnessClient = mockHarnessClient;

const EMPTY: Readonly<Record<string, HarnessConnection>> = {};
const getServerConnections = () => EMPTY;

const statusOf = (
  definition: HarnessDefinition,
  connection: HarnessConnection | null
): HarnessStatus => {
  if (connection) {
    return "connected";
  }
  return definition.availability === "coming-soon"
    ? "coming-soon"
    : "available";
};

/** Every harness in the catalog with this workspace's connection (if any). */
export const useHarnesses = (): HarnessWithConnection[] => {
  const connections = useSyncExternalStore(
    harnessClient.subscribe,
    harnessClient.getConnections,
    getServerConnections
  );
  return useMemo(
    () =>
      harnessDefinitions.map((definition) => {
        const connection = connections[definition.id] ?? null;
        return {
          ...definition,
          connection,
          status: statusOf(definition, connection),
        };
      }),
    [connections]
  );
};

export const useHarness = (
  id: string | undefined
): HarnessWithConnection | undefined => {
  const harnesses = useHarnesses();
  return id ? harnesses.find((harness) => harness.id === id) : undefined;
};
