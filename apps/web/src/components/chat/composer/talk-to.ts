// Who a Home chat talks to (packages/backend/convex/chatTargets.ts): the
// workspace's lead (Handoff) by default, or one of the person's own
// orchestrators or agent roles, for the whole chat (the "Talking to"
// switcher) or one message (an @mention). Pure helpers, tested on their own
// (tests/chat-talk-to.test.ts).

import type { Mentionable } from "#/components/chat/composer/composer-logic.ts";

/** `chats.create` / `chats.setOrchestrator`'s target; null = the lead. */
export type TalkTarget =
  | { kind: "orchestrator"; orchestratorId: string }
  | { kind: "role"; roleId: string };

/** Someone the person can talk to, for the `@` menu and the switcher. */
export interface Talkable extends Mentionable {
  /** The workspace's lead (Handoff): picking it stores no target. */
  isLead: boolean;
  kind: "orchestrator" | "role";
}

interface OrchestratorRow {
  _id: string;
  charter: string;
  isLead: boolean;
  name: string;
  slug: string;
}

interface RoleRow {
  _id: string;
  name: string;
  purpose: string;
  slug: string;
}

/** Orchestrators (lead first), then agent roles, as talkables. */
export const talkablesOf = (
  orchestrators: readonly OrchestratorRow[],
  roles: readonly RoleRow[]
): Talkable[] => [
  ...[...orchestrators]
    .sort((a, b) => Number(b.isLead) - Number(a.isLead))
    .map((row) => ({
      id: row._id,
      kind: "orchestrator" as const,
      handle: row.slug,
      name: row.name,
      detail: row.charter,
      isLead: row.isLead,
    })),
  ...roles.map((role) => ({
    id: role._id,
    kind: "role" as const,
    handle: role.slug,
    name: role.name,
    detail: role.purpose,
    isLead: false,
  })),
];

/** The target that talks to `item`; null for the lead. */
export const targetOf = (item: Talkable): TalkTarget | null => {
  if (item.isLead) {
    return null;
  }
  return item.kind === "role"
    ? { kind: "role", roleId: item.id }
    : { kind: "orchestrator", orchestratorId: item.id };
};

/** The talkable `target` names (null = the lead), if it's still around. */
export const talkableFor = (
  items: readonly Talkable[],
  target: TalkTarget | null | undefined
): Talkable | undefined => {
  if (!target) {
    return items.find((item) => item.isLead);
  }
  const id = target.kind === "role" ? target.roleId : target.orchestratorId;
  return items.find((item) => item.kind === target.kind && item.id === id);
};

/** The one answering a chat right now (`chats.get` answering). */
export const answeringTalkable = (
  items: readonly Talkable[],
  answering: { orchestratorId: string; roleId: string | null } | undefined
): Talkable | undefined => {
  if (!answering) {
    return;
  }
  if (answering.roleId) {
    return items.find(
      (item) => item.kind === "role" && item.id === answering.roleId
    );
  }
  return items.find(
    (item) =>
      item.kind === "orchestrator" && item.id === answering.orchestratorId
  );
};

const MENTION = /(?:^|[^\w@.])@(?<handle>[a-z0-9][\w-]*)/giu;
const TRAILING = /[-_]+$/u;

/**
 * The first @handle in `text` naming a talkable (orchestrators win over
 * roles with the same handle, like the backend): who answers that message.
 */
export const mentionedTalkable = (
  items: readonly Talkable[],
  text: string
): Talkable | undefined => {
  for (const match of text.matchAll(MENTION)) {
    const handle = match.groups?.handle?.toLowerCase().replace(TRAILING, "");
    if (!handle) {
      continue;
    }
    const hit =
      items.find(
        (item) => item.kind === "orchestrator" && item.handle === handle
      ) ?? items.find((item) => item.kind === "role" && item.handle === handle);
    if (hit) {
      return hit;
    }
  }
};

/**
 * Who shows as thinking before the answer's own agent row is known: in a
 * chat, whoever answers now (`chats.get` answering); before the chat exists,
 * whoever its first message @mentions, else the one it talks to.
 */
export const thinkingTalkable = (
  items: readonly Talkable[],
  {
    answering,
    firstText,
    value,
  }: {
    answering: Talkable | undefined;
    firstText: string | undefined;
    value: Talkable | undefined;
  }
): Talkable | undefined =>
  answering ??
  (firstText ? mentionedTalkable(items, firstText) : undefined) ??
  value;

const WITH_PARAM =
  /^(?<kind>orchestrator|role):(?<slug>[a-z0-9][a-z0-9-]{0,63})$/u;

/** `?with=role:trend-scout` (an agent's Chat button) -> what to look up. */
export const parseWithParam = (
  value: unknown
): { kind: "orchestrator" | "role"; slug: string } | undefined => {
  if (typeof value !== "string") {
    return;
  }
  const groups = WITH_PARAM.exec(value)?.groups;
  if (!(groups?.kind && groups.slug)) {
    return;
  }
  return {
    kind: groups.kind === "role" ? "role" : "orchestrator",
    slug: groups.slug,
  };
};

/** The `?with=` value that opens a chat with `item`. */
export const withParamOf = (item: Pick<Talkable, "handle" | "kind">): string =>
  `${item.kind}:${item.handle}`;

/**
 * A chat's agents as its typing rows should see them: the one a message
 * without an @mention reaches (chats.get replyKey) counts as the lead, not
 * the workspace's lead, so a "thinking" row shows whoever really answers
 * after a switch. When that one isn't in `agents` yet (just handed over, or
 * not joined), nobody counts: the lead flags there may be from before the
 * switch, and the one who handed over must not show as thinking again.
 * Unchanged only while replyKey isn't loaded (undefined).
 */
export const asChatAnswerers = <
  T extends { id: string; isLead?: boolean; kind: string },
>(
  agents: readonly T[],
  replyKey: string | null | undefined
): T[] => {
  if (replyKey === undefined) {
    return [...agents];
  }
  return agents.map((agent) =>
    agent.kind === "orchestrator"
      ? { ...agent, isLead: agent.id === replyKey }
      : agent
  );
};
