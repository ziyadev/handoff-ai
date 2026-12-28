import type { ReactNode } from "react";
import { useCallback } from "react";
import { Button } from "#/components/ui/button.tsx";
import { openNewAgent } from "#/lib/team-create.ts";

/** A button that opens "New agent" on one team (or the lead's when omitted). */
export const NewAgentButton = ({
  children,
  teamSlug,
  ...button
}: {
  children: ReactNode;
  className?: string;
  size?: "default" | "sm";
  teamSlug?: string;
  variant?: "default" | "ghost" | "secondary";
}) => {
  const open = useCallback(() => openNewAgent(teamSlug), [teamSlug]);
  return (
    <Button onClick={open} type="button" {...button}>
      {children}
    </Button>
  );
};
