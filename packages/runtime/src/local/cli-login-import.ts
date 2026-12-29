import type { GatewayCredential, HostLoginOptions } from "./host-logins.ts";
import {
  codexGatewayCredential,
  detectClaude,
  detectCodex,
  detectCopilot,
} from "./host-logins.ts";

// The one-time carry-over for people who used the CLIs' own logins before
// Handoff had one sign-in per AI account (llm-gateway.ts `importLogins`).
// Each login found becomes the single credential in Handoff's store, the
// same as a sign-in made in Settings; the CLIs are never read again.
//
// Claude Code and Codex rotate their refresh token on every renewal, so
// sharing it would sign the person's own terminal out. Only the access
// token is copied: Handoff keeps working on it until it expires, then
// Settings > AI accounts asks to "Sign in again" once. A GitHub token
// (Copilot) has no such rotation and is copied whole.

/** A login this close to expiring isn't worth carrying over. */
const MIN_LEFT_MS = 10 * 60 * 1000;
/** `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`) states no expiry. */
const SETUP_TOKEN_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/** Access-only: pi-ai can't renew it, so it ends with "Sign in again". */
const accessOnly = (
  credential: GatewayCredential
): GatewayCredential | undefined =>
  credential.expires - Date.now() > MIN_LEFT_MS
    ? { ...credential, refresh: "" }
    : undefined;

/** The CLIs' logins on this computer, as pi-ai credentials per provider. */
export const importCliLogins = async (
  options: HostLoginOptions = {}
): Promise<Record<string, GatewayCredential>> => {
  const out: Record<string, GatewayCredential> = {};
  const claude = await detectClaude(options).catch(() => undefined);
  const fromClaude =
    claude &&
    accessOnly({
      type: "oauth",
      access: claude.accessToken,
      refresh: "",
      expires: claude.expiresAt ?? Date.now() + SETUP_TOKEN_DAYS_MS,
      // Who it is, for Settings (pi-ai's own sign-in doesn't say).
      ...(claude.account?.email ? { email: claude.account.email } : {}),
      ...(claude.account?.plan ? { plan: claude.account.plan } : {}),
    });
  if (fromClaude) {
    out.anthropic = fromClaude;
  }
  const codex = await detectCodex(options).catch(() => undefined);
  const codexLogin = codex
    ? codexGatewayCredential(codex.codexHome)
    : undefined;
  const fromCodex = codexLogin && accessOnly(codexLogin);
  if (fromCodex) {
    out["openai-codex"] = fromCodex;
  }
  const copilot = await detectCopilot(options).catch(() => undefined);
  if (copilot) {
    // pi-ai exchanges the GitHub token for a Copilot token on first use;
    // the gateway keeps the import only if GitHub agrees.
    out["github-copilot"] = {
      type: "oauth",
      refresh: copilot.token,
      access: "",
      expires: 0,
    };
  }
  return out;
};
