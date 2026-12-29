import { IS_DESKTOP } from "#/lib/desktop.ts";

/**
 * Handoff on your phone: the desktop app's web app, served to a paired
 * phone by the host's phone gateway (apps/desktop/host/src/phone-gateway.ts).
 * The desktop window is always plain http on 127.0.0.1, so a desktop build
 * served over https is the phone. False on the server and on the web.
 */
export const isPhoneCompanion = (): boolean =>
  IS_DESKTOP &&
  typeof window !== "undefined" &&
  window.location.protocol === "https:";

/** The address a phone opens to pair: the gateway's `/pair` with the code. */
export const pairingUrl = (
  address: string,
  port: number,
  token: string
): string =>
  `https://${address}:${port}/pair?${new URLSearchParams({ t: token }).toString()}`;
