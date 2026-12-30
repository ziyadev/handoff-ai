import type { InboxContact } from "../customerInboxModel";
import type {
  ConnectedAccount,
  InboxConnector,
  ProviderMessage,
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

// WhatsApp Business through Meta's Cloud API, with a token the person
// makes in their Meta app (docs/inbox-connectors.md). The Cloud API has no
// endpoint that lists messages: they arrive only by webhook, so this is a
// push provider (no listConversations / readThread) and Handoff reads the
// conversation from its own store.
//
// - phone number  GET  /{version}/{phone-number-id}?fields=display_phone_number,verified_name
// - send          POST /{version}/{phone-number-id}/messages
// - webhook       GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…
//                 POST {object: "whatsapp_business_account", entry: […]},
//                 signed with the app secret (X-Hub-Signature-256).

export interface WhatsappCredentials {
  accessToken: string;
  phoneNumberId: string;
}

const LABEL = "WhatsApp";
const MS_PER_SECOND = 1000;
const SIGNATURE_PREFIX = "sha256=";

export const whatsappConnector = (
  apiBase: string
): InboxConnector<WhatsappCredentials> => {
  const base = `${apiBase}/${GRAPH_VERSION}`;
  return {
    provider: "whatsapp",
    verify: async (credentials): Promise<ConnectedAccount> => {
      const number = asRecord(
        await fetchJson(
          LABEL,
          `${base}/${encodeURIComponent(credentials.phoneNumberId)}?fields=display_phone_number,verified_name`,
          { headers: bearer(credentials.accessToken) }
        )
      );
      const phone = asString(number.display_phone_number);
      if (!phone) {
        throw new ProviderError(
          "WhatsApp didn't find that phone number ID. Copy it from WhatsApp > API Setup in your Meta app.",
          { status: 404 }
        );
      }
      return {
        name: asString(number.verified_name) ?? phone,
        address: phone,
        externalId: credentials.phoneNumberId,
      };
    },
    send: async (credentials, target, text) => {
      const sent = asRecord(
        await fetchJson(
          LABEL,
          `${base}/${encodeURIComponent(credentials.phoneNumberId)}/messages`,
          {
            method: "POST",
            headers: {
              ...bearer(credentials.accessToken),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              recipient_type: "individual",
              to: target.replyTo,
              type: "text",
              text: { preview_url: false, body: text },
            }),
          }
        )
      );
      const externalId = asString(asRecord(asArray(sent.messages)[0]).id);
      if (!externalId) {
        throw new ProviderError("WhatsApp didn't confirm the message.", {
          status: 502,
        });
      }
      return { externalId };
    },
  };
};

// ---- Webhook -------------------------------------------------------------------------

/** One inbound message from a webhook delivery. */
export interface WhatsappInbound {
  contact: InboxContact;
  /** The customer's WhatsApp id: one conversation per customer. */
  conversationExternalId: string;
  message: ProviderMessage;
  /** The business number it was sent to. */
  phoneNumberId: string;
}

/** What a message that isn't text reads as (Handoff stores text only). */
const placeholderFor = (type: string): string =>
  `(A ${type} message. Open WhatsApp to see it.)`;

const textOf = (message: Record<string, unknown>): string => {
  const type = asString(message.type) ?? "unknown";
  if (type === "text") {
    return asString(asRecord(message.text).body) ?? "";
  }
  const caption = asString(asRecord(message[type]).caption);
  return caption ? `${placeholderFor(type)} ${caption}` : placeholderFor(type);
};

const contactNames = (contacts: unknown): Map<string, string> => {
  const names = new Map<string, string>();
  for (const contact of asArray(contacts)) {
    const record = asRecord(contact);
    const waId = asString(record.wa_id);
    const name = asString(asRecord(record.profile).name);
    if (waId && name) {
      names.set(waId, name);
    }
  }
  return names;
};

/** The inbound messages of one `changes[].value`. */
const inboundOfChange = (value: Record<string, unknown>): WhatsappInbound[] => {
  const phoneNumberId = asString(asRecord(value.metadata).phone_number_id);
  if (!phoneNumberId) {
    return [];
  }
  const names = contactNames(value.contacts);
  const inbound: WhatsappInbound[] = [];
  for (const raw of asArray(value.messages)) {
    const message = asRecord(raw);
    const from = asString(message.from);
    const id = asString(message.id);
    if (!(from && id)) {
      continue;
    }
    const name = names.get(from) ?? `+${from}`;
    inbound.push({
      phoneNumberId,
      conversationExternalId: from,
      contact: { name, handle: `+${from}`, replyTo: from },
      message: {
        externalId: id,
        direction: "in",
        from: { name, handle: `+${from}` },
        text: textOf(message),
        sentAt: Number(asString(message.timestamp) ?? 0) * MS_PER_SECOND,
      },
    });
  }
  return inbound;
};

/**
 * The inbound messages of a webhook body (statuses and other changes are
 * skipped). Shape: entry[].changes[].value.{metadata, contacts, messages}.
 */
export const parseWhatsappWebhook = (body: unknown): WhatsappInbound[] =>
  asArray(asRecord(body).entry).flatMap((entry) =>
    asArray(asRecord(entry).changes).flatMap((change) =>
      inboundOfChange(asRecord(asRecord(change).value))
    )
  );

const toHex = (buffer: ArrayBuffer): string =>
  [...new Uint8Array(buffer)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

/** Equal strings in time that doesn't depend on where they differ. */
const sameText = (a: string, b: string): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference += a.charCodeAt(index) === b.charCodeAt(index) ? 0 : 1;
  }
  return difference === 0;
};

/** X-Hub-Signature-256: `sha256=` + HMAC-SHA256(app secret, raw body), hex. */
export const signWhatsappBody = async (
  appSecret: string,
  rawBody: string
): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(rawBody)
  );
  return `${SIGNATURE_PREFIX}${toHex(signature)}`;
};

export const verifyWhatsappSignature = async (
  appSecret: string,
  rawBody: string,
  header: string | null
): Promise<boolean> =>
  header?.startsWith(SIGNATURE_PREFIX) === true &&
  sameText(await signWhatsappBody(appSecret, rawBody), header.trim());
