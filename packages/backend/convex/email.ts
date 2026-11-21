import { Resend } from "@convex-dev/resend";
import { components } from "./_generated/api";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { env } from "./_generated/server";
import { rateLimiter } from "./ratelimits";

const DEFAULT_FROM = "Handoff <onboarding@resend.dev>";

// Resend component client. testMode stays on (only Resend test addresses such
// as delivered@resend.dev receive mail) until RESEND_TEST_MODE=false is set.
// Created per call (cheap) so env is read at request time, not at module load.
const getResend = () =>
  new Resend(components.resend, {
    apiKey: env.RESEND_API_KEY,
    webhookSecret: env.RESEND_WEBHOOK_SECRET,
    testMode: env.RESEND_TEST_MODE !== "false",
  });

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const renderEmail = ({
  heading,
  body,
  cta,
  url,
}: {
  heading: string;
  body: string;
  cta: string;
  url: string;
}) => {
  const href = escapeHtml(url);
  return `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#f7f7f5;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d1d1c">
<div style="max-width:440px;margin:0 auto;background:#ffffff;border:1px solid #e7e6e2;border-radius:10px;padding:28px">
<p style="margin:0 0 6px;font-size:15px;font-weight:600">${heading}</p>
<p style="margin:0 0 20px;font-size:13.5px;line-height:1.55;color:#5f5e5a">${body}</p>
<a href="${href}" style="display:inline-block;background:#4b5bd6;color:#ffffff;text-decoration:none;font-size:13px;font-weight:500;padding:8px 14px;border-radius:6px">${cta}</a>
<p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#8a8984">Or paste this link into your browser:<br><span style="word-break:break-all">${href}</span></p>
</div></body></html>`;
};

type EmailKind = "verificationEmail" | "passwordResetEmail" | "invitationEmail";

const sendAuthEmail = async (
  ctx: ActionCtx,
  {
    kind,
    to,
    subject,
    html,
    url,
  }: { kind: EmailKind; to: string; subject: string; html: string; url: string }
) => {
  const key = to.toLowerCase();
  const perRecipient = await rateLimiter.limit(ctx, kind, { key });
  const global = await rateLimiter.limit(ctx, "authEmailGlobal");
  if (!(perRecipient.ok && global.ok)) {
    // Silently drop: the auth endpoint still answers normally, so this neither
    // leaks whether the account exists nor lets anyone flood an inbox.
    console.warn(`[email] rate limited ${kind} for ${key}`);
    return;
  }

  if (!env.RESEND_API_KEY) {
    // Dev mode: no email provider configured. The link is visible in
    // `bunx convex logs` (run in packages/backend) and the dashboard Logs page.
    console.log(`[email:dev] ${kind} to=${to} link=${url}`);
    return;
  }

  await getResend().sendEmail(ctx, {
    from: env.EMAIL_FROM ?? DEFAULT_FROM,
    to,
    subject,
    html,
  });
};

export const sendVerificationEmail = async (
  ctx: ActionCtx,
  { to, url }: { to: string; url: string }
) =>
  await sendAuthEmail(ctx, {
    kind: "verificationEmail",
    to,
    url,
    subject: "Verify your email for Handoff",
    html: renderEmail({
      heading: "Confirm your email",
      // Also sent for "change email" (to the new address), so keep it generic.
      body: "Confirm this address for your Handoff account. The link expires in 1 hour. If you didn't ask for this, ignore this email.",
      cta: "Verify email",
      url,
    }),
  });

export const sendInvitationEmail = async (
  ctx: ActionCtx,
  {
    to,
    url,
    workspaceName,
    inviterName,
  }: { inviterName: string; to: string; url: string; workspaceName: string }
) => {
  const workspace = escapeHtml(workspaceName);
  const inviter = escapeHtml(inviterName);
  return await sendAuthEmail(ctx, {
    kind: "invitationEmail",
    to,
    url,
    subject: `${inviterName} invited you to ${workspaceName} on Handoff`,
    html: renderEmail({
      heading: `Join ${workspace} on Handoff`,
      body: `${inviter} invited you to the ${workspace} workspace. The invitation expires in 7 days. Sign in or create an account with this email address to accept it.`,
      cta: "View invitation",
      url,
    }),
  });
};

export const sendResetPasswordEmail = async (
  ctx: ActionCtx,
  { to, url }: { to: string; url: string }
) =>
  await sendAuthEmail(ctx, {
    kind: "passwordResetEmail",
    to,
    url,
    subject: "Reset your Handoff password",
    html: renderEmail({
      heading: "Reset your password",
      body: "Someone (hopefully you) asked to reset the password for this Handoff account. The link expires in 1 hour. If it wasn't you, ignore this email.",
      cta: "Choose a new password",
      url,
    }),
  });

export interface DigestLine {
  /** "Approval", "Mention", "Review", "Failure". */
  label: string;
  /** e.g. "HND-12 · Checkout fails". */
  thread: string;
  title: string;
}

const renderDigestList = (lines: readonly DigestLine[], more: number) => {
  const rows = lines
    .map(
      (line) =>
        `<li style="margin:0 0 10px"><span style="font-size:11.5px;color:#8a8984">${escapeHtml(line.label)} · ${escapeHtml(line.thread)}</span><br><span style="font-size:13.5px;color:#1d1d1c">${escapeHtml(line.title)}</span></li>`
    )
    .join("");
  const tail =
    more > 0
      ? `<li style="font-size:12.5px;color:#8a8984">and ${more} more</li>`
      : "";
  return `<ul style="list-style:none;margin:0 0 4px;padding:0">${rows}${tail}</ul>`;
};

/**
 * The daily inbox digest (inboxDigest.ts). Called from a mutation: the email
 * is enqueued in that transaction, so it is sent only if the mutation commits.
 * `idempotencyKey` makes a repeated enqueue return the first one.
 */
export const sendDigestEmail = async (
  ctx: MutationCtx | ActionCtx,
  {
    to,
    url,
    lines,
    total,
    idempotencyKey,
  }: {
    idempotencyKey: string;
    lines: readonly DigestLine[];
    to: string;
    total: number;
    url: string;
  }
) => {
  const subject = `Handoff: ${total} unread ${total === 1 ? "notification" : "notifications"}`;
  if (!env.RESEND_API_KEY) {
    console.log(`[email:dev] digest to=${to} items=${total} link=${url}`);
    return;
  }
  const list = renderDigestList(lines, total - lines.length);
  await getResend().sendEmail(ctx, {
    from: env.EMAIL_FROM ?? DEFAULT_FROM,
    to,
    subject,
    idempotencyKey,
    html: renderEmail({
      heading: "Your daily digest",
      body: `New in your inbox since the last digest:</p>${list}<p style="margin:0 0 20px;font-size:12px;color:#8a8984">Turn this off in Settings &gt; Preferences.`,
      cta: "Open inbox",
      url,
    }),
  });
};
