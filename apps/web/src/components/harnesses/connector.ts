import { useQuery } from "@tanstack/react-query";
import type { HarnessConnector } from "#/lib/harness-types.ts";
import { membersQuery } from "#/lib/workspace.ts";

/** The member who connected a workspace connection, as the UI shows them. */
export interface ConnectorView {
  image: string | null;
  /** The viewer connected it. */
  isViewer: boolean;
  name: string;
  userId: string;
}

/** Name, avatar and "is it me" for a connection's connector (null when unknown). */
export const useConnector = (
  connectedBy: HarnessConnector | null
): ConnectorView | null => {
  const { data } = useQuery(membersQuery);
  if (!connectedBy) {
    return null;
  }
  const member = data?.members.find(
    (item) => item.userId === connectedBy.userId
  );
  return {
    name: connectedBy.name,
    userId: connectedBy.userId,
    image: member?.image ?? null,
    isViewer: member?.isViewer ?? false,
  };
};
