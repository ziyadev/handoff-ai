/** Workers-only APIs the runtime uses, for Bun / Node. */
import { timingSafeEqual } from "node:crypto";

type SubtleWithTimingSafeEqual = SubtleCrypto & {
  timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean;
};

const view = (value: ArrayBufferView | ArrayBuffer): Uint8Array =>
  value instanceof ArrayBuffer
    ? new Uint8Array(value)
    : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);

export const installPolyfills = (): void => {
  const subtle = crypto.subtle as SubtleWithTimingSafeEqual;
  if (typeof subtle.timingSafeEqual !== "function") {
    subtle.timingSafeEqual = (a, b) => timingSafeEqual(view(a), view(b));
  }
};
