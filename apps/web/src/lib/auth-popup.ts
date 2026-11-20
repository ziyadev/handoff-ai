// Vendor sign-in popups (integrations and harnesses).

const POPUP_WIDTH = 520;
const POPUP_HEIGHT = 720;

const popupFeatures = () => {
  const left = Math.max(
    0,
    window.screenX + (window.outerWidth - POPUP_WIDTH) / 2
  );
  const top = Math.max(
    0,
    window.screenY + (window.outerHeight - POPUP_HEIGHT) / 2
  );
  return `popup=yes,width=${POPUP_WIDTH},height=${POPUP_HEIGHT},left=${left},top=${top}`;
};

/**
 * Opens a blank sign-in popup named `name`. Call it synchronously in the click
 * handler (popup blockers only allow windows opened by a user gesture), then
 * point it at the vendor once the URL is known. Null when the browser blocked
 * it.
 *
 * The handle is only used to point the window at the vendor. Vendors send
 * Cross-Origin-Opener-Policy, which severs it as soon as the window navigates
 * (`closed` then reads true while the user is still signing in), so it is
 * never used to detect a cancel: the sign-in's status in Convex is.
 */
export const openBlankPopup = (name: string): Window | null => {
  const popup = window.open("about:blank", name, popupFeatures());
  if (popup) {
    popup.document.title = "Connecting…";
  }
  return popup;
};

/**
 * Points a popup from `openBlankPopup` at `url`. False when it was blocked or
 * the user already closed it (still same-origin, so `closed` is reliable).
 */
export const navigatePopup = (popup: Window | null, url: string): boolean => {
  if (popup === null || popup.closed) {
    return false;
  }
  popup.location.href = url;
  return true;
};

/** Opens (or reopens) the popup `name` at `url`; call it from a click. */
export const openPopupAt = (name: string, url: string): boolean =>
  window.open(url, name, popupFeatures()) !== null;

export const closePopup = (popup: Window | null) => {
  if (popup && !popup.closed) {
    popup.close();
  }
};
