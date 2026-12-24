import { Folder01Icon } from "@hugeicons/core-free-icons";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";

/** A repository's small icon: a folder in the desktop app, GitHub otherwise. */
export const RepoKindIcon = ({ size }: { size: number }) =>
  IS_DESKTOP ? (
    <Icon className="text-fg-2" icon={Folder01Icon} size={size} />
  ) : (
    <IntegrationIcon name="github" size={size} />
  );
