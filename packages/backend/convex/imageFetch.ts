// Fetching pictures from the public web for profile photos and workspace
// logos. The addresses come partly from people (an email domain, a GitHub
// username), so every hop is checked: https on the default port, a real public
// hostname, an allowed host, a small body and a deadline for the whole trip.
// What a file is is decided by its first bytes, never by its headers.
//
// A public name could still resolve to a private address. The runtime has no
// DNS, but https with certificate checks means such a host would also need a
// valid certificate for that public name, and only image bytes ever leave here.

const MAX_REDIRECTS = 3;
export const FETCH_TIMEOUT_MS = 6000;
export const MAX_FETCHED_IMAGE_BYTES = 512 * 1024;
const MAX_HTML_BYTES = 256 * 1024;
const USER_AGENT = "Mozilla/5.0 (compatible; HandoffLogoFetcher/1.0)";
const MIN_EDGE = 32;
const MAX_EDGE = 4096;
const MAX_HOSTNAME = 253;
const MAX_ICON_TRIES = 5;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const TOP_LEVEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/u;

/** Names that never belong to the public internet (RFC 2606, 6761, 6762, 8375). */
const INTERNAL_TLDS = new Set([
  "alt",
  "arpa",
  "corp",
  "example",
  "home",
  "internal",
  "intranet",
  "invalid",
  "lan",
  "local",
  "localdomain",
  "localhost",
  "mail",
  "onion",
  "private",
  "test",
]);

/** A DNS name on the public internet: no IPs, single labels or internal TLDs. */
export const isPublicHostname = (hostname: string): boolean => {
  if (hostname.length > MAX_HOSTNAME) {
    return false;
  }
  const labels = hostname.split(".");
  const tld = labels.at(-1) ?? "";
  return (
    labels.length >= 2 &&
    labels.every((label) => LABEL.test(label)) &&
    TOP_LEVEL.test(tld) &&
    !INTERNAL_TLDS.has(tld)
  );
};

export type HostRule = (hostname: string) => boolean;

/** The site itself and its subdomains ("acme.com" allows "www.acme.com"). */
export const sameSite =
  (site: string): HostRule =>
  (hostname) =>
    hostname === site || hostname.endsWith(`.${site}`);

/** GitHub's own picture hosts. */
export const githubImageHost: HostRule = (hostname) =>
  hostname === "github.com" || hostname === "avatars.githubusercontent.com";

/** The parsed URL when it may be fetched, else null. */
export const safeUrl = (
  raw: string,
  allow: HostRule,
  base?: URL
): URL | null => {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  const allowed =
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    isPublicHostname(url.hostname) &&
    allow(url.hostname);
  return allowed ? url : null;
};

interface Fetched {
  bytes: Uint8Array<ArrayBuffer>;
  url: URL;
}

/** Reads at most `max` bytes; past that, null or (with `cut`) the first part. */
const readCapped = async (
  response: Response,
  max: number,
  cut: boolean
): Promise<Uint8Array<ArrayBuffer> | null> => {
  const declared = Number(response.headers.get("content-length"));
  if (!cut && declared > max) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) {
    return null;
  }
  const out = new Uint8Array(max);
  let size = 0;
  let chunk = await reader.read();
  while (!chunk.done) {
    const room = max - size;
    out.set(chunk.value.subarray(0, room), size);
    if (chunk.value.length > room) {
      // biome-ignore lint/performance/noAwaitInLoops: a stream is read in order.
      await reader.cancel();
      return cut ? out : null;
    }
    size += chunk.value.length;
    chunk = await reader.read();
  }
  return out.slice(0, size);
};

/** GET with every redirect checked against the same rules. Null on any refusal. */
const fetchChecked = async (
  start: URL,
  allow: HostRule,
  signal: AbortSignal,
  limit: { cut: boolean; max: number }
): Promise<Fetched | null> => {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: redirects are sequential.
    const response = await fetch(url.href, {
      headers: { "User-Agent": USER_AGENT },
      redirect: "manual",
      signal,
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      const next = safeUrl(location, allow, url);
      if (!next) {
        return null;
      }
      url = next;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const bytes = await readCapped(response, limit.max, limit.cut);
    return bytes ? { bytes, url } : null;
  }
  return null;
};

const startsWith = (bytes: Uint8Array, magic: readonly number[], at = 0) =>
  magic.every((byte, index) => bytes[at + index] === byte);

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const GIF = [0x47, 0x49, 0x46, 0x38];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];
const ICO = [0x00, 0x00, 0x01, 0x00];
const ICO_HEADER = 6;
const ICO_ENTRY = 16;
const MAX_ICO_ENTRIES = 32;

/** Largest edge in an .ico directory (a stored 0 means 256). */
const icoEdge = (bytes: Uint8Array): number => {
  const count = Math.min(bytes[4] ?? 0, MAX_ICO_ENTRIES);
  let edge = 0;
  for (let index = 0; index < count; index += 1) {
    edge = Math.max(edge, bytes[ICO_HEADER + index * ICO_ENTRY] || 256);
  }
  return edge;
};

/**
 * The raster type of a file from its first bytes, or null: anything else
 * (SVG, HTML, ...), and PNG or ICO files too small to serve as a logo or
 * absurdly large.
 */
export const sniffImage = (bytes: Uint8Array): string | null => {
  if (startsWith(bytes, PNG) && bytes.length > 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    const fits =
      Math.min(width, height) >= MIN_EDGE &&
      Math.max(width, height) <= MAX_EDGE;
    return fits ? "image/png" : null;
  }
  if (startsWith(bytes, JPEG)) {
    return "image/jpeg";
  }
  if (startsWith(bytes, GIF)) {
    return "image/gif";
  }
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) {
    return "image/webp";
  }
  if (startsWith(bytes, ICO) && icoEdge(bytes) >= MIN_EDGE) {
    return "image/x-icon";
  }
  return null;
};

const imageFrom = async (
  url: URL,
  allow: HostRule,
  signal: AbortSignal
): Promise<Blob | null> => {
  const file = await fetchChecked(url, allow, signal, {
    cut: false,
    max: MAX_FETCHED_IMAGE_BYTES,
  });
  const type = file ? sniffImage(file.bytes) : null;
  return file && type ? new Blob([file.bytes], { type }) : null;
};

/** One picture from an allowed host, or null for any refusal or failure. */
export const fetchImage = async (
  raw: string,
  allow: HostRule
): Promise<Blob | null> => {
  const url = safeUrl(raw, allow);
  if (!url) {
    return null;
  }
  try {
    return await imageFrom(url, allow, AbortSignal.timeout(FETCH_TIMEOUT_MS));
  } catch {
    return null;
  }
};

const LINK_TAG = /<link\b[^>]{1,2000}>/giu;
const ATTRIBUTE =
  /\b(?<name>rel|href|sizes|type)\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s"'>]+))/giu;
const ICON_REL = /(?:^|\s)(?:icon|apple-touch-icon(?:-precomposed)?)(?:\s|$)/iu;
const APPLE_REL = /apple-touch-icon/iu;
const FIRST_SIZE = /^(?<edge>\d{1,4})x/iu;
const SVG_FILE = /\.svg(?:[?#]|$)/iu;
const AMPERSAND = /&amp;/giu;
const APPLE_DEFAULT_EDGE = 180;
const ICON_DEFAULT_EDGE = 32;

/** Raster icons a page declares, largest first. */
export const iconLinks = (html: string): string[] => {
  const found: { edge: number; href: string }[] = [];
  for (const [tag] of html.matchAll(LINK_TAG)) {
    const attributes = new Map<string, string>();
    for (const { groups } of tag.matchAll(ATTRIBUTE)) {
      attributes.set(
        (groups?.name ?? "").toLowerCase(),
        groups?.double ?? groups?.single ?? groups?.bare ?? ""
      );
    }
    const rel = attributes.get("rel") ?? "";
    const href = (attributes.get("href") ?? "").replace(AMPERSAND, "&");
    const isSvg =
      SVG_FILE.test(href) || (attributes.get("type") ?? "").includes("svg");
    if (!href || isSvg || !ICON_REL.test(rel)) {
      continue;
    }
    const size = FIRST_SIZE.exec(attributes.get("sizes") ?? "")?.groups?.edge;
    const fallback = APPLE_REL.test(rel)
      ? APPLE_DEFAULT_EDGE
      : ICON_DEFAULT_EDGE;
    found.push({ edge: size ? Number(size) : fallback, href });
  }
  return found.sort((a, b) => b.edge - a.edge).map((icon) => icon.href);
};

/** Mail providers: a person's address there says nothing about their company. */
const MAIL_PROVIDERS = new Set(
  `gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com
   ymail.com rocketmail.com icloud.com me.com mac.com aol.com proton.me
   protonmail.com pm.me gmx.com gmx.net gmx.de web.de t-online.de mail.com
   mail.ru yandex.com yandex.ru zoho.com zohomail.com fastmail.com fastmail.fm
   hey.com tutanota.com tuta.io tuta.com duck.com hushmail.com qq.com 163.com
   126.com sina.com naver.com daum.net hanmail.net orange.fr free.fr
   laposte.net wanadoo.fr libero.it comcast.net verizon.net att.net sbcglobal.net
   mailinator.com guerrillamail.com 10minutemail.com yopmail.com`.split(/\s+/u)
);
const MAIL_BRANDS = /^(?:yahoo|hotmail|outlook|live|gmx|yandex)\./u;

/** The company domain of an email address, or null (free mail, not public). */
export const companyDomain = (email: string): string | null => {
  const domain = email
    .slice(email.lastIndexOf("@") + 1)
    .trim()
    .toLowerCase();
  const isCompany =
    email.includes("@") &&
    isPublicHostname(domain) &&
    !MAIL_PROVIDERS.has(domain) &&
    !MAIL_BRANDS.test(domain);
  return isCompany ? domain : null;
};

/**
 * A company site's icon: what its home page declares, then the well-known
 * paths. Everything has to come from the site or its subdomains.
 */
export const fetchSiteIcon = async (domain: string): Promise<Blob | null> => {
  const allow = sameSite(domain);
  const home = safeUrl(`https://${domain}/`, allow);
  if (!home) {
    return null;
  }
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS * 2);
  const page = await fetchChecked(home, allow, signal, {
    cut: true,
    max: MAX_HTML_BYTES,
  }).catch(() => null);
  const base = page?.url ?? home;
  const declared = page ? iconLinks(new TextDecoder().decode(page.bytes)) : [];
  const candidates = new Set(
    [
      ...declared.slice(0, MAX_ICON_TRIES),
      "/apple-touch-icon.png",
      "/favicon.ico",
    ].flatMap((href) => safeUrl(href, allow, base)?.href ?? [])
  );
  for (const href of candidates) {
    // biome-ignore lint/performance/noAwaitInLoops: best candidate first; stop at the first real image.
    const image = await imageFrom(new URL(href), allow, signal).catch(
      () => null
    );
    if (image) {
      return image;
    }
  }
  return null;
};
