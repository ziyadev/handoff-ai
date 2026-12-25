import { createFileRoute } from "@tanstack/react-router";
import { sanitizeRedirect } from "#/lib/auth-guard.ts";
import { handler } from "#/lib/auth-server.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";

/**
 * The desktop app's sign-in (apps/desktop/host/src/local-account.ts): there is
 * no sign-up form on a computer. The host made this computer's account and
 * opens the window at `/api/desktop/sign-in?key=<DESKTOP_SIGN_IN_KEY>`; this
 * route signs the window in with the account's password, which never leaves
 * the server, and keeps the key in an httpOnly cookie so that signing in
 * again later (after signing out) needs no password either. Without the key,
 * or on the web, it goes to the sign-in form.
 */

/** Set by the desktop host in this process before it starts the web server. */
const SIGN_IN_GLOBAL = Symbol.for("handoff.desktopSignIn");
const KEY_COOKIE = "handoff-desktop-key";
const KEY_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
const KEY_COOKIE_PATH = "/api/desktop";
const FOUND = 302;

interface DesktopSignIn {
  email: string;
  key: string;
  password: string;
}

const isDesktopSignIn = (value: unknown): value is DesktopSignIn => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.email === "string" &&
    typeof record.key === "string" &&
    typeof record.password === "string"
  );
};

const desktopSignIn = (): DesktopSignIn | undefined => {
  const value: unknown = (globalThis as Record<symbol, unknown>)[
    SIGN_IN_GLOBAL
  ];
  return isDesktopSignIn(value) ? value : undefined;
};

/** Compares without stopping at the first difference. */
const sameKey = (given: string, expected: string): boolean => {
  if (given.length !== expected.length || expected.length === 0) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    // biome-ignore lint/suspicious/noBitwiseOperators: constant-time compare.
    difference |= given.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
};

const cookieValue = (request: Request, name: string): string | undefined => {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
};

const redirectTo = (location: string, cookies: string[] = []): Response => {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const cookie of cookies) {
    headers.append("set-cookie", cookie);
  }
  return new Response(null, { status: FOUND, headers });
};

/** The password form, without coming back here (no loop). */
const signInForm = (next: string | undefined): Response => {
  const search = new URLSearchParams({ manual: "true" });
  if (next) {
    search.set("redirect", next);
  }
  return redirectTo(`/sign-in?${search.toString()}`);
};

/** Better Auth's request headers for a call made on the window's behalf. */
const authHeaders = (request: Request, origin: string): Headers => {
  const headers = new Headers({ origin });
  for (const name of ["cookie", "user-agent"]) {
    const value = request.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  return headers;
};

const hasSession = async (
  request: Request,
  origin: string
): Promise<boolean> => {
  if (!request.headers.get("cookie")) {
    return false;
  }
  const response = await handler(
    new Request(`${origin}/api/auth/get-session`, {
      headers: authHeaders(request, origin),
    })
  );
  const body: unknown = response.ok
    ? await response.json().catch(() => null)
    : null;
  return typeof body === "object" && body !== null && "session" in body;
};

const signIn = async (request: Request): Promise<Response> => {
  const url = new URL(request.url);
  const next = sanitizeRedirect(url.searchParams.get("redirect"));
  const account = desktopSignIn();
  if (!(IS_DESKTOP && account)) {
    return signInForm(next);
  }
  const given =
    url.searchParams.get("key") ?? cookieValue(request, KEY_COOKIE) ?? "";
  if (!sameKey(given, account.key)) {
    return signInForm(next);
  }
  const keyCookie = `${KEY_COOKIE}=${account.key}; Path=${KEY_COOKIE_PATH}; Max-Age=${KEY_COOKIE_MAX_AGE_SECONDS}; HttpOnly; SameSite=Strict`;
  // "/sign-in" sends someone who is signed in to their "Open on launch" page.
  const destination = next ?? "/sign-in";
  if (await hasSession(request, url.origin)) {
    return redirectTo(destination, [keyCookie]);
  }
  const headers = authHeaders(request, url.origin);
  headers.set("content-type", "application/json");
  const response = await handler(
    new Request(`${url.origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        email: account.email,
        password: account.password,
      }),
    })
  );
  if (!response.ok) {
    return signInForm(next);
  }
  return redirectTo(destination, [
    ...response.headers.getSetCookie(),
    keyCookie,
  ]);
};

export const Route = createFileRoute("/api/desktop/sign-in")({
  server: {
    handlers: {
      GET: ({ request }) => signIn(request),
    },
  },
});
