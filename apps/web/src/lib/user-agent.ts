export type DeviceKind = "desktop" | "mobile" | "tablet";

export interface ParsedUserAgent {
  browser: string;
  device: DeviceKind;
  os: string;
}

// Order matters: Edge/Opera/Samsung UAs also contain "Chrome" and "Safari".
const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//u, "Edge"],
  [/OPR\/|Opera/u, "Opera"],
  [/SamsungBrowser\//u, "Samsung Internet"],
  [/Firefox\/|FxiOS\//u, "Firefox"],
  [/Chrome\/|CriOS\//u, "Chrome"],
  [/Safari\//u, "Safari"],
];

const OPERATING_SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPod/u, "iOS"],
  [/iPad/u, "iPadOS"],
  [/Android/u, "Android"],
  [/Windows/u, "Windows"],
  [/CrOS/u, "ChromeOS"],
  [/Mac OS X|Macintosh/u, "macOS"],
  [/Linux/u, "Linux"],
];

const TABLET_RE = /iPad|Tablet|Android(?!.*Mobile)/u;
const MOBILE_RE = /Mobi|iPhone|iPod|Android/u;

const matchFirst = (ua: string, table: [RegExp, string][]) =>
  table.find(([re]) => re.test(ua))?.[1];

/**
 * Small, dependency-free user-agent summary for the sessions list
 * ("Chrome on Windows"). Unknown parts fall back to generic labels.
 */
export const parseUserAgent = (
  ua: string | null | undefined
): ParsedUserAgent => {
  const value = ua ?? "";
  let device: DeviceKind = "desktop";
  if (TABLET_RE.test(value)) {
    device = "tablet";
  } else if (MOBILE_RE.test(value)) {
    device = "mobile";
  }
  return {
    browser: matchFirst(value, BROWSERS) ?? "Unknown browser",
    os: matchFirst(value, OPERATING_SYSTEMS) ?? "unknown OS",
    device,
  };
};
