import type {
  ConnectedAccount,
  ConversationRef,
  InboxConnector,
  ProviderMessage,
  ThreadRead,
} from "./types";
import {
  asArray,
  asRecord,
  asString,
  bearer,
  fetchJson,
  GRAPH_VERSION,
  ProviderError,
} from "./types";

// Instagram DMs of a professional (business or creator) account through
// the Instagram API with Instagram Login (graph.instagram.com), with a
// token the person generates in their Meta app (docs/inbox-connectors.md).
// Conversations can be listed, so this provider is polled.
//
// - me             GET  /{version}/me?fields=user_id,username,name
// - conversations  GET  /{version}/me/conversations?platform=instagram&fields=…
// - messages       GET  /{version}/{conversation-id}?fields=messages.limit(n){…}
// - send           POST /{version}/me/messages {recipient: {id}, message: {text}}
// - refresh        GET  /refresh_access_token?grant_type=ig_refresh_token
//   (long-lived tokens last 60 days; a refresh gives 60 more)

export interface InstagramCredentials {
  accessToken: string;
}

const LABEL = "Instagram";

const timeOf = (value: unknown): number => {
  const parsed = Date.parse(asString(value) ?? "");
  return Number.isNaN(parsed) ? 0 : parsed;
};

const participantOf = (
  raw: unknown
): { id: string; username: string } | null => {
  const record = asRecord(raw);
  const id = asString(record.id);
  return id ? { id, username: asString(record.username) ?? id } : null;
};

export const instagramConnector = (
  apiBase: string
): InboxConnector<InstagramCredentials> & {
  refresh: (
    credentials: InstagramCredentials
  ) => Promise<{ accessToken: string; expiresAt: number }>;
} => {
  const base = `${apiBase}/${GRAPH_VERSION}`;
  return {
    provider: "instagram",
    verify: async (credentials): Promise<ConnectedAccount> => {
      const me = asRecord(
        await fetchJson(LABEL, `${base}/me?fields=user_id,username,name`, {
          headers: bearer(credentials.accessToken),
        })
      );
      const username = asString(me.username);
      const userId = asString(me.user_id) ?? asString(me.id);
      if (!(username && userId)) {
        throw new ProviderError(
          "Instagram didn't say which account this token is for.",
          { status: 502 }
        );
      }
      return {
        name: asString(me.name) ?? `@${username}`,
        address: `@${username}`,
        externalId: userId,
      };
    },
    listConversations: async (credentials, { since, limit }) => {
      const params = new URLSearchParams({
        platform: "instagram",
        fields: "id,updated_time",
        limit: String(limit),
      });
      const listed = asRecord(
        await fetchJson(LABEL, `${base}/me/conversations?${params}`, {
          headers: bearer(credentials.accessToken),
        })
      );
      const refs: ConversationRef[] = [];
      for (const raw of asArray(listed.data)) {
        const record = asRecord(raw);
        const id = asString(record.id);
        const updated = asString(record.updated_time);
        const updatedAt = timeOf(updated);
        if (id && updated && updatedAt > since) {
          refs.push({ externalId: id, version: updated, updatedAt });
        }
      }
      return refs;
    },
    readThread: async (
      credentials,
      id,
      { limit, self }
    ): Promise<ThreadRead> => {
      const fields = `messages.limit(${limit}){id,created_time,from,to,message},participants`;
      const conversation = asRecord(
        await fetchJson(
          LABEL,
          `${base}/${encodeURIComponent(id)}?fields=${encodeURIComponent(fields)}`,
          { headers: bearer(credentials.accessToken) }
        )
      );
      const messages: ProviderMessage[] = [];
      for (const raw of asArray(asRecord(conversation.messages).data)) {
        const record = asRecord(raw);
        const messageId = asString(record.id);
        const from = participantOf(record.from);
        if (!(messageId && from)) {
          continue;
        }
        messages.push({
          externalId: messageId,
          direction: from.id === self.externalId ? "out" : "in",
          from: { name: `@${from.username}`, handle: `@${from.username}` },
          text:
            asString(record.message) ??
            "(An attachment. Open Instagram to see it.)",
          sentAt: timeOf(record.created_time),
        });
      }
      // The API lists newest first.
      messages.sort((a, b) => a.sentAt - b.sentAt);
      const other = asArray(asRecord(conversation.participants).data)
        .map(participantOf)
        .find(
          (participant) =>
            participant !== null && participant.id !== self.externalId
        );
      return {
        messages,
        ...(other
          ? {
              contact: {
                name: `@${other.username}`,
                handle: `@${other.username}`,
                replyTo: other.id,
              },
            }
          : {}),
      };
    },
    send: async (credentials, target, text) => {
      const sent = asRecord(
        await fetchJson(LABEL, `${base}/me/messages`, {
          method: "POST",
          headers: {
            ...bearer(credentials.accessToken),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            recipient: { id: target.replyTo },
            message: { text },
          }),
        })
      );
      const externalId = asString(sent.message_id);
      if (!externalId) {
        throw new ProviderError("Instagram didn't confirm the message.", {
          status: 502,
        });
      }
      return { externalId };
    },
    refresh: async (credentials) => {
      const params = new URLSearchParams({
        grant_type: "ig_refresh_token",
        access_token: credentials.accessToken,
      });
      const body = asRecord(
        await fetchJson(LABEL, `${apiBase}/refresh_access_token?${params}`)
      );
      const accessToken = asString(body.access_token);
      if (!accessToken) {
        throw new ProviderError("Instagram didn't refresh the token.", {
          status: 502,
        });
      }
      const seconds = typeof body.expires_in === "number" ? body.expires_in : 0;
      return { accessToken, expiresAt: Date.now() + seconds * 1000 };
    },
  };
};
