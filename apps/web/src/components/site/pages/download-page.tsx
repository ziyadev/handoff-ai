import {
  AppleIcon,
  ComputerTerminal01Icon,
  Download04Icon,
  WindowsNewIcon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { Band, PageIntro } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";
import type {
  DesktopDownload,
  DesktopPlatform,
} from "#/components/site/downloads.ts";
import {
  ALL_RELEASES_URL,
  DESKTOP_DOWNLOADS,
  installerUrl,
  useDesktopPlatform,
} from "#/components/site/downloads.ts";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_STATIC_SITE } from "#/lib/static-site.ts";

const PLATFORM_ICONS: Record<DesktopPlatform, AppIcon> = {
  linux: ComputerTerminal01Icon,
  mac: AppleIcon,
  windows: WindowsNewIcon,
};

const FIRST_OPEN: Record<DesktopPlatform, string> = {
  linux:
    "AppImage: allow it to run as a program, then open it. Debian and Ubuntu: open the .deb.",
  mac: "The app isn't signed by Apple yet. Right-click it and choose Open the first time.",
  windows:
    "SmartScreen may stop it, because it isn't signed yet. Choose More info, then Run anyway.",
};

const Platform = ({
  download,
  isCurrent,
}: {
  download: DesktopDownload;
  isCurrent: boolean;
}) => (
  <li className="nav:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_auto] grid items-center gap-x-10 gap-y-5 border-t border-[var(--site-line)] py-10">
    <div className="flex items-center gap-5">
      <Icon
        className="size-11 shrink-0"
        icon={PLATFORM_ICONS[download.platform]}
      />
      <div>
        <h3 className="site-title !text-5xl text-balance max-sm:!text-4xl">
          {download.name}
        </h3>
        {isCurrent ? (
          <p className="mt-1.5 font-medium text-[var(--site-link)]">
            This is your computer
          </p>
        ) : null}
      </div>
    </div>
    <p className="max-w-[30em] text-[17px] leading-[1.5] text-[var(--site-soft)]">
      {download.note} {FIRST_OPEN[download.platform]}
    </p>
    <div className="nav:w-64 flex flex-col gap-2.5">
      {download.installers.map((installer, index) => (
        <a
          className="site-button"
          data-quiet={isCurrent && index === 0 ? undefined : ""}
          download
          href={installerUrl(installer.file)}
          key={installer.file}
        >
          <Icon className="size-4.5" icon={Download04Icon} />
          {installer.label}
        </a>
      ))}
    </div>
  </li>
);

const AFTER: readonly { body: string; title: string }[] = [
  {
    title: "It sets itself up",
    body: "The first launch takes about a minute. The database, the board and the agent runtime are all in the box.",
  },
  {
    title: "It stays on your computer",
    body: "Your account and your threads are stored in the app's own folder. Delete that folder to start over.",
  },
  {
    title: "It keeps itself fresh",
    body: "New versions download in the background and install when you restart the app.",
  },
];

export const DownloadPage = () => {
  const platform = useDesktopPlatform();
  return (
    <PublicShell>
      <PageIntro
        figure={<Character id="release" state="working" />}
        lead="The whole of Handoff in one app. No server to rent, no key to buy. Bring your Claude or ChatGPT plan and a repository."
        title="Put a crew on your computer."
        tone="orange"
      />
      <Band className="!pt-16" labelledBy="installers-title">
        <h2 className="sr-only" id="installers-title">
          Installers
        </h2>
        <ul className="border-b border-[var(--site-line)] [&>li:first-child]:border-t-0">
          {DESKTOP_DOWNLOADS.map((download) => (
            <Platform
              download={download}
              isCurrent={download.platform === platform}
              key={download.platform}
            />
          ))}
        </ul>
        <p className="mt-8 text-[17px] text-[var(--site-soft)]">
          Older versions are on{" "}
          <a
            className="font-medium text-[var(--site-text)] underline underline-offset-4"
            href={ALL_RELEASES_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            GitHub
          </a>
          .
          {IS_STATIC_SITE ? null : (
            <>
              {" "}
              Don't want to install anything?{" "}
              <Link
                className="font-medium text-[var(--site-text)] underline underline-offset-4"
                to="/sign-up"
              >
                Use it in the browser
              </Link>
              .
            </>
          )}
        </p>
      </Band>
      <Band labelledBy="after-title" tone="ink">
        <h2 className="site-title text-balance" id="after-title">
          Then what?
        </h2>
        <ul className="nav:grid-cols-3 mt-14 grid gap-x-10 gap-y-9 max-sm:mt-10">
          {AFTER.map(({ body, title }) => (
            <li
              className="border-t-[1.5px] border-[var(--site-text)] pt-5"
              key={title}
            >
              <h3 className="site-heading text-balance">{title}</h3>
              <p className="mt-3 text-[17px] leading-[1.5] text-[var(--site-soft)]">
                {body}
              </p>
            </li>
          ))}
        </ul>
      </Band>
    </PublicShell>
  );
};
