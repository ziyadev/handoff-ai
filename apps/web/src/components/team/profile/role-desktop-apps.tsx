import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { ToggleRow } from "#/components/agent-roles/edit-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import {
  useDesktopAppsActions,
  useDesktopAppsStatus,
  useSetDesktopApps,
} from "#/lib/desktop-apps.ts";
import { errorMessage } from "#/lib/repositories.ts";
import type { AgentRoleView } from "#/lib/team-types.ts";

// "Can use apps on this computer" (desktop app, docs/desktop.md): off until
// a person turns it on for this agent. Below it, in plain words, what the
// computer itself asks for, with a button to its setting.

const STOP_SHORTCUT = "Ctrl+Alt+Esc";

/** What the computer asks for before Handoff can see and use apps. */
const PERMISSION_WORDS: Readonly<Record<string, string>> = {
  darwin:
    "Your Mac asks you once to allow Handoff in System Settings > Privacy & Security: Accessibility lets it read and click in apps, Screen Recording lets it take screenshots of them.",
  linux:
    "Handoff reads apps through the desktop's accessibility support; turning this on switches that on if it is off.",
  win32:
    "Windows needs no extra permission. Apps you run as administrator stay out of reach.",
};

const PermissionHelp = ({ platform }: { platform: string }) => {
  const { openSettings, pending } = useDesktopAppsActions();
  const openAccessibility = useCallback(() => {
    openSettings("accessibility").catch(() => undefined);
  }, [openSettings]);
  const openScreen = useCallback(() => {
    openSettings("screen").catch(() => undefined);
  }, [openSettings]);
  const words = PERMISSION_WORDS[platform];
  if (!words) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2 px-3.5 pb-3">
      <p className="text-fg-2 text-xs">{words}</p>
      {platform === "darwin" ? (
        <div className="flex flex-wrap gap-1.5">
          <Button
            disabled={pending === "settings"}
            onClick={openAccessibility}
            size="sm"
            variant="outline"
          >
            Open Accessibility
          </Button>
          <Button
            disabled={pending === "settings"}
            onClick={openScreen}
            size="sm"
            variant="outline"
          >
            Open Screen Recording
          </Button>
        </div>
      ) : null}
    </div>
  );
};

const StoppedNotice = () => {
  const { pending, resume } = useDesktopAppsActions();
  return (
    <div className="border-divider flex items-center gap-3 border-t px-3.5 py-2.5">
      <p className="text-fg-2 min-w-0 flex-1 text-xs">
        Someone pressed Stop: no agent uses apps until you turn it back on.
      </p>
      <Button
        disabled={pending === "resume"}
        onClick={resume}
        size="sm"
        variant="outline"
      >
        Turn back on
      </Button>
    </div>
  );
};

export const RoleDesktopApps = ({ role }: { role: AgentRoleView }) => {
  const id = useId();
  const setDesktopApps = useSetDesktopApps();
  const status = useDesktopAppsStatus();
  const { openSettings } = useDesktopAppsActions();
  const [saving, setSaving] = useState(false);
  const on = role.desktopApps === true;
  const platform = status.data?.platform ?? "";
  const change = useCallback(
    (next: boolean) => {
      setSaving(true);
      if (next && platform === "linux") {
        // Switches the desktop's accessibility support on (no prompt).
        openSettings("accessibility").catch(() => undefined);
      }
      setDesktopApps({ id: role._id, on: next })
        .catch((error: unknown) => {
          toast.error(errorMessage(error, "That didn't save."));
        })
        .finally(() => {
          setSaving(false);
        });
    },
    [openSettings, platform, role._id, setDesktopApps]
  );
  const unavailable =
    status.data && !status.data.available ? status.data.reason : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">Apps on this computer</p>
      <div className="overflow-hidden rounded-xl border">
        <ul>
          <ToggleRow
            control={
              <Switch
                checked={on}
                disabled={saving}
                id={id}
                onCheckedChange={change}
              />
            }
            description={`It can open, read and type in your apps (Excel, WhatsApp, your accounting app) when no connection can do the job. A bar shows while it works; press Stop or ${STOP_SHORTCUT} to stop it at once. It waits while you type or move the mouse, and checks your Ask me first list.`}
            id={id}
            title="Can use apps on this computer"
          />
        </ul>
        {on ? <PermissionHelp platform={platform} /> : null}
        {on && unavailable ? (
          <p className="text-red px-3.5 pb-3 text-xs">{unavailable}</p>
        ) : null}
        {status.data?.stopped ? <StoppedNotice /> : null}
      </div>
    </div>
  );
};
