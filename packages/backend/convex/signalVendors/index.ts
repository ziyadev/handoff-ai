import type { SignalSourceKind } from "../signalModel";
import type { VendorAdapter } from "./types";
import { webhookAdapter } from "./webhook";

// Registry of signal vendor adapters by source kind. Ingestion looks the
// adapter up here; a kind without an adapter answers 404 (`/signals/in`) and
// can't be connected. Add a vendor: implement VendorAdapter in
// `./<vendor>.ts` and list it below.

export const VENDOR_ADAPTERS: Partial<Record<SignalSourceKind, VendorAdapter>> =
  {
    webhook: webhookAdapter,
  };

export const adapterFor = (kind: SignalSourceKind): VendorAdapter | null =>
  VENDOR_ADAPTERS[kind] ?? null;
