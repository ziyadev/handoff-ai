import { createFileRoute } from "@tanstack/react-router";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { hasSession } from "#/lib/desktop-session.ts";

/**
 * The desktop app's opt-in crash reports (apps/desktop/host/src/crash-reports.ts,
 * which runs in this same process and leaves itself on a global):
 *
 * - GET: the setting and an example report ("What we send"),
 * - PUT `{ enabled }`: turns them on or off (the signed-in window only),
 * - POST `{ kind, errorType, stack }`: a UI error from this window. The host
 *   drops it unless reports are on, and scrubs it to its allowlist first.
 *
 * Every call must come from the app's own origin. Not on the web.
 */

const REPORTER_GLOBAL = Symbol.for("handoff.crashReports");
/** A UI error report is small; anything bigger is refused unread. */
const MAX_BODY_BYTES = 32 * 1024;
const NOT_FOUND = 404;
const FORBIDDEN = 403;
const BAD_REQUEST = 400;
const TOO_LARGE = 413;
const ACCEPTED = 202;

interface Reporter {
  capture: (input: unknown) => void;
  setEnabled: (enabled: boolean) => unknown;
  settings: () => unknown;
}

const isReporter = (value: unknown): value is Reporter => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.capture === "function" &&
    typeof record.setEnabled === "function" &&
    typeof record.settings === "function"
  );
};

const reporter = (): Reporter | undefined => {
  const value: unknown = (globalThis as Record<symbol, unknown>)[
    REPORTER_GLOBAL
  ];
  return IS_DESKTOP && isReporter(value) ? value : undefined;
};

const noStore = { "cache-control": "no-store" };

/** Only the app's own pages: never another site, or a page without an origin. */
const sameOrigin = (request: Request): boolean =>
  request.headers.get("origin") === new URL(request.url).origin;

const status = (code: number): Response =>
  new Response(null, { status: code, headers: noStore });

/** The body as JSON, if it is small enough and parses. */
const readJson = async (request: Request): Promise<unknown> => {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return { tooLarge: true };
  }
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON: refused by the caller.
  }
};

const settings = (): Response => {
  const crash = reporter();
  return crash
    ? Response.json(crash.settings(), { headers: noStore })
    : status(NOT_FOUND);
};

const setEnabled = async (request: Request): Promise<Response> => {
  const crash = reporter();
  if (!crash) {
    return status(NOT_FOUND);
  }
  if (
    !(
      sameOrigin(request) &&
      (await hasSession(request, new URL(request.url).origin))
    )
  ) {
    return status(FORBIDDEN);
  }
  const body = await readJson(request);
  const enabled =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>).enabled
      : undefined;
  if (typeof enabled !== "boolean") {
    return status(BAD_REQUEST);
  }
  return Response.json(crash.setEnabled(enabled), { headers: noStore });
};

const report = async (request: Request): Promise<Response> => {
  const crash = reporter();
  if (!crash) {
    return status(NOT_FOUND);
  }
  if (!sameOrigin(request)) {
    return status(FORBIDDEN);
  }
  const body = await readJson(request);
  if (typeof body !== "object" || body === null) {
    return status(BAD_REQUEST);
  }
  const record = body as Record<string, unknown>;
  if (record.tooLarge === true) {
    return status(TOO_LARGE);
  }
  // Only these three fields go on; the host's scrubber narrows them further.
  crash.capture({
    source: "web",
    kind: record.kind,
    errorType: record.errorType,
    stack: record.stack,
  });
  return status(ACCEPTED);
};

export const Route = createFileRoute("/api/desktop/crash-reports")({
  server: {
    handlers: {
      GET: () => settings(),
      PUT: ({ request }) => setEnabled(request),
      POST: ({ request }) => report(request),
    },
  },
});
