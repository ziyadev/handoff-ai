import { createFileRoute, redirect } from "@tanstack/react-router";
import { SETTINGS_HOME } from "#/components/settings/settings-nav.tsx";

// /settings has no page of its own; land on the first section (DESIGN.md
// 10.2): Profile on the web, General in the desktop app.
export const Route = createFileRoute("/_app/settings/")({
  beforeLoad: () => {
    throw redirect({ to: SETTINGS_HOME });
  },
});
