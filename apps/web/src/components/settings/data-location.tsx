import { useSyncExternalStore } from "react";
import { CopyButton } from "#/components/harnesses/connect-steps.tsx";
import {
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";

// Desktop app only: where Handoff keeps its data on this computer. The shell
// (apps/desktop, Tauri) runs the local backend in the app's data folder,
// `app_data_dir()` for the bundle id below, and the host logs into `logs/`.

const BUNDLE_ID = "ai.handoff.desktop";

type Platform = "mac" | "windows" | "linux";

const DATA_FOLDERS: Record<Platform, string> = {
  mac: `~/Library/Application Support/${BUNDLE_ID}`,
  windows: `%APPDATA%\\${BUNDLE_ID}`,
  linux: `~/.local/share/${BUNDLE_ID}`,
};

const SEPARATORS: Record<Platform, string> = {
  mac: "/",
  windows: "\\",
  linux: "/",
};

/** `<html data-desktop>` is set before first paint by the desktop shell. */
const readPlatform = (): Platform => {
  const value = document.documentElement.dataset.desktop;
  if (value === "mac" || value === "windows") {
    return value;
  }
  return "linux";
};

const serverPlatform = (): Platform => "linux";

const subscribe = () => () => undefined;

const PathRow = ({
  description,
  path,
  title,
}: {
  description: string;
  path: string;
  title: string;
}) => (
  <SettingsRow
    description={
      <>
        <span className="block">{description}</span>
        <code
          className="bg-surface-2 text-foreground mt-1.5 inline-block max-w-full truncate rounded-md px-1.5 py-0.5 align-middle font-mono text-sm"
          data-selectable
          title={path}
        >
          {path}
        </code>
      </>
    }
    title={title}
  >
    <CopyButton label={`Copy the ${title.toLowerCase()} path`} text={path} />
  </SettingsRow>
);

export const DataLocationSection = () => {
  const platform = useSyncExternalStore(
    subscribe,
    readPlatform,
    serverPlatform
  );
  const folder = DATA_FOLDERS[platform];
  const separator = SEPARATORS[platform];
  return (
    <SettingsSection
      description="Your threads, settings and logs stay on this computer."
      title="Data & logs"
    >
      <PathRow
        description="Handoff's database, secrets and agent workspaces."
        path={folder}
        title="App data"
      />
      <PathRow
        description="What the app wrote while it ran. Attach host.log when you report a problem."
        path={`${folder}${separator}logs`}
        title="Logs"
      />
    </SettingsSection>
  );
};
