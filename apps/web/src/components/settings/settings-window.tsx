import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useCallback, useEffect } from "react";
import { ChatHome } from "#/components/chat/chat-screen.tsx";
import { SettingsNav } from "#/components/settings/settings-nav.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// Desktop app only (DESIGN.md 10.5): Settings is a Preferences window that
// floats over the app instead of a page. Its sections are still routes
// (`/settings/*`), so every link, menu entry and deep link opens the window
// on that section; closing it goes back to the page it was opened from.

const SETTINGS_PREFIX = "/settings";
const FALLBACK_HREF = "/dashboard";

/** The last app page outside Settings: where closing the window returns. */
let returnHref: string | null = null;

const CHAT_HREF = /^\/chat\/(?<id>[^/?#]+)/u;

/** The chat Settings was opened from, if any (else a new chat shows behind). */
const chatBehind = (): Id<"threads"> | undefined =>
  CHAT_HREF.exec(returnHref ?? "")?.groups?.id as Id<"threads"> | undefined;

const isSettingsPath = (pathname: string) =>
  pathname === SETTINGS_PREFIX || pathname.startsWith(`${SETTINGS_PREFIX}/`);

/**
 * Mounted once by the desktop shell: remembers the page behind Settings and
 * opens Settings on Ctrl+, (Cmd+, on macOS), like any desktop app.
 */
export const SettingsWindowHost = () => {
  const { href, pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (!isSettingsPath(pathname)) {
      returnHref = href;
    }
  }, [href, pathname]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey || event.shiftKey || event.key !== ",") {
        return;
      }
      event.preventDefault();
      navigate({ to: SETTINGS_PREFIX });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);
  return null;
};

/** `/settings` layout in the desktop app: the floating Preferences window. */
export const SettingsWindow = () => {
  const navigate = useNavigate();
  const close = useCallback(() => {
    navigate({ href: returnHref ?? FALLBACK_HREF });
  }, [navigate]);
  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        close();
      }
    },
    [close]
  );
  // The window opens on its section, not with a focus ring on the nav.
  const keepFocusOnWindow = useCallback((event: Event) => {
    event.preventDefault();
    (event.currentTarget as HTMLElement | null)?.focus();
  }, []);

  return (
    <>
      {/* Behind the window: the Home chat (the one it was opened from), not an empty page. */}
      <div aria-hidden className="contents" inert>
        <ChatHome chatId={chatBehind()} />
      </div>
      <DialogPrimitive.Root onOpenChange={onOpenChange} open>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="bg-overlay data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed inset-0 z-50 backdrop-blur-[2px] duration-180" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="bg-background shadow-pop data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-97 ease-out-quint fixed top-1/2 left-1/2 z-50 grid h-[min(720px,calc(100vh-48px))] w-[min(1040px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 grid-cols-[236px_minmax(0,1fr)] overflow-hidden rounded-2xl border duration-260 outline-none"
            data-settings-window=""
            onOpenAutoFocus={keepFocusOnWindow}
          >
            <DialogPrimitive.Title className="sr-only">
              Settings
            </DialogPrimitive.Title>
            <SettingsNav inWindow />
            <div className="relative min-w-0 overflow-y-auto">
              <Outlet />
            </div>
            <DialogPrimitive.Close
              aria-label="Close settings"
              className="text-fg-2 hover:bg-surface-2 hover:text-foreground absolute top-3.5 right-3.5 grid size-8 place-items-center rounded-lg outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
            >
              <Icon className="size-4.5" icon={Cancel01Icon} />
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
};
