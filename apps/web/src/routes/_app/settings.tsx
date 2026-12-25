import { createFileRoute, Outlet } from "@tanstack/react-router";
import { SettingsNav } from "#/components/settings/settings-nav.tsx";
import { SettingsWindow } from "#/components/settings/settings-window.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { seo } from "#/lib/seo.ts";

// DESIGN.md 10.1: the main sidebar stays; settings adds an inner 220px nav
// column and renders each section as its own child route. The desktop app
// floats the same sections in a Preferences window instead (DESIGN.md 10.5).
export const Route = createFileRoute("/_app/settings")({
  head: () => ({ meta: seo({ title: "Settings" }) }),
  component: SettingsLayout,
});

function SettingsLayout() {
  if (IS_DESKTOP) {
    return <SettingsWindow />;
  }
  return (
    <div className="max-nav:grid-cols-[minmax(0,1fr)] max-nav:grid-rows-[auto_minmax(0,1fr)] grid h-full grid-cols-[240px_minmax(0,1fr)]">
      <SettingsNav />
      <div className="min-w-0 overflow-y-auto">
        <Outlet />
      </div>
    </div>
  );
}
