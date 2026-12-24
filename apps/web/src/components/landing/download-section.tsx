import {
  AppleIcon,
  ArrowRight02Icon,
  ComputerTerminal01Icon,
  Download04Icon,
  WindowsNewIcon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type {
  DesktopDownload,
  DesktopPlatform,
} from "#/components/landing/downloads.ts";
import {
  ALL_RELEASES_URL,
  DESKTOP_DOWNLOADS,
  installerUrl,
  useDesktopPlatform,
} from "#/components/landing/downloads.ts";
import { Section, SectionHeader } from "#/components/landing/section.tsx";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";

const PLATFORM_ICONS: Record<DesktopPlatform, AppIcon> = {
  mac: AppleIcon,
  windows: WindowsNewIcon,
  linux: ComputerTerminal01Icon,
};

/**
 * The main download call to action: the installer for the visitor's OS, or
 * a jump to the download section when the OS is unknown (and on the server).
 */
export const DownloadButton = ({ className }: { className?: string }) => {
  const platform = useDesktopPlatform();
  const download = DESKTOP_DOWNLOADS.find(
    (entry) => entry.platform === platform
  );
  const installer = download?.installers[0];
  if (!(download && installer)) {
    return (
      <Button asChild className={className} size="lg">
        <Link hash="download" to="/">
          <Icon icon={Download04Icon} />
          Download the app
        </Link>
      </Button>
    );
  }
  return (
    <Button asChild className={className} size="lg">
      <a download href={installerUrl(installer.file)}>
        <Icon icon={PLATFORM_ICONS[download.platform]} />
        Download for {download.name}
      </a>
    </Button>
  );
};

/** Hero and closing calls to action: the installer, or the web app. */
export const DownloadCtas = ({ className }: { className?: string }) => {
  const isAuthenticated = useIsAuthenticated();
  return (
    <div className={cn("flex flex-wrap justify-center gap-2", className)}>
      <DownloadButton />
      <Button asChild size="lg" variant="secondary">
        <Link to={isAuthenticated ? "/dashboard" : "/sign-up"}>
          {isAuthenticated ? "Open dashboard" : "Use in the browser"}
          <Icon icon={ArrowRight02Icon} />
        </Link>
      </Button>
    </div>
  );
};

const PlatformCard = ({
  download,
  isCurrent,
}: {
  download: DesktopDownload;
  isCurrent: boolean;
}) => (
  <li
    className={cn(
      "bg-card flex flex-col rounded-lg border p-5",
      isCurrent && "border-primary"
    )}
  >
    <div className="flex items-center gap-2">
      <Icon
        className="text-fg-2 size-5"
        icon={PLATFORM_ICONS[download.platform]}
      />
      <h3 className="text-base font-semibold">{download.name}</h3>
      {isCurrent ? (
        <span className="text-fg-3 text-2xs ml-auto">Your computer</span>
      ) : null}
    </div>
    <p className="text-fg-2 mt-1 text-sm leading-[1.5]">{download.note}</p>
    <ul className="mt-4 flex flex-col gap-2">
      {download.installers.map((installer, index) => (
        <li key={installer.file}>
          <Button
            asChild
            className="w-full justify-start"
            variant={isCurrent && index === 0 ? "default" : "secondary"}
          >
            <a download href={installerUrl(installer.file)}>
              <Icon icon={Download04Icon} />
              {installer.label}
            </a>
          </Button>
        </li>
      ))}
    </ul>
  </li>
);

export const DownloadSection = () => {
  const platform = useDesktopPlatform();
  return (
    <Section id="download" labelledBy="download-title">
      <SectionHeader
        eyebrow="Desktop app"
        id="download-title"
        lead="Everything runs on your computer: the board, the orchestrator and the coding agents. Sign in with your Claude or ChatGPT subscription; no API keys, no cloud account."
        title="Download Handoff."
      />
      <ul className="mt-10 grid gap-4 sm:grid-cols-3">
        {DESKTOP_DOWNLOADS.map((download) => (
          <PlatformCard
            download={download}
            isCurrent={download.platform === platform}
            key={download.platform}
          />
        ))}
      </ul>
      <p className="text-fg-3 mt-6 text-sm">
        Open the installer and follow the steps; the first launch takes about a
        minute.{" "}
        <a
          className="text-fg-2 hover:text-foreground underline underline-offset-2"
          href={ALL_RELEASES_URL}
          rel="noopener noreferrer"
          target="_blank"
        >
          Release notes and older versions
        </a>
      </p>
    </Section>
  );
};
