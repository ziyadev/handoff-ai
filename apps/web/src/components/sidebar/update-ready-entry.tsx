import { Download04Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { Icon } from "#/components/ui/icon.tsx";
import {
  SidebarMenuButton,
  SidebarMenuItem,
} from "#/components/ui/sidebar.tsx";
import { useAppUpdate } from "#/lib/desktop-updates.ts";

/**
 * Desktop app: a quiet footer row once an update is downloaded, linking to
 * Settings > About & updates (Restart now). Nothing otherwise.
 */
export const UpdateReadyEntry = () => {
  const update = useAppUpdate();
  if (update?.status.state !== "ready") {
    return null;
  }
  const label = `Update to ${update.status.version}`;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild tooltip={`${label}: restart to finish`}>
        <Link className="text-primary" to="/settings/updates">
          <Icon icon={Download04Icon} />
          <span>{label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
};
