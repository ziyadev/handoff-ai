import { cn } from "cn";
import { WorkspaceMark } from "#/components/avatars/workspace-mark.tsx";

interface WorkspaceIconProps {
  className?: string;
  /** Workspace id (seeds its mark). */
  id: string;
  /** Logo URL (uploaded or found); a generated mark shows when missing. */
  logo: string | null;
  name?: string;
  size?: number;
}

/** Workspace logo: the real one, else a mark derived from the workspace id. */
export const WorkspaceIcon = ({
  id,
  logo,
  size = 22,
  className,
}: WorkspaceIconProps) => {
  if (logo) {
    return (
      <img
        alt=""
        aria-hidden="true"
        className={cn(
          // White plate: found logos are often dark artwork on transparency.
          "shrink-0 rounded-md bg-white object-cover shadow-[0_0_0_1px_var(--border)]",
          className
        )}
        height={size}
        src={logo}
        style={{ width: size, height: size }}
        width={size}
      />
    );
  }
  return <WorkspaceMark className={className} seed={id} size={size} />;
};
