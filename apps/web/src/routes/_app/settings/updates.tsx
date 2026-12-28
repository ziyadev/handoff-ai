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
import { useConvex } from "convex/react";
import { useCallback, useState } from "react";
import {
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Progress } from "#/components/ui/progress.tsx";
import type { UpdateView } from "#/lib/desktop-updates.ts";
import {
  checkForUpdates,
  describeUpdate,
  downloadUpdate,
  restartToUpdate,
  useAppUpdate,
} from "#/lib/desktop-updates.ts";
import {
  confirmDropping,
  pendingSendCount,
  pendingSendsWarning,
  waitForSends,
} from "#/lib/pending-sends.ts";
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

/** How long "Restart now" waits for unsent messages before asking. */
const RESTART_SEND_WAIT_MS = 5000;

const UpdateActions = ({ view }: { view: UpdateView }) => {
  const [restarting, setRestarting] = useState(false);
  const convex = useConvex();
  const onRestart = useCallback(async () => {
    setRestarting(true);
    // A restart drops messages still waiting to send: give them a moment,
    // then ask.
    const sent = await waitForSends(convex, RESTART_SEND_WAIT_MS);
    const count = pendingSendCount(convex);
    if (
      !sent &&
      count > 0 &&
      !confirmDropping(pendingSendsWarning(count, "restart"))
    ) {
      setRestarting(false);
      return;
    }
    await restartToUpdate();
    setRestarting(false);
  }, [convex]);
  if (view.canRestart) {
    return (
      <Button disabled={restarting} onClick={onRestart}>
        <Icon icon={RepeatIcon} />
        {restarting ? "Restarting…" : "Restart now"}
      </Button>
    );
  }
  return (
    <>
      <Button
        disabled={!view.canCheck}
        onClick={checkForUpdates}
        variant={view.canDownload ? "outline" : "default"}
      >
        <Icon className={cn(view.busy && "animate-spin")} icon={RefreshIcon} />
        Check for updates
      </Button>
      {view.canDownload ? (
        <Button onClick={downloadUpdate}>
          <Icon icon={Download04Icon} />
          Download & install
        </Button>
      ) : null}
    </>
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
    {view.notes ? (
      <div className="bg-surface-2 text-fg-2 mt-3 max-h-60 overflow-y-auto rounded-lg px-3 py-2.5 text-sm whitespace-pre-wrap">
        {view.notes}
      </div>
    ) : null}
  </div>
);

function UpdatesPage() {
  const update = useAppUpdate();
  const view = update ? describeUpdate(update.status) : null;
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
        description="Handoff checks for updates shortly after it starts and every few hours, and downloads them in the background."
        title="Updates"
      >
        {view ? (
          <>
            <UpdateStatusRow view={view} />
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
    </SettingsPage>
  );
}
