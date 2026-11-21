import type { AttributeValue, Severity } from "../signalModel";

// Small normalization helpers shared by the vendor adapters (severity from
// vendor levels, attribute maps without empty values, setup errors).

/** Sentry/PostHog style log levels -> severity. */
export const levelSeverity = (
  level: string | undefined,
  fallback: Severity = "medium"
): Severity => {
  switch (level?.toLowerCase()) {
    case "fatal":
    case "critical":
    case "crit":
    case "emergency":
    case "alert":
      return "critical";
    case "error":
    case "high":
    case "major":
      return "high";
    case "warning":
    case "warn":
    case "medium":
      return "medium";
    case "low":
    case "minor":
    case "debug":
      return "low";
    case "info":
    case "informational":
    case "log":
    case "none":
      return "info";
    default:
      return fallback;
  }
};

/** Drops undefined/empty values so attributes stay small and matchable. */
export const attributes = (
  entries: Record<string, AttributeValue | undefined | null>
): Record<string, AttributeValue> => {
  const result: Record<string, AttributeValue> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value === undefined || value === null || value === "") {
      continue;
    }
    result[key] = value;
  }
  return result;
};

/** A finite number from a number or numeric string (Sentry sends counts as strings). */
export const numeric = (value: unknown): number | undefined => {
  const parsed =
    typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed)
    ? parsed
    : undefined;
};

/** First non-empty string. */
export const firstOf = (
  ...values: Array<string | undefined>
): string | undefined => values.find((value) => value && value.trim() !== "");

const MAX_ERROR_DETAIL = 300;

/** A failed vendor API call, with the HTTP status (401 = retry after a token refresh). */
export class VendorHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "VendorHttpError";
    this.status = status;
  }
}

/**
 * An error for a failed vendor API call. Only the vendor's response text goes
 * in the message (trimmed), never the request: it carries the API token.
 */
export const vendorError = async (
  vendor: string,
  action: string,
  response: Response
): Promise<VendorHttpError> => {
  let detail = "";
  try {
    detail = (await response.text()).trim().slice(0, MAX_ERROR_DETAIL);
  } catch {
    // No body.
  }
  const hint =
    response.status === 401 || response.status === 403
      ? " Check the access and its permissions."
      : "";
  return new VendorHttpError(
    `${vendor} ${action} failed (HTTP ${response.status}).${hint}${detail ? ` ${detail}` : ""}`,
    response.status
  );
};

/** Vendors can't call a local or plain-http URL. */
export const requirePublicHttps = (vendor: string, url: string): void => {
  const parsed = new URL(url);
  const host = parsed.hostname;
  const local =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host === "0.0.0.0";
  if (parsed.protocol !== "https:" || local) {
    throw new Error(
      `${vendor} can't reach ${parsed.origin}: it needs a public https URL. Locally, run \`bun run dev --tunnel\` (sets SIGNALS_PUBLIC_URL).`
    );
  }
};

/** The parsed body, or null when it isn't JSON (verify runs before parsing). */
export const parseJson = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};
