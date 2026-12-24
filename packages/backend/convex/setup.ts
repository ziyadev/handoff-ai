import { v } from "convex/values";
import { query } from "./_generated/server";
import {
  isRunnableHarnessId,
  isUsableConnection,
  workspaceConnections,
} from "./harnessFallback";
import type { LiveHarnessId } from "./harnessProtocol";
import { liveHarnessIdValidator } from "./harnessProtocol";
import { defaultRepositoryFor, workspaceRepositories } from "./threadCore";
import { resolveActive } from "./workspaces";

// First-run state: the two things a workspace needs before a thread can do
// work (a coding agent and a GitHub repository), for the setup steps, the
// composer and other clients. Open to every member.

const MAX_INSTALLATIONS = 50;

/** What is connected, or null without an active workspace. */
export const status = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      harness: v.object({
        /** Usable workspace connections: a run can start on these. */
        connected: v.array(liveHarnessIdValidator),
        /** Connected before, but the login was rejected. */
        needsReconnect: v.array(liveHarnessIdValidator),
      }),
      github: v.object({
        /** The GitHub App is installed (and not suspended) on an account. */
        installed: v.boolean(),
        repoCount: v.number(),
      }),
      /** At least one usable coding agent and one repository. */
      ready: v.boolean(),
      /** What "Let Handoff pick" means for the viewer; null = ask. */
      defaultRepositoryId: v.union(v.id("repositories"), v.null()),
    })
  ),
  handler: async (ctx) => {
    const current = await resolveActive(ctx);
    if (!current?.access) {
      return null;
    }
    const organizationId = current.access.organization.id;
    const [connections, installations, repositories] = await Promise.all([
      workspaceConnections(ctx, organizationId),
      ctx.db
        .query("githubInstallations")
        .withIndex("by_organizationId_and_installationId", (q) =>
          q.eq("organizationId", organizationId)
        )
        .take(MAX_INSTALLATIONS),
      workspaceRepositories(ctx, organizationId),
    ]);
    const connected: LiveHarnessId[] = [];
    const needsReconnect: LiveHarnessId[] = [];
    for (const row of connections) {
      if (!isRunnableHarnessId(row.harnessId)) {
        continue;
      }
      if (isUsableConnection(row)) {
        connected.push(row.harnessId);
      } else if (row.status === "connected") {
        needsReconnect.push(row.harnessId);
      }
    }
    const repository = await defaultRepositoryFor(ctx, {
      organizationId,
      repositories,
      userId: current.userId,
    });
    return {
      harness: { connected, needsReconnect },
      github: {
        installed: installations.some((row) => row.suspendedAt === undefined),
        repoCount: repositories.length,
      },
      ready: connected.length > 0 && repositories.length > 0,
      defaultRepositoryId: repository?._id ?? null,
    };
  },
});
