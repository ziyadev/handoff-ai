// Paths and links agents hand people (artifacts, UI blocks). Pure.

export const URL_MAX = 2048;
const WINDOWS_PATH = /^[A-Za-z]:\//u;
const HTTP_URL = /^https?:\/\//iu;

/** A full path on this computer (forward slashes on Windows too). */
export const isAbsolutePath = (path: string): boolean =>
  path.startsWith("/") || WINDOWS_PATH.test(path);

/** An http(s) link, nothing else (no javascript:, file:, data:). */
export const isWebUrl = (url: string): boolean => {
  if (!HTTP_URL.test(url) || url.length > URL_MAX) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};
