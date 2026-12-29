import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  Download04Icon,
  InformationCircleIcon,
  RefreshIcon,
  RepeatIcon,
} from "@hugeicons/core-free-icons";
import { createFileRoute } from "@tanstack/react-router";
import { cn } from "cn";
import { useEffect, useState } from "react";
import { CrashReportsSection } from "#/components/settings/crash-reports.tsx";
import {
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import {
  requestUpdateRestart,
  useRestartState,
} from "#/components/sidebar/app-update.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Progress } from "#/components/ui/progress.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { UpdateView } from "#/lib/desktop-updates.ts";
import {
  checkForUpdates,
  describeUpdate,
  setAutoInstall,
  useAppUpdate,
  useAutoInstall,
} from "#/lib/desktop-updates.ts";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/settings/updates")({
  head: () => ({ meta: seo({ title: "About & updates" }) }),
  component: UpdatesPage,
});

const toneIcon: Record<UpdateView["tone"], AppIcon> = {
  neutral: InformationCircleIcon,
  success: CheckmarkCircle02Icon,
  attention: Download04Icon,
  error: Alert02Icon,
};

const toneClass: Record<UpdateView["tone"], string> = {
  neutral: "text-fg-3",
  success: "text-green",
  attention: "text-primary",
  error: "text-red",
};

/** "checked 2 min ago" stays current while the page is open. */
const NOW_TICK_MS = 30_000;

const useNow = () => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
};

const UpdateActions = ({ view }: { view: UpdateView }) => {
  const { notice, restarting, waiting } = useRestartState();
  if (view.canRestart) {
    return (
      <div className="flex flex-col items-start gap-1.5">
        <Button disabled={restarting || waiting} onClick={requestUpdateRestart}>
          <Icon icon={RepeatIcon} />
          {waiting ? "Updates when agents finish" : "Restart to update"}
        </Button>
        {notice ? (
          <p className="text-fg-2 text-xs" role="status">
            {notice}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <Button disabled={!view.canCheck} onClick={checkForUpdates}>
      <Icon className={cn(view.busy && "animate-spin")} icon={RefreshIcon} />
      Check now
    </Button>
  );
};

const UpdateStatusRow = ({ view }: { view: UpdateView }) => (
  <div className="border-divider border-b py-3.5" role="status">
    <div className="flex items-start gap-2.5">
      <Icon
        className={cn("mt-0.5 size-4 shrink-0", toneClass[view.tone])}
        icon={toneIcon[view.tone]}
      />
      <p
        className={cn("min-w-0 text-base", view.tone === "error" && "text-red")}
      >
        {view.summary}
      </p>
    </div>
    {view.percent === null ? null : (
      <Progress
        aria-label="Download progress"
        className="mt-3 h-1.5"
        value={view.percent}
      />
    )}
    {view.notes.length > 0 ? (
      <ul className="bg-surface-2 text-fg-2 mt-3 flex list-disc flex-col gap-1 rounded-lg py-2.5 pr-3 pl-7 text-sm">
        {view.notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    ) : null}
  </div>
);

const AUTO_INSTALL_ID = "auto-install-updates";

function UpdatesPage() {
  const update = useAppUpdate();
  const now = useNow();
  const autoInstall = useAutoInstall();
  const view = update ? describeUpdate(update, now) : null;
  return (
    <SettingsPage
      description="The version of Handoff on this computer, and its updates."
      title="About & updates"
    >
      <SettingsSection title="Version">
        <SettingsRow
          description={
            update
              ? "Installed on this computer."
              : "Shown in the Handoff desktop app."
          }
          title="Handoff"
        >
          <span className="text-fg-2 font-mono text-base" data-selectable="">
            {update?.currentVersion || "—"}
          </span>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        description="Handoff checks for updates every few minutes and downloads them in the background. Restarting never stops an agent mid-step."
        title="Updates"
      >
        {view ? (
          <>
            <UpdateStatusRow view={view} />
            <SettingsRow
              description="Only once you've been away from the computer for 10 minutes, with no game, video or fullscreen app open and no agent working. It installs silently and reopens where you were. Otherwise updates install when you quit."
              htmlFor={AUTO_INSTALL_ID}
              title="Install updates automatically while you're away"
            >
              <Switch
                checked={autoInstall}
                id={AUTO_INSTALL_ID}
                onCheckedChange={setAutoInstall}
              />
            </SettingsRow>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <UpdateActions view={view} />
            </div>
          </>
        ) : (
          <SettingsNote className="mt-3">
            Updates are checked and installed by the Handoff desktop app. Open
            this page there to see your version and update.
          </SettingsNote>
        )}
      </SettingsSection>
      {IS_DESKTOP ? <CrashReportsSection /> : null}
    </SettingsPage>
  );
}
