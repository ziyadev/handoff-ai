import { cn } from "cn";
import { LogoMark } from "#/components/brand/logo.tsx";

interface WorkspaceIconProps {
  className?: string;
  /** Logo URL (uploaded or found); the Handoff mark shows when missing. */
  logo: string | null;
  name?: string;
  size?: number;
}

/** Workspace logo: the real one, else the Handoff mark. */
export const WorkspaceIcon = ({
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
  return (
    <LogoMark
      aria-hidden="true"
      className={cn("shrink-0", className)}
      size={size}
    />
  );
};
