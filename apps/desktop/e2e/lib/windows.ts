/**
 * Extra app windows for the e2e checks, signed in like the desktop window.
 *
 * The desktop shell has one cookie jar: its windows share the session, so
 * the open link (`/api/desktop/sign-in?key=…`) signs in with the password
 * only when there is no session. A fresh Playwright context per window would
 * sign in again each time, and Better Auth limits /sign-in/email (10 in a
 * row with less than 60 s between them, one bucket for the local host): the
 * run's later windows then land on the Sign in form. So once the run is
 * signed in, every new window starts from that session.
 */
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, BrowserContextOptions, Page } from "playwright";

let signedIn: BrowserContextOptions["storageState"];

/** Keeps `page`'s session (cookies) for the windows opened after this. */
export const rememberSignIn = async (page: Page): Promise<void> => {
  signedIn = await page.context().storageState();
};

/**
 * A new window (its own context, for its size and color scheme) with the
 * remembered session; closing the page closes its context.
 */
export const newWindow = async (
  browser: Browser,
  options: BrowserContextOptions
): Promise<Page> => {
  const context = await browser.newContext({
    ...options,
    storageState: signedIn,
  });
  const page = await context.newPage();
  page.once("close", () => {
    context.close().catch(() => undefined);
  });
  return page;
};
