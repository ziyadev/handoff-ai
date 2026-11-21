import type {
  NormalizedEvent,
  SignalSourceKind,
  SourceConfig,
} from "../signalModel";

// The plug-in interface every signal vendor implements (one file per vendor
// in this folder, registered in ./index.ts). Ingestion (signalIngest.ts)
// owns HTTP, size limits, source lookup, secrets, rate limits, dedupe and
// storage; an adapter only verifies a request and turns its body into
// normalized events. Keep verify/normalize free of Convex APIs (pure apart
// from Web Crypto) so they're unit tested with fixtures.

/** An inbound delivery as the adapter sees it. */
export interface VendorRequest {
  /** Raw body exactly as received (signatures are over these bytes). */
  body: string;
  headers: Headers;
  url: URL;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

/** Thrown by `normalize` for a body it can't read (the route answers 400). */
export class NormalizeError extends Error {}

/** Vendor auto-setup (PostHog, Vercel, Linear): create the vendor webhook. */
export interface VendorSetupInput {
  apiToken: string;
  config: SourceConfig;
  /** Our signing secret for the source (the vendor sends it back or signs with it). */
  secret: string;
  /** Our ingest URL for the source. */
  url: string;
}

export interface VendorSetupResult {
  /** Config to store (e.g. resolved team/project ids), merged over the input config. */
  config?: SourceConfig;
  /** The vendor's id for what we created (used by teardown). */
  externalId: string;
  /**
   * When the vendor generates the signing secret (Vercel returns one), the
   * secret to store instead of ours.
   */
  signingSecret?: string;
}

export interface VendorTeardownInput {
  apiToken: string;
  config: SourceConfig;
  externalId: string;
}

export interface VendorAdapter {
  /**
   * App-level webhooks (GitHub App): one endpoint and one env secret for
   * every workspace; the delivery names the installation it belongs to.
   * Absent for per-source webhooks.
   */
  app?: {
    /** Delivery -> GitHub installation id (null = not for an installation). */
    installationId: (payload: unknown) => number | null;
    /** The shared signing secret from env (undefined = not configured). */
    secret: () => string | undefined;
  };
  /**
   * The vendor's delivery id (dedupe key). Return null when the vendor has
   * none and identical bodies are distinct deliveries (no dedupe); hash the
   * body yourself (`stableHash`) when identical bodies are retries.
   */
  deliveryId: (request: VendorRequest, payload: unknown) => string | null;
  kind: SignalSourceKind;
  /**
   * Body (parsed JSON) -> events. Empty array = nothing to record (pings,
   * event types we ignore). Throw NormalizeError on malformed bodies.
   * Ingestion clamps lengths (signalModel.sanitizeEvent).
   */
  normalize: (
    payload: unknown,
    request: VendorRequest,
    now: number
  ) => NormalizedEvent[];
  /** Creates the vendor-side webhook (auto-setup sources only). */
  setup?: (input: VendorSetupInput) => Promise<VendorSetupResult>;
  /** Removes what `setup` created (best effort, on source removal). */
  teardown?: (input: VendorTeardownInput) => Promise<void>;
  /**
   * Authenticates a delivery (constant-time compare, timestamp tolerance).
   * `secret` is the source's decrypted signing secret, or `app.secret()`.
   */
  verify: (
    request: VendorRequest,
    secret: string,
    now: number
  ) => Promise<VerifyResult>;
}
