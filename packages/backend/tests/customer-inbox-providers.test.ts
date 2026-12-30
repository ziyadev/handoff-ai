import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import {
  buildReply,
  exchangeGoogleCode,
  gmailConnector,
  googleAuthUrl,
  parseAddress,
  pkceChallenge,
  refreshGoogleToken,
} from "../convex/customerInboxProviders/gmail";
import { instagramConnector } from "../convex/customerInboxProviders/instagram";
import { ProviderError } from "../convex/customerInboxProviders/types";
import {
  parseWhatsappWebhook,
  signWhatsappBody,
  verifyWhatsappSignature,
  whatsappConnector,
} from "../convex/customerInboxProviders/whatsapp";
import {
  FAKE_GMAIL_ADDRESS,
  FAKE_GOOGLE_REFRESH,
  FAKE_GOOGLE_TOKEN,
  FAKE_INSTAGRAM_TOKEN,
  FAKE_INSTAGRAM_USER_ID,
  FAKE_PHONE_NUMBER_ID,
  FAKE_WHATSAPP_TOKEN,
  serveFakeInbox,
} from "./fixtures/fake-inbox";

// The customer inbox adapters against local fake servers that speak the
// real Gmail, Google OAuth, WhatsApp Cloud API and Instagram API shapes
// (tests/fixtures/fake-inbox.ts).

const fake = serveFakeInbox();
afterAll(() => fake.stop());

const DAY = 24 * 60 * 60 * 1000;
const SELF_GMAIL = { name: FAKE_GMAIL_ADDRESS, address: FAKE_GMAIL_ADDRESS };

beforeEach(() => {
  fake.sends.length = 0;
  fake.refused.length = 0;
  fake.tokenRequests.length = 0;
  fake.gmailThreads.clear();
  fake.instagramConversations.clear();
});

describe("Gmail", () => {
  const gmail = gmailConnector(fake.endpoints.gmailApi);
  const credentials = { accessToken: FAKE_GOOGLE_TOKEN };

  const seed = () => {
    fake.gmailThreads.set("18c1", {
      historyId: "501",
      messages: [
        {
          id: "m1",
          from: "Sam Rivera <sam@example.com>",
          subject: "Opening hours",
          internalDate: Date.now() - 60_000,
          text: "Are you open on Sunday?",
        },
      ],
    });
  };

  test("verify reads the connected address", async () => {
    expect(await gmail.verify(credentials)).toEqual(SELF_GMAIL);
  });

  test("a refused token is an auth failure", async () => {
    const failure = await gmail
      .verify({ accessToken: "expired" })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderError);
    expect((failure as ProviderError).auth).toBe(true);
  });

  test("lists threads changed since a time and reads one", async () => {
    seed();
    const refs = await gmail.listConversations?.(credentials, {
      since: Date.now() - DAY,
      limit: 20,
    });
    expect(refs?.map((ref) => [ref.externalId, ref.version])).toEqual([
      ["18c1", "501"],
    ]);
    const empty = await gmail.listConversations?.(credentials, {
      since: Date.now() + DAY,
      limit: 20,
    });
    expect(empty).toEqual([]);
    const thread = await gmail.readThread?.(credentials, "18c1", {
      limit: 20,
      self: SELF_GMAIL,
    });
    expect(thread?.subject).toBe("Opening hours");
    expect(thread?.contact).toEqual({
      name: "Sam Rivera",
      handle: "sam@example.com",
      replyTo: "sam@example.com",
    });
    expect(thread?.messages).toHaveLength(1);
    expect(thread?.messages[0]?.text).toBe("Are you open on Sunday?");
    expect(thread?.messages[0]?.direction).toBe("in");
    expect(thread?.messages[0]?.replyRef).toBe("<m1@mail.example.com>");
  });

  test("send posts one threaded RFC 5322 reply", async () => {
    seed();
    const sent = await gmail.send(
      credentials,
      {
        conversationExternalId: "18c1",
        replyTo: "sam@example.com",
        replyRef: "<m1@mail.example.com>",
        subject: "Opening hours",
      },
      "Yes, 10 to 4. Café's open too."
    );
    expect(sent.externalId).toStartWith("sent_");
    expect(fake.sends).toHaveLength(1);
    const [send] = fake.sends;
    expect(send?.body.threadId).toBe("18c1");
    expect(send?.raw).toContain("To: sam@example.com");
    expect(send?.raw).toContain(`From: ${FAKE_GMAIL_ADDRESS}`);
    expect(send?.raw).toContain("Subject: Re: Opening hours");
    expect(send?.raw).toContain("In-Reply-To: <m1@mail.example.com>");
    // The sent message comes back on the next read, as ours.
    const thread = await gmail.readThread?.(credentials, "18c1", {
      limit: 20,
      self: SELF_GMAIL,
    });
    expect(thread?.messages.at(-1)?.direction).toBe("out");
    expect(thread?.messages.at(-1)?.text).toBe(
      "Yes, 10 to 4. Café's open too."
    );
  });

  test("OAuth: consent URL, code exchange with PKCE, refresh", async () => {
    const verifier = "v".repeat(48);
    const url = new URL(
      googleAuthUrl({
        authBase: fake.endpoints.googleAuth,
        clientId: "client.apps.googleusercontent.com",
        redirectUri: "http://127.0.0.1:13211/integrations/oauth/callback",
        state: "s1",
        codeChallenge: await pkceChallenge(verifier),
      })
    );
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toContain("gmail.send");
    const tokens = await exchangeGoogleCode({
      tokenUrl: fake.endpoints.googleToken,
      clientId: "client.apps.googleusercontent.com",
      clientSecret: "secret",
      code: "4/fake-code",
      codeVerifier: verifier,
      redirectUri: "http://127.0.0.1:13211/integrations/oauth/callback",
    });
    expect(tokens.accessToken).toBe(FAKE_GOOGLE_TOKEN);
    expect(tokens.refreshToken).toBe(FAKE_GOOGLE_REFRESH);
    expect(tokens.expiresAt).toBeGreaterThan(Date.now());
    expect(fake.tokenRequests[0]?.get("code_verifier")).toBe(verifier);
    const refreshed = await refreshGoogleToken({
      tokenUrl: fake.endpoints.googleToken,
      clientId: "client.apps.googleusercontent.com",
      clientSecret: "secret",
      refreshToken: FAKE_GOOGLE_REFRESH,
    });
    expect(refreshed.accessToken).toBe(FAKE_GOOGLE_TOKEN);
  });

  test("addresses and replies are built safely", () => {
    expect(parseAddress('"Rivera, Sam" <sam@example.com>')).toEqual({
      name: "Rivera, Sam",
      address: "sam@example.com",
    });
    expect(parseAddress("sam@example.com").address).toBe("sam@example.com");
    const raw = buildReply({
      from: FAKE_GMAIL_ADDRESS,
      to: "sam@example.com",
      subject: "Réservation",
      text: "Line one\nLine two",
    });
    expect(raw).toContain("Subject: =?UTF-8?B?");
    expect(raw).not.toContain("Line one");
  });
});

describe("WhatsApp Business", () => {
  const whatsapp = whatsappConnector(fake.endpoints.whatsappApi);
  const credentials = {
    accessToken: FAKE_WHATSAPP_TOKEN,
    phoneNumberId: FAKE_PHONE_NUMBER_ID,
  };

  test("verify reads the business number", async () => {
    const account = await whatsapp.verify(credentials);
    expect(account.name).toBe("Acme Gym");
    expect(account.address).toBe("+1 555-010-0199");
  });

  test("send posts one text message to the customer", async () => {
    const sent = await whatsapp.send(
      credentials,
      { conversationExternalId: "15551234567", replyTo: "15551234567" },
      "See you at 6!"
    );
    expect(sent.externalId).toStartWith("wamid.");
    expect(fake.sends).toHaveLength(1);
    expect(fake.sends[0]?.body).toMatchObject({
      messaging_product: "whatsapp",
      to: "15551234567",
      type: "text",
      text: { body: "See you at 6!" },
    });
  });

  test("a wrong token is an auth failure", async () => {
    const failure = await whatsapp
      .verify({ ...credentials, accessToken: "nope" })
      .catch((error: unknown) => error);
    expect((failure as ProviderError).auth).toBe(true);
  });

  const webhookBody = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "15550100199",
                phone_number_id: FAKE_PHONE_NUMBER_ID,
              },
              contacts: [
                { profile: { name: "Kerry Fisher" }, wa_id: "16315551181" },
              ],
              messages: [
                {
                  from: "16315551181",
                  id: "wamid.ABGGFlA5Fpa",
                  timestamp: "1735550000",
                  type: "text",
                  text: { body: "Can I book a class tomorrow?" },
                },
                {
                  from: "16315551181",
                  id: "wamid.ABGGFlA5Fpb",
                  timestamp: "1735550010",
                  type: "image",
                  image: { caption: "my card", mime_type: "image/jpeg" },
                },
              ],
            },
          },
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: FAKE_PHONE_NUMBER_ID },
              statuses: [{ id: "wamid.x", status: "delivered" }],
            },
          },
        ],
      },
    ],
  };

  test("the webhook body parses into inbound messages; statuses are skipped", () => {
    const inbound = parseWhatsappWebhook(webhookBody);
    expect(inbound).toHaveLength(2);
    expect(inbound[0]?.contact).toEqual({
      name: "Kerry Fisher",
      handle: "+16315551181",
      replyTo: "16315551181",
    });
    expect(inbound[0]?.message.text).toBe("Can I book a class tomorrow?");
    expect(inbound[0]?.message.sentAt).toBe(1_735_550_000_000);
    expect(inbound[1]?.message.text).toContain("image message");
    expect(inbound[1]?.message.text).toContain("my card");
    expect(parseWhatsappWebhook({ nonsense: true })).toEqual([]);
  });

  test("only bodies signed with the app secret pass", async () => {
    const raw = JSON.stringify(webhookBody);
    const header = await signWhatsappBody("app-secret", raw);
    expect(header).toStartWith("sha256=");
    expect(await verifyWhatsappSignature("app-secret", raw, header)).toBe(true);
    expect(await verifyWhatsappSignature("other", raw, header)).toBe(false);
    expect(await verifyWhatsappSignature("app-secret", `${raw} `, header)).toBe(
      false
    );
    expect(await verifyWhatsappSignature("app-secret", raw, null)).toBe(false);
    expect(
      await verifyWhatsappSignature("app-secret", raw, header.slice(7))
    ).toBe(false);
  });
});

describe("Instagram", () => {
  const instagram = instagramConnector(fake.endpoints.instagramApi);
  const credentials = { accessToken: FAKE_INSTAGRAM_TOKEN };
  const self = {
    name: "Acme Studio",
    address: "@acme.studio",
    externalId: FAKE_INSTAGRAM_USER_ID,
  };

  const seed = () => {
    const now = Date.now();
    fake.instagramConversations.set("aWdfY29udjE", {
      updatedTime: new Date(now - 30_000).toISOString(),
      messages: [
        {
          id: "ig1",
          createdTime: new Date(now - 90_000).toISOString(),
          fromId: "6789",
          fromUsername: "lea.m",
          text: "Do you ship to Canada?",
        },
        {
          id: "ig2",
          createdTime: new Date(now - 60_000).toISOString(),
          fromId: FAKE_INSTAGRAM_USER_ID,
          fromUsername: "acme.studio",
          text: "Hi Lea! Let me check.",
        },
        {
          id: "ig3",
          createdTime: new Date(now - 30_000).toISOString(),
          fromId: "6789",
          fromUsername: "lea.m",
          text: "Thanks!",
        },
      ],
    });
    fake.instagramConversations.set("aWdfb2xk", {
      updatedTime: new Date(now - 10 * DAY).toISOString(),
      messages: [],
    });
  };

  test("verify reads the professional account", async () => {
    expect(await instagram.verify(credentials)).toEqual(self);
  });

  test("lists recent conversations and reads one oldest first", async () => {
    seed();
    const refs = await instagram.listConversations?.(credentials, {
      since: Date.now() - DAY,
      limit: 20,
    });
    expect(refs?.map((ref) => ref.externalId)).toEqual(["aWdfY29udjE"]);
    const thread = await instagram.readThread?.(credentials, "aWdfY29udjE", {
      limit: 20,
      self,
    });
    expect(thread?.messages.map((message) => message.direction)).toEqual([
      "in",
      "out",
      "in",
    ]);
    expect(thread?.contact).toEqual({
      name: "@lea.m",
      handle: "@lea.m",
      replyTo: "6789",
    });
  });

  test("send posts one DM to the customer's id; refresh renews the token", async () => {
    const sent = await instagram.send(
      credentials,
      { conversationExternalId: "aWdfY29udjE", replyTo: "6789" },
      "Yes, we ship to Canada."
    );
    expect(sent.externalId).toStartWith("aWdfZ");
    expect(fake.sends).toHaveLength(1);
    expect(fake.sends[0]?.body).toEqual({
      recipient: { id: "6789" },
      message: { text: "Yes, we ship to Canada." },
    });
    const renewed = await instagram.refresh(credentials);
    expect(renewed.accessToken).toBe(FAKE_INSTAGRAM_TOKEN);
  });
});
