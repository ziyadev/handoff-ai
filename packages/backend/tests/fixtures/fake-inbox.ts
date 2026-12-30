/**
 * Fake Gmail, Google OAuth, WhatsApp Cloud API and Instagram API servers
 * on one local port, speaking the real request and response shapes the
 * customer inbox adapters use (convex/customerInboxProviders). Used by the
 * adapter tests and the desktop e2e (apps/desktop/e2e/inbox-connectors.ts).
 * Point Handoff at it with HANDOFF_INBOX_URLS={"googleAuth": "<url>/o/oauth2/v2/auth", …}
 * (see `endpoints`).
 */

import { serve } from "bun";

export const FAKE_GOOGLE_TOKEN = "ya29.fake-access";
export const FAKE_GOOGLE_REFRESH = "1//fake-refresh";
export const FAKE_WHATSAPP_TOKEN = "EAAG-fake-whatsapp";
export const FAKE_INSTAGRAM_TOKEN = "IGAA-fake-instagram";
export const FAKE_PHONE_NUMBER_ID = "106540352242922";
export const FAKE_INSTAGRAM_USER_ID = "17841400000000001";
export const FAKE_GMAIL_ADDRESS = "shop@acme.test";

const GRAPH = "/v23.0";
const AFTER_QUERY = /after:(?<seconds>\d+)/u;
const MESSAGES_LIMIT = /messages\.limit\((?<limit>\d+)\)/u;

export interface FakeGmailMessage {
  from: string;
  id: string;
  internalDate: number;
  labelIds?: string[];
  messageId?: string;
  subject?: string;
  text: string;
}

export interface FakeInstagramMessage {
  createdTime: string;
  fromId: string;
  fromUsername: string;
  id: string;
  text: string;
}

/** Every request that sent something, as the provider received it. */
export interface FakeSend {
  body: Record<string, unknown>;
  provider: "gmail" | "instagram" | "whatsapp";
  /** Gmail: the decoded RFC 5322 message. */
  raw?: string;
}

export interface FakeInbox {
  endpoints: {
    gmailApi: string;
    googleAuth: string;
    googleToken: string;
    instagramApi: string;
    whatsappApi: string;
  };
  gmailThreads: Map<
    string,
    { historyId: string; messages: FakeGmailMessage[] }
  >;
  instagramConversations: Map<
    string,
    { messages: FakeInstagramMessage[]; updatedTime: string }
  >;
  /** Requests the fake refused as unauthorized (wrong or missing token). */
  refused: string[];
  sends: FakeSend[];
  stop: () => void;
  /** Code exchanges and refreshes Google's token endpoint answered. */
  tokenRequests: URLSearchParams[];
  url: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Graph and Google error bodies, as their APIs send them. */
const unauthorized = () =>
  json(
    {
      error: {
        code: 401,
        message: "Invalid Credentials",
        status: "UNAUTHENTICATED",
      },
    },
    401
  );

const decodeBase64Url = (value: string): string => {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return new TextDecoder().decode(
    Uint8Array.from(binary, (char) => char.charCodeAt(0))
  );
};

const encodeBase64Url = (text: string): string => {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};

const gmailMessageResource = (threadId: string, message: FakeGmailMessage) => ({
  id: message.id,
  threadId,
  labelIds: message.labelIds ?? ["INBOX", "UNREAD"],
  snippet: message.text.slice(0, 100),
  internalDate: String(message.internalDate),
  payload: {
    mimeType: "multipart/alternative",
    headers: [
      { name: "From", value: message.from },
      { name: "To", value: FAKE_GMAIL_ADDRESS },
      { name: "Subject", value: message.subject ?? "(no subject)" },
      {
        name: "Message-ID",
        value: message.messageId ?? `<${message.id}@mail.example.com>`,
      },
    ],
    parts: [
      {
        partId: "0",
        mimeType: "text/plain",
        body: {
          size: message.text.length,
          data: encodeBase64Url(message.text),
        },
      },
      {
        partId: "1",
        mimeType: "text/html",
        body: { size: 0, data: encodeBase64Url(`<p>${message.text}</p>`) },
      },
    ],
  },
});

/** The body of a base64 (Content-Transfer-Encoding) RFC 5322 message. */
const bodyOfRaw = (raw: string): string => {
  const [, body = ""] = raw.split("\r\n\r\n");
  return decodeBase64Url(body.replaceAll("\r\n", ""));
};

export const serveFakeInbox = (port = 0): FakeInbox => {
  const sends: FakeSend[] = [];
  const refused: string[] = [];
  const tokenRequests: URLSearchParams[] = [];
  const gmailThreads: FakeInbox["gmailThreads"] = new Map();
  const instagramConversations: FakeInbox["instagramConversations"] = new Map();
  let nextId = 1000;

  const authorized = (request: Request, token: string): boolean => {
    const ok = request.headers.get("authorization") === `Bearer ${token}`;
    if (!ok) {
      refused.push(new URL(request.url).pathname);
    }
    return ok;
  };

  const google = async (request: Request, path: string) => {
    if (path === "/o/oauth2/v2/auth") {
      // Consent at once: back to the loopback redirect with a code.
      const params = new URL(request.url).searchParams;
      const back = new URL(params.get("redirect_uri") ?? "");
      back.searchParams.set("code", "4/fake-code");
      back.searchParams.set("state", params.get("state") ?? "");
      back.searchParams.set("scope", params.get("scope") ?? "");
      return Response.redirect(back.toString(), 302);
    }
    const form = new URLSearchParams(await request.text());
    tokenRequests.push(form);
    const grant = form.get("grant_type");
    const ok =
      (grant === "authorization_code" &&
        form.get("code") === "4/fake-code" &&
        Boolean(form.get("code_verifier"))) ||
      (grant === "refresh_token" &&
        form.get("refresh_token") === FAKE_GOOGLE_REFRESH);
    if (!ok) {
      return json({ error: "invalid_grant" }, 400);
    }
    return json({
      access_token: FAKE_GOOGLE_TOKEN,
      expires_in: 3599,
      scope:
        "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send",
      token_type: "Bearer",
      ...(grant === "authorization_code"
        ? { refresh_token: FAKE_GOOGLE_REFRESH }
        : {}),
    });
  };

  const gmailList = (url: URL) => {
    const after = Number(
      (url.searchParams.get("q") ?? "").match(AFTER_QUERY)?.groups?.seconds ?? 0
    );
    const max = Number(url.searchParams.get("maxResults") ?? 100);
    const threads = [...gmailThreads.entries()]
      .filter(([, thread]) =>
        thread.messages.some((message) => message.internalDate >= after * 1000)
      )
      .slice(0, max)
      .map(([id, thread]) => ({
        id,
        historyId: thread.historyId,
        snippet: thread.messages.at(-1)?.text.slice(0, 100) ?? "",
      }));
    return json({ threads, resultSizeEstimate: threads.length });
  };

  const gmailSend = async (request: Request) => {
    const body = (await request.json()) as { raw?: string; threadId?: string };
    const raw = decodeBase64Url(body.raw ?? "");
    sends.push({ provider: "gmail", body, raw });
    nextId += 1;
    const id = `sent_${nextId}`;
    const thread = body.threadId ? gmailThreads.get(body.threadId) : undefined;
    if (thread) {
      thread.messages.push({
        id,
        from: FAKE_GMAIL_ADDRESS,
        internalDate: Date.now(),
        labelIds: ["SENT"],
        text: bodyOfRaw(raw),
      });
      thread.historyId = String(Number(thread.historyId) + 1);
    }
    return json({ id, threadId: body.threadId ?? id, labelIds: ["SENT"] });
  };

  const gmail = async (request: Request, url: URL, path: string) => {
    if (!authorized(request, FAKE_GOOGLE_TOKEN)) {
      return unauthorized();
    }
    const rest = path.slice("/gmail/v1/users/me".length);
    if (rest === "/profile") {
      return json({
        emailAddress: FAKE_GMAIL_ADDRESS,
        messagesTotal: 12,
        threadsTotal: gmailThreads.size,
        historyId: "9000",
      });
    }
    if (rest === "/threads") {
      return gmailList(url);
    }
    if (rest.startsWith("/threads/")) {
      const id = decodeURIComponent(rest.slice("/threads/".length));
      const thread = gmailThreads.get(id);
      return thread
        ? json({
            id,
            historyId: thread.historyId,
            messages: thread.messages.map((message) =>
              gmailMessageResource(id, message)
            ),
          })
        : json({ error: { code: 404, message: "Not Found" } }, 404);
    }
    if (rest === "/messages/send" && request.method === "POST") {
      return await gmailSend(request);
    }
    return json({ error: { code: 404, message: "Not Found" } }, 404);
  };

  const whatsapp = async (request: Request, path: string) => {
    if (!authorized(request, FAKE_WHATSAPP_TOKEN)) {
      return unauthorized();
    }
    if (path === `${GRAPH}/${FAKE_PHONE_NUMBER_ID}`) {
      return json({
        id: FAKE_PHONE_NUMBER_ID,
        display_phone_number: "+1 555-010-0199",
        verified_name: "Acme Gym",
      });
    }
    if (
      path === `${GRAPH}/${FAKE_PHONE_NUMBER_ID}/messages` &&
      request.method === "POST"
    ) {
      const body = (await request.json()) as Record<string, unknown>;
      sends.push({ provider: "whatsapp", body });
      nextId += 1;
      return json({
        messaging_product: "whatsapp",
        contacts: [{ input: body.to, wa_id: body.to }],
        messages: [{ id: `wamid.HBgL${nextId}` }],
      });
    }
    return json(
      {
        error: { message: "Unsupported request", type: "GraphMethodException" },
      },
      400
    );
  };

  const instagramConversation = (id: string, url: URL) => {
    const conversation = instagramConversations.get(id);
    if (!conversation) {
      return json({ error: { message: "Unknown conversation" } }, 400);
    }
    const fields = url.searchParams.get("fields") ?? "";
    const limit = Number(fields.match(MESSAGES_LIMIT)?.groups?.limit ?? 25);
    // Graph returns the newest first.
    const newest = [...conversation.messages].reverse().slice(0, limit);
    const customer = conversation.messages.find(
      (message) => message.fromId !== FAKE_INSTAGRAM_USER_ID
    );
    return json({
      id,
      messages: {
        data: newest.map((message) => ({
          id: message.id,
          created_time: message.createdTime,
          from: { id: message.fromId, username: message.fromUsername },
          to: {
            data: [
              message.fromId === FAKE_INSTAGRAM_USER_ID
                ? { id: customer?.fromId, username: customer?.fromUsername }
                : { id: FAKE_INSTAGRAM_USER_ID, username: "acme.studio" },
            ],
          },
          message: message.text,
        })),
      },
      participants: {
        data: [
          { id: FAKE_INSTAGRAM_USER_ID, username: "acme.studio" },
          ...(customer
            ? [{ id: customer.fromId, username: customer.fromUsername }]
            : []),
        ],
      },
    });
  };

  const instagramSend = async (request: Request) => {
    const body = (await request.json()) as {
      message?: { text?: string };
      recipient?: { id?: string };
    };
    sends.push({
      provider: "instagram",
      body: body as Record<string, unknown>,
    });
    nextId += 1;
    return json({
      recipient_id: body.recipient?.id,
      message_id: `aWdfZ${nextId}`,
    });
  };

  const instagram = async (request: Request, url: URL, path: string) => {
    if (path === "/refresh_access_token") {
      return url.searchParams.get("access_token") === FAKE_INSTAGRAM_TOKEN
        ? json({
            access_token: FAKE_INSTAGRAM_TOKEN,
            token_type: "bearer",
            expires_in: 5_183_944,
          })
        : unauthorized();
    }
    if (!authorized(request, FAKE_INSTAGRAM_TOKEN)) {
      return unauthorized();
    }
    if (path === `${GRAPH}/me`) {
      return json({
        id: FAKE_INSTAGRAM_USER_ID,
        user_id: FAKE_INSTAGRAM_USER_ID,
        username: "acme.studio",
        name: "Acme Studio",
      });
    }
    if (path === `${GRAPH}/me/conversations`) {
      return json({
        data: [...instagramConversations.entries()].map(([id, row]) => ({
          id,
          updated_time: row.updatedTime,
        })),
      });
    }
    if (path === `${GRAPH}/me/messages` && request.method === "POST") {
      return await instagramSend(request);
    }
    return instagramConversation(
      decodeURIComponent(path.slice(GRAPH.length + 1)),
      url
    );
  };

  const server = serve({
    port,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const url = new URL(request.url);
      const [, service = "", ...rest] = url.pathname.split("/");
      const path = `/${rest.join("/")}`;
      if (service === "google") {
        return await google(request, path);
      }
      if (service === "gmail") {
        return await gmail(request, url, path);
      }
      if (service === "whatsapp") {
        return await whatsapp(request, path);
      }
      if (service === "instagram") {
        return await instagram(request, url, path);
      }
      return new Response("not found", { status: 404 });
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  return {
    url: origin,
    endpoints: {
      googleAuth: `${origin}/google/o/oauth2/v2/auth`,
      googleToken: `${origin}/google/token`,
      gmailApi: `${origin}/gmail`,
      whatsappApi: `${origin}/whatsapp`,
      instagramApi: `${origin}/instagram`,
    },
    gmailThreads,
    instagramConversations,
    sends,
    refused,
    tokenRequests,
    stop: () => server.stop(true),
  };
};
