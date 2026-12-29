import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  X509Certificate,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { hostname } from "node:os";
import { join } from "node:path";

/**
 * The phone gateway's TLS certificate (phone-gateway.ts): self-signed,
 * made once per computer and kept in `<dataDir>/phone/`. Phones show a
 * "not private" warning the first time (no public CA signs a LAN address);
 * Settings > Phone shows the fingerprint to compare. Encoded here with
 * node:crypto (ECDSA P-256, SHA-256), so no openssl is needed on Windows.
 */

const VALIDITY_DAYS = 397;
/** Made anew this long before it expires. */
const RENEW_BEFORE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const SERIAL_BYTES = 16;
const PEM_LINE = 64;
const UTC_TIME_LAST_YEAR = 2049;

export interface PhoneCert {
  cert: string;
  /** SHA-256 of the DER, `AB:CD:…`. */
  fingerprint: string;
  key: string;
}

// ---- a little DER -----------------------------------------------------------

const lengthBytes = (length: number): number[] => {
  if (length < 0x80) {
    return [length];
  }
  const bytes: number[] = [];
  let rest = length;
  while (rest > 0) {
    bytes.unshift(rest % 0x1_00);
    rest = Math.floor(rest / 0x1_00);
  }
  return [0x80 + bytes.length, ...bytes];
};

const tlv = (tag: number, ...content: Buffer[]): Buffer => {
  const body = Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag, ...lengthBytes(body.length)]), body]);
};

const sequence = (...items: Buffer[]) => tlv(0x30, ...items);
const set = (...items: Buffer[]) => tlv(0x31, ...items);
const octets = (content: Buffer) => tlv(0x04, content);
const utf8 = (text: string) => tlv(0x0c, Buffer.from(text, "utf8"));
const explicit = (index: number, content: Buffer) => tlv(0xa0 + index, content);

const integer = (bytes: Buffer): Buffer => {
  const first = bytes[0] ?? 0;
  // A leading 1 bit would read as negative.
  return tlv(
    0x02,
    first >= 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes
  );
};

const oid = (dotted: string): Buffer => {
  const [first = 0, second = 0, ...rest] = dotted.split(".").map(Number);
  const bytes = [first * 40 + second];
  for (const part of rest) {
    const chunk: number[] = [];
    let value = part;
    do {
      chunk.unshift(value % 0x80);
      value = Math.floor(value / 0x80);
    } while (value > 0);
    for (let index = 0; index < chunk.length - 1; index += 1) {
      chunk[index] = (chunk[index] ?? 0) + 0x80;
    }
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
};

const two = (value: number) => String(value).padStart(2, "0");

/** UTCTime (YYMMDDHHMMSSZ) through 2049, GeneralizedTime after. */
const time = (date: Date): Buffer => {
  const year = date.getUTCFullYear();
  const rest = `${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z`;
  return year <= UTC_TIME_LAST_YEAR
    ? tlv(0x17, Buffer.from(`${String(year).slice(2)}${rest}`))
    : tlv(0x18, Buffer.from(`${year}${rest}`));
};

const ipBytes = (address: string): Buffer =>
  Buffer.from(address.split(".").map(Number));

const ECDSA_SHA256 = "1.2.840.10045.4.3.2";
const COMMON_NAME = "2.5.4.3";
const SUBJECT_ALT_NAME = "2.5.29.17";
const BASIC_CONSTRAINTS = "2.5.29.19";
const EXT_KEY_USAGE = "2.5.29.37";
const SERVER_AUTH = "1.3.6.1.5.5.7.3.1";

const toPem = (label: string, der: Buffer): string => {
  const base64 = der.toString("base64");
  const lines: string[] = [];
  for (let at = 0; at < base64.length; at += PEM_LINE) {
    lines.push(base64.slice(at, at + PEM_LINE));
  }
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
};

export const fingerprintOf = (der: Buffer): string =>
  (
    createHash("sha256")
      .update(der)
      .digest("hex")
      .toUpperCase()
      .match(/../gu) ?? []
  ).join(":");

/** A self-signed server certificate for `addresses` (IPv4) and localhost. */
export const makePhoneCert = (
  addresses: string[],
  now = new Date()
): PhoneCert => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const name = sequence(
    set(
      sequence(
        oid(COMMON_NAME),
        utf8(`Handoff on ${hostname() || "this computer"}`.slice(0, 64))
      )
    )
  );
  const altNames = [
    tlv(0x82, Buffer.from("localhost")),
    ...[...new Set(["127.0.0.1", ...addresses])]
      .filter((address) => isIP(address) === 4)
      .map((address) => tlv(0x87, ipBytes(address))),
  ];
  const serial = randomBytes(SERIAL_BYTES);
  serial[0] = (serial[0] ?? 0) % 0x80 || 1;
  const algorithm = sequence(oid(ECDSA_SHA256));
  const tbs = sequence(
    explicit(0, integer(Buffer.from([2]))),
    integer(serial),
    algorithm,
    name,
    sequence(
      time(new Date(now.getTime() - DAY_MS)),
      time(new Date(now.getTime() + VALIDITY_DAYS * DAY_MS))
    ),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    explicit(
      3,
      sequence(
        sequence(oid(SUBJECT_ALT_NAME), octets(sequence(...altNames))),
        sequence(oid(BASIC_CONSTRAINTS), octets(sequence())),
        sequence(oid(EXT_KEY_USAGE), octets(sequence(oid(SERVER_AUTH))))
      )
    )
  );
  const signature = sign("sha256", tbs, {
    key: privateKey,
    dsaEncoding: "der",
  });
  const der = sequence(tbs, algorithm, tlv(0x03, Buffer.from([0]), signature));
  return {
    cert: toPem("CERTIFICATE", der),
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    fingerprint: fingerprintOf(der),
  };
};

/** The certificate in `<dataDir>/phone/`, made (or renewed) when needed. */
export const loadPhoneCert = (
  dataDir: string,
  addresses: string[]
): PhoneCert => {
  const dir = join(dataDir, "phone");
  const certFile = join(dir, "cert.pem");
  const keyFile = join(dir, "key.pem");
  if (existsSync(certFile) && existsSync(keyFile)) {
    try {
      const cert = readFileSync(certFile, "utf8");
      const parsed = new X509Certificate(cert);
      const renewAt = Date.parse(parsed.validTo) - RENEW_BEFORE_DAYS * DAY_MS;
      if (Date.now() < renewAt) {
        return {
          cert,
          key: readFileSync(keyFile, "utf8"),
          fingerprint: fingerprintOf(parsed.raw),
        };
      }
    } catch {
      // Unreadable: make a new one below.
    }
  }
  const made = makePhoneCert(addresses);
  mkdirSync(dir, { recursive: true });
  writeFileSync(keyFile, made.key, { mode: 0o600 });
  writeFileSync(certFile, made.cert);
  return made;
};
