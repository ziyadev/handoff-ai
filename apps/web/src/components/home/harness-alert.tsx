import { Alert02Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { SetupStatus } from "#/lib/setup.ts";
import { harnessName } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

interface HarnessAlertProps {
  needsReconnect: SetupStatus["harness"]["needsReconnect"];
}

/** Shown only while a coding agent's login is rejected; not dismissible. */
export const HarnessAlert = ({ needsReconnect }: HarnessAlertProps) => {
  const canReconnect = useCan("harness:manage");
  const [first] = needsReconnect;
  if (!first) {
    return null;
  }
  const names = new Intl.ListFormat("en").format(
    needsReconnect.map(harnessName)
  );
  return (
    <Alert className="mb-4" variant="warn">
      <Icon icon={Alert02Icon} />
      <AlertDescription className="text-foreground">
        {names} signed out.{" "}
        {canReconnect
          ? "Reconnect to keep agents working."
          : "Ask an admin to reconnect."}
      </AlertDescription>
      {canReconnect ? (
        <AlertAction>
          <Button asChild size="sm" variant="secondary">
            <Link
              search={{ connect: true, harness: first }}
              to="/settings/connections"
            >
              Reconnect
            </Link>
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  );
};
