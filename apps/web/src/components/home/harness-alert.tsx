import { Link } from "@tanstack/react-router";
import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { HarnessStatus } from "#/lib/mock-data.ts";

const stateMessage: Partial<Record<HarnessStatus["state"], string>> = {
  "auth-expired": "authentication expired. Runs on it are paused.",
  error: "not responding. Runs on it are failing.",
};

export const brokenHarnesses = (harnesses: HarnessStatus[]) =>
  harnesses.filter(
    (harness) => harness.state === "auth-expired" || harness.state === "error"
  );

// DESIGN.md 12: shown only when a harness is broken; not dismissible.
export const HarnessAlert = ({ harnesses }: { harnesses: HarnessStatus[] }) => {
  const broken = brokenHarnesses(harnesses);
  const [first] = broken;
  if (!first) {
    return null;
  }
  const isError = broken.some((harness) => harness.state === "error");
  const message =
    broken.length === 1
      ? `${first.name}: ${stateMessage[first.state] ?? ""}`
      : `${broken.length} harnesses need attention.`;

  return (
    <Alert className="mb-4" variant={isError ? "danger" : "warn"}>
      {isError ? <CircleAlertIcon /> : <TriangleAlertIcon />}
      <AlertDescription className="text-foreground">{message}</AlertDescription>
      <AlertAction>
        <Button asChild size="sm" variant="secondary">
          <Link to="/harnesses">Reconnect</Link>
        </Button>
      </AlertAction>
    </Alert>
  );
};
