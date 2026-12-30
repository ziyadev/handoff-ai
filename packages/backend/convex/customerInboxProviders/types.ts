import type { InboxContact, InboxProvider } from "../customerInboxModel";

// The one connector shape every inbox provider plugs into
// (docs/inbox-connectors.md): list conversations, read a thread, send.
// Drafting is not the provider's job: a draft lives in Handoff, waiting
// for the person's yes (customerDrafts, the send gate in customerInboxModel.ts), so
// every provider gets the same approval step for free. Pure module: the
// adapters only call `fetch`, with base URLs passed in, so tests point them
// at local fake servers that speak the real APIs.

/** Where each provider's API lives (HANDOFF_INBOX_URLS overrides them). */
export interface InboxEndpoints {
  /** Gmail API origin. */
  gmailApi: string;
  /** Google's OAuth consent page. */
  googleAuth: string;
  /** Google's token endpoint (code exchange, refresh). */
  googleToken: string;
  /** Instagram Graph API origin (Instagram API with Instagram Login). */
  instagramApi: string;
  /** Meta Graph API origin (WhatsApp Cloud API). */
  whatsappApi: string;
}

export const DEFAULT_INBOX_ENDPOINTS: InboxEndpoints = {
  googleAuth: "https://accounts.google.com/o/oauth2/v2/auth",
  googleToken: "https://oauth2.googleapis.com/token",
  gmailApi: "https://gmail.googleapis.com",
  instagramApi: "https://graph.instagram.com",
  whatsappApi: "https://graph.facebook.com",
};

/** The Graph API version the Meta adapters call. */
export const GRAPH_VERSION = "v23.0";

/** A conversation as the provider lists it (enough to tell what changed). */
export interface ConversationRef {
  externalId: string;
  /** When it last changed (ms). */
  updatedAt: number;
  /** Changes whenever the conversation does (Gmail historyId, Instagram updated_time). */
  version: string;
}

export interface ProviderMessage {
  direction: "in" | "out";
  externalId: string;
  from: { handle: string; name: string };
  /** Gmail: the RFC 5322 Message-ID, for In-Reply-To on a reply. */
  replyRef?: string;
  sentAt: number;
  text: string;
}

export interface ThreadRead {
  /** Who the conversation is with (absent when it holds only our messages). */
  contact?: InboxContact;
  messages: ProviderMessage[];
  subject?: string;
}

/** What a reply needs to reach the right person, in the right thread. */
export interface ReplyTarget {
  /** The provider's conversation id (Gmail thread id, WhatsApp wa_id…). */
  conversationExternalId: string;
  /** Gmail: the last inbound Message-ID (threading headers). */
  replyRef?: string;
  replyTo: string;
  subject?: string;
}

export interface ConnectedAccount {
  /** Email address, phone number or @username. */
  address: string;
  /** The provider's own id for the account (Instagram user id, phone number id). */
  externalId?: string;
  name: string;
}

/**
 * One provider. `listConversations` and `readThread` are absent on push
 * providers: their messages arrive by webhook and are read from Handoff's
 * own store.
 */
export interface InboxConnector<Credentials> {
  listConversations?: (
    credentials: Credentials,
    options: { limit: number; since: number }
  ) => Promise<ConversationRef[]>;
  provider: InboxProvider;
  readThread?: (
    credentials: Credentials,
    conversationExternalId: string,
    options: { limit: number; self: ConnectedAccount }
  ) => Promise<ThreadRead>;
  send: (
    credentials: Credentials,
    target: ReplyTarget,
    text: string
  ) => Promise<{ externalId: string }>;
  /** Checks the credentials and names the account they belong to. */
  verify: (credentials: Credentials) => Promise<ConnectedAccount>;
}

/**
 * A provider call that failed. `auth`: the provider refused the
 * credentials (the person reconnects); otherwise it may work next time.
 */
export class ProviderError extends Error {
  readonly auth: boolean;
  readonly status: number;
  constructor(
    message: string,
    options: { auth?: boolean; cause?: unknown; status: number }
  ) {
    super(message, { cause: options.cause });
    this.name = "ProviderError";
    this.status = options.status;
    this.auth = options.auth === true;
  }
}

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
/** Error bodies quoted in a message stay this short. */
const ERROR_TEXT_MAX = 300;

const errorTextOf = (body: unknown): string | undefined => {
  if (typeof body !== "object" || body === null) {
    return;
  }
  const { error } = body as { error?: unknown };
  if (typeof error === "string") {
    return error;
  }
  if (typeof error === "object" && error !== null) {
    const { message } = error as { message?: unknown };
    if (typeof message === "string") {
      return message;
    }
  }
};

/**
 * `fetch` that returns parsed JSON or throws a ProviderError naming the
 * provider and its own error text.
 */
export const fetchJson = async (
  label: string,
  url: string,
  init: RequestInit = {}
): Promise<unknown> => {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw new ProviderError(
      `Couldn't reach ${label}: ${error instanceof Error ? error.message : String(error)}`,
      { status: 0, cause: error }
    );
  }
  const raw = await response.text();
  let body: unknown = null;
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    const detail = (errorTextOf(body) ?? raw).slice(0, ERROR_TEXT_MAX);
    const auth =
      response.status === HTTP_UNAUTHORIZED ||
      response.status === HTTP_FORBIDDEN;
    throw new ProviderError(
      `${label} answered ${response.status}${detail ? `: ${detail}` : ""}`,
      { status: response.status, auth }
    );
  }
  return body;
};

export const bearer = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
});

export const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

export const asString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;
