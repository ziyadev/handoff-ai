import { Alert02Icon, AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { HarnessIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { BrokenHarness } from "#/lib/home-cards.ts";

const stateMessage: Record<BrokenHarness["state"], string> = {
  "auth-expired": "authentication expired. Runs on it are paused.",
  error: "not responding. Runs on it are failing.",
};

// DESIGN.md 12: shown only when a harness is broken; not dismissible.
export const HarnessAlert = ({ broken }: { broken: BrokenHarness[] }) => {
  const [first] = broken;
  if (!first) {
    return null;
  }
  const isError = broken.some((harness) => harness.state === "error");
  const message =
    broken.length === 1
      ? `${first.name}: ${stateMessage[first.state]}`
      : `${broken.length} harnesses need attention.`;

  return (
    <Alert className="mb-4" variant={isError ? "danger" : "warn"}>
      {isError ? <Icon icon={AlertCircleIcon} /> : <Icon icon={Alert02Icon} />}
      <AlertDescription className="text-foreground">
        <span className="inline-flex items-center gap-1.5">
          {broken.length === 1 ? (
            <HarnessIcon harness={first.id} size={14} />
          ) : null}
          {message}
        </span>
      </AlertDescription>
      <AlertAction>
        <Button asChild size="sm" variant="secondary">
          <Link to="/settings/harnesses">Reconnect</Link>
        </Button>
      </AlertAction>
    </Alert>
  );
};
