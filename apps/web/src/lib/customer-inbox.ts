import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  InstagramIcon,
  Mail01Icon,
  WhatsappIcon,
} from "@hugeicons/core-free-icons";
import type { FunctionReturnType } from "convex/server";

// Customer messages (docs/inbox-connectors.md): Gmail, WhatsApp Business
// and Instagram accounts agents read and answer. Every reply waits for a
// person's yes; the send gate is in the backend (customerReplies.ts).

export type CustomerConnection = FunctionReturnType<
  typeof api.customerInbox.connections
>[number];
export type CustomerConversation = FunctionReturnType<
  typeof api.customerInbox.conversations
>[number];
export type CustomerConversationDetail = NonNullable<
  FunctionReturnType<typeof api.customerInbox.conversationDetail>
>;
export type CustomerDraft = CustomerConversationDetail["drafts"][number];
export type CustomerProvider = CustomerConnection["provider"];
export type ConversationId = Id<"customerConversations">;

export const customerConnectionsQuery = convexQuery(
  api.customerInbox.connections,
  {}
);
export const customerConversationsQuery = convexQuery(
  api.customerInbox.conversations,
  {}
);
export const customerConversationQuery = (conversationId: ConversationId) =>
  convexQuery(api.customerInbox.conversationDetail, { conversationId });

export const CUSTOMER_PROVIDERS: readonly CustomerProvider[] = [
  "gmail",
  "whatsapp",
  "instagram",
];

export const PROVIDER_LABEL: Record<CustomerProvider, string> = {
  gmail: "Gmail",
  whatsapp: "WhatsApp Business",
  instagram: "Instagram",
};

export const PROVIDER_ICON: Record<CustomerProvider, typeof Mail01Icon> = {
  gmail: Mail01Icon,
  whatsapp: WhatsappIcon,
  instagram: InstagramIcon,
};

/** What each provider needs, in one line under its name. */
export const PROVIDER_BLURB: Record<CustomerProvider, string> = {
  gmail:
    "Emails to your Gmail address. You sign in with Google using your own Google Cloud client.",
  whatsapp:
    "Messages to your WhatsApp Business number, through Meta's Cloud API.",
  instagram:
    "Direct messages to your Instagram professional account, through Meta's Instagram API.",
};

const STATUS_LINE: Record<CustomerConnection["status"], string> = {
  active: "Connected",
  connecting: "Signing in…",
  "auth-expired": "Sign in again",
  error: "Can't reach it",
};

export const connectionStatusLine = (connection: CustomerConnection): string =>
  STATUS_LINE[connection.status];

/** The draft waiting for a yes, if any (drafts come newest first). */
export const waitingDraft = (
  drafts: readonly CustomerDraft[]
): CustomerDraft | undefined =>
  drafts.find((draft) => draft.status === "awaiting_approval");

const DRAFT_STATUS: Record<CustomerDraft["status"], string> = {
  awaiting_approval: "Waiting for your OK",
  sending: "Sending…",
  sent: "Sent",
  failed: "Didn't send",
  denied: "Not sent",
  superseded: "Replaced by a newer draft",
};

export const draftStatusLine = (draft: CustomerDraft): string =>
  DRAFT_STATUS[draft.status];
