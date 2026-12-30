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
  ProviderError,
} from "./types";

// Gmail through the official Gmail API (REST), signed in with the
// person's own Google OAuth client (Desktop app type) and a local loopback
// redirect (docs/inbox-connectors.md). Scopes: read mail and send mail;
// nothing that deletes or changes labels.
//
// - threads.list  GET  /gmail/v1/users/me/threads?q=…&maxResults=…
// - threads.get   GET  /gmail/v1/users/me/threads/{id}?format=full
// - messages.send POST /gmail/v1/users/me/messages/send {raw, threadId}
// - profile       GET  /gmail/v1/users/me/profile

export const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
] as const;

export interface GmailCredentials {
  accessToken: string;
}

const LABEL = "Gmail";
const MS_PER_SECOND = 1000;

/** `Name <a@b.c>` → its parts; a bare address is its own name. */
const ADDRESS_IN_BRACKETS = /<(?<address>[^<>]+)>\s*$/u;
const QUOTED = /^"(?<inner>.*)"$/u;
const BASE64URL_MINUS = /-/gu;
const BASE64URL_UNDERSCORE = /_/gu;
const CRLF_OR_LF = /\r?\n/u;
const NON_ASCII = /[^\x20-\x7e]/u;

export const parseAddress = (
  header: string
): { address: string; name: string } => {
  const trimmed = header.trim();
  const match = ADDRESS_IN_BRACKETS.exec(trimmed);
  if (!match?.groups?.address) {
    return { address: trimmed, name: trimmed };
  }
  const address = match.groups.address.trim();
  const rawName = trimmed.slice(0, match.index).trim();
  const name = QUOTED.exec(rawName)?.groups?.inner ?? rawName;
  return { address, name: name || address };
};

const decodeBase64Url = (data: string): string => {
  const base64 = data
    .replace(BASE64URL_MINUS, "+")
    .replace(BASE64URL_UNDERSCORE, "/");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new TextDecoder().decode(bytes);
};

const encodeBase64 = (text: string): string => {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

export const encodeBase64Url = (text: string): string =>
  encodeBase64(text)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const headerOf = (headers: unknown[], name: string): string | undefined => {
  const wanted = name.toLowerCase();
  for (const header of headers) {
    const record = asRecord(header);
    if (asString(record.name)?.toLowerCase() === wanted) {
      return asString(record.value);
    }
  }
};

/** The message's text/plain body, depth first through multipart parts. */
const plainTextOf = (part: unknown): string | undefined => {
  const record = asRecord(part);
  const mimeType = asString(record.mimeType) ?? "";
  const data = asString(asRecord(record.body).data);
  if (mimeType === "text/plain" && data) {
    return decodeBase64Url(data);
  }
  for (const child of asArray(record.parts)) {
    const text = plainTextOf(child);
    if (text !== undefined) {
      return text;
    }
  }
};

const toMessage = (
  raw: unknown,
  self: ConnectedAccount
): ProviderMessage | null => {
  const message = asRecord(raw);
  const id = asString(message.id);
  if (!id) {
    return null;
  }
  const payload = asRecord(message.payload);
  const headers = asArray(payload.headers);
  const from = parseAddress(headerOf(headers, "From") ?? "");
  const labels = asArray(message.labelIds);
  const sentByUs =
    labels.includes("SENT") ||
    from.address.toLowerCase() === self.address.toLowerCase();
  const text = plainTextOf(payload) ?? asString(message.snippet) ?? "";
  const replyRef = headerOf(headers, "Message-ID");
  return {
    externalId: id,
    direction: sentByUs ? "out" : "in",
    from: { name: from.name, handle: from.address },
    text: text.trim(),
    sentAt: Number(asString(message.internalDate) ?? 0),
    ...(replyRef ? { replyRef } : {}),
  };
};

/** RFC 2047 for a header with non-ASCII characters. */
const encodeHeader = (value: string): string =>
  NON_ASCII.test(value) ? `=?UTF-8?B?${encodeBase64(value)}?=` : value;

const replySubject = (subject: string | undefined): string => {
  const base = subject?.trim() || "Your message";
  return base.toLowerCase().startsWith("re:") ? base : `Re: ${base}`;
};

/** The RFC 5322 reply, threaded under the customer's last message. */
export const buildReply = (input: {
  from: string;
  replyRef?: string;
  subject?: string;
  text: string;
  to: string;
}): string => {
  const headers = [
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Subject: ${encodeHeader(replySubject(input.subject))}`,
    ...(input.replyRef
      ? [`In-Reply-To: ${input.replyRef}`, `References: ${input.replyRef}`]
      : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const body = encodeBase64(input.text.split(CRLF_OR_LF).join("\r\n"));
  return `${headers.join("\r\n")}\r\n\r\n${body}`;
};

export const gmailConnector = (
  apiBase: string
): InboxConnector<GmailCredentials> & {
  /** The connected address (sends go out from it). */
  self: (credentials: GmailCredentials) => Promise<ConnectedAccount>;
} => {
  const api = `${apiBase}/gmail/v1/users/me`;
  const verify = async (
    credentials: GmailCredentials
  ): Promise<ConnectedAccount> => {
    const profile = asRecord(
      await fetchJson(LABEL, `${api}/profile`, {
        headers: bearer(credentials.accessToken),
      })
    );
    const address = asString(profile.emailAddress);
    if (!address) {
      throw new ProviderError("Gmail didn't say which address this is.", {
        status: 502,
      });
    }
    return { name: address, address };
  };
  return {
    provider: "gmail",
    verify,
    self: verify,
    listConversations: async (credentials, { since, limit }) => {
      const query = `in:inbox after:${Math.floor(since / MS_PER_SECOND)}`;
      const params = new URLSearchParams({
        q: query,
        maxResults: String(limit),
      });
      const listed = asRecord(
        await fetchJson(LABEL, `${api}/threads?${params}`, {
          headers: bearer(credentials.accessToken),
        })
      );
      const refs: ConversationRef[] = [];
      for (const thread of asArray(listed.threads)) {
        const record = asRecord(thread);
        const id = asString(record.id);
        const version = asString(record.historyId);
        if (id && version) {
          // threads.list carries no date; the sync reads the thread for it.
          refs.push({ externalId: id, version, updatedAt: since });
        }
      }
      return refs;
    },
    readThread: async (
      credentials,
      id,
      { limit, self }
    ): Promise<ThreadRead> => {
      const thread = asRecord(
        await fetchJson(
          LABEL,
          `${api}/threads/${encodeURIComponent(id)}?format=full`,
          { headers: bearer(credentials.accessToken) }
        )
      );
      const raw = asArray(thread.messages);
      const messages = raw
        .map((message) => toMessage(message, self))
        .filter((message): message is ProviderMessage => message !== null)
        .slice(-limit);
      const firstInbound = messages.find(
        (message) => message.direction === "in"
      );
      const firstHeaders = asArray(asRecord(asRecord(raw[0]).payload).headers);
      const subject = headerOf(firstHeaders, "Subject");
      return {
        messages,
        ...(subject ? { subject } : {}),
        ...(firstInbound
          ? {
              contact: {
                name: firstInbound.from.name,
                handle: firstInbound.from.handle,
                replyTo: firstInbound.from.handle,
              },
            }
          : {}),
      };
    },
    send: async (credentials, target, text) => {
      const self = await verify(credentials);
      const raw = encodeBase64Url(
        buildReply({
          from: self.address,
          to: target.replyTo,
          subject: target.subject,
          replyRef: target.replyRef,
          text,
        })
      );
      const sent = asRecord(
        await fetchJson(LABEL, `${api}/messages/send`, {
          method: "POST",
          headers: {
            ...bearer(credentials.accessToken),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            raw,
            threadId: target.conversationExternalId,
          }),
        })
      );
      const externalId = asString(sent.id);
      if (!externalId) {
        throw new ProviderError("Gmail didn't confirm the message.", {
          status: 502,
        });
      }
      return { externalId };
    },
  };
};

// ---- OAuth (installed-app flow with PKCE and a loopback redirect) ----------------------

export interface GoogleTokens {
  accessToken: string;
  /** ms since the epoch. */
  expiresAt: number;
  refreshToken?: string;
}

const tokensOf = (body: unknown): GoogleTokens => {
  const record = asRecord(body);
  const accessToken = asString(record.access_token);
  if (!accessToken) {
    throw new ProviderError("Google didn't return an access token.", {
      status: 502,
    });
  }
  const expiresIn =
    typeof record.expires_in === "number" ? record.expires_in : 3600;
  const refreshToken = asString(record.refresh_token);
  return {
    accessToken,
    expiresAt: Date.now() + expiresIn * MS_PER_SECOND,
    ...(refreshToken ? { refreshToken } : {}),
  };
};

/** The consent page URL (offline access, so Google returns a refresh token). */
export const googleAuthUrl = (input: {
  authBase: string;
  clientId: string;
  codeChallenge: string;
  redirectUri: string;
  state: string;
}): string => {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${input.authBase}?${params}`;
};

export const exchangeGoogleCode = async (input: {
  clientId: string;
  clientSecret: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  tokenUrl: string;
}): Promise<GoogleTokens> =>
  tokensOf(
    await fetchJson("Google", input.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        code_verifier: input.codeVerifier,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        redirect_uri: input.redirectUri,
      }),
    })
  );

export const refreshGoogleToken = async (input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  tokenUrl: string;
}): Promise<GoogleTokens> =>
  tokensOf(
    await fetchJson("Google", input.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: input.refreshToken,
        client_id: input.clientId,
        client_secret: input.clientSecret,
      }),
    })
  );

/** PKCE S256 challenge for a verifier. */
export const pkceChallenge = async (verifier: string): Promise<string> => {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  );
  let binary = "";
  for (const byte of digest) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};
