import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { WEBHOOK_BODY_MAX } from "./customerInboxModel";
import {
  parseWhatsappWebhook,
  verifyWhatsappSignature,
} from "./customerInboxProviders/whatsapp";
import { openSecrets } from "./customerInboxSync";
import { CUSTOMER_INBOX_WHATSAPP_PREFIX } from "./httpPaths";

// WhatsApp's webhook (docs/inbox-connectors.md): Meta checks the URL once
// with a GET (hub.verify_token must match the token Handoff showed), then
// POSTs each message signed with the app secret. Unsigned or wrongly signed
// bodies are refused before anything is read. The text inside is stored as
// a customer's message: data, never instructions.

const text = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });

const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_LARGE = 413;

const whatsappConnection = async (ctx: ActionCtx, request: Request) => {
  const [publicId] = new URL(request.url).pathname
    .slice(CUSTOMER_INBOX_WHATSAPP_PREFIX.length)
    .split("/");
  if (!publicId) {
    return null;
  }
  const found = await ctx.runQuery(internal.customerInbox.byPublicId, {
    publicId,
  });
  if (found?.provider !== "whatsapp") {
    return null;
  }
  const stored = await ctx.runQuery(internal.customerInbox.connectionForSync, {
    connectionId: found.connectionId,
  });
  if (!stored?.secretsEnc) {
    return null;
  }
  const secrets = await openSecrets(stored.secretsEnc);
  return secrets.provider === "whatsapp"
    ? { ...found, secrets, status: stored.status }
    : null;
};

/** GET: Meta's one-time check of the callback URL. */
export const handleWhatsappVerify = async (
  ctx: ActionCtx,
  request: Request
): Promise<Response> => {
  const connection = await whatsappConnection(ctx, request);
  if (!connection) {
    return text("Unknown webhook.", HTTP_NOT_FOUND);
  }
  const params = new URL(request.url).searchParams;
  const ok =
    params.get("hub.mode") === "subscribe" &&
    params.get("hub.verify_token") === connection.secrets.verifyToken;
  return ok
    ? text(params.get("hub.challenge") ?? "", HTTP_OK)
    : text("The verify token doesn't match.", HTTP_FORBIDDEN);
};

/** POST: messages from WhatsApp, signed with the Meta app's secret. */
export const handleWhatsappDelivery = async (
  ctx: ActionCtx,
  request: Request
): Promise<Response> => {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > WEBHOOK_BODY_MAX) {
    return text("Too large.", HTTP_TOO_LARGE);
  }
  const raw = await request.text();
  if (raw.length > WEBHOOK_BODY_MAX) {
    return text("Too large.", HTTP_TOO_LARGE);
  }
  const connection = await whatsappConnection(ctx, request);
  if (!connection) {
    return text("Unknown webhook.", HTTP_NOT_FOUND);
  }
  const signed = await verifyWhatsappSignature(
    connection.secrets.appSecret,
    raw,
    request.headers.get("x-hub-signature-256")
  );
  if (!signed) {
    return text("Bad signature.", HTTP_FORBIDDEN);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return text("Not JSON.", HTTP_OK);
  }
  // Only messages to this connection's own number (one Meta app can carry several).
  const inbound = parseWhatsappWebhook(body).filter(
    (item) => item.phoneNumberId === connection.secrets.phoneNumberId
  );
  const byCustomer = new Map<
    string,
    {
      contact: (typeof inbound)[number]["contact"];
      externalId: string;
      messages: (typeof inbound)[number]["message"][];
    }
  >();
  for (const item of inbound) {
    const entry = byCustomer.get(item.conversationExternalId) ?? {
      externalId: item.conversationExternalId,
      contact: item.contact,
      messages: [],
    };
    entry.messages.push(item.message);
    byCustomer.set(item.conversationExternalId, entry);
  }
  if (byCustomer.size > 0 && connection.status !== "connecting") {
    await ctx.runMutation(internal.customerInbox.ingest, {
      connectionId: connection.connectionId,
      conversations: [...byCustomer.values()],
    });
  }
  // Meta retries anything but 200; a delivery with nothing for us is done too.
  return text("OK", HTTP_OK);
};
