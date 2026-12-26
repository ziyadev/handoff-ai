import { Undo03Icon } from "@hugeicons/core-free-icons";
import type { SessionSheetData } from "#/components/sessions/session-types.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";

// The footer of a session view while it is open in Claude (Remote Control):
// the composer is replaced by who has it and, for them, Hand back.

const firstName = (name: string) => name.split(" ")[0] ?? name;

/** Where the composer goes while the session is open in Claude (Remote Control). */
export const RemoteLockedFooter = ({
  onHandBack,
  session,
}: {
  onHandBack: () => void;
  session: SessionSheetData;
}) => {
  const { driver } = session;
  const mine = driver.kind === "human" && driver.self;
  const owner = firstName(driver.kind === "human" ? driver.name : "Someone");
  return (
    <div
      className="border-border-strong text-fg-3 flex min-h-10 flex-wrap items-center justify-center gap-x-3 gap-y-1.5 rounded-xl border border-dashed px-3 py-2 text-center text-sm"
      role="status"
    >
      <span>
        {mine
          ? `${session.agent} is open in Claude. End the remote session to message it here.`
          : `${owner} is connected from Claude.`}
      </span>
      {mine ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button onClick={onHandBack} size="xs" variant="secondary">
              <Icon icon={Undo03Icon} />
              Hand back
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            Hands the session back and ends the remote session
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
};
