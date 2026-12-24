import { ArrowRight02Icon, Download04Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import {
  DESKTOP_DOWNLOADS,
  installerUrl,
  useDesktopPlatform,
} from "#/components/site/downloads.ts";
import { Icon } from "#/components/ui/icon.tsx";

/** The installer for the visitor's computer, or the download page. */
export const DownloadButton = () => {
  const platform = useDesktopPlatform();
  const download = DESKTOP_DOWNLOADS.find(
    (entry) => entry.platform === platform
  );
  const installer = download?.installers[0];
  // A Mac doesn't say which chip it has, so its owner picks on the page.
  if (!(download && installer) || platform === "mac") {
    return (
      <Link className="site-button" to="/download">
        <Icon className="size-4.5" icon={Download04Icon} />
        {platform === "mac" ? "Download for Mac" : "Download the app"}
      </Link>
    );
  }
  return (
    <a className="site-button" download href={installerUrl(installer.file)}>
      <Icon className="size-4.5" icon={Download04Icon} />
      Download for {download.name}
    </a>
  );
};

/** The two ways in: the installer, or the browser. */
export const SiteActions = ({ className }: { className?: string }) => {
  const isAuthenticated = useIsAuthenticated();
  return (
    <div className={cn("flex flex-wrap gap-2.5", className)}>
      <DownloadButton />
      <Link
        className="site-button"
        data-quiet=""
        to={isAuthenticated ? "/dashboard" : "/sign-up"}
      >
        {isAuthenticated ? "Open dashboard" : "Use it in the browser"}
        <Icon className="size-4.5" icon={ArrowRight02Icon} />
      </Link>
    </div>
  );
};
