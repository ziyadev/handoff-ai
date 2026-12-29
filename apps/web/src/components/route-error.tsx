import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import { reportUiError } from "#/lib/crash-reports.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";

/** On the desktop app everything runs on this computer: no connection to blame. */
const COPY = IS_DESKTOP
  ? {
      title: "Couldn't open this",
      description:
        "Something failed while loading it. Try again; if it keeps failing, quit and reopen Handoff.",
    }
  : {
      title: "Couldn't load this page",
      description:
        "Something failed while loading. Try again; it may have been a dropped connection.",
    };

/** Router-wide default: renders inside the nearest layout (e.g. the app shell). */
export const RouteError = ({ error, reset }: ErrorComponentProps) => {
  const router = useRouter();
  // Sent only if crash reports are on (lib/crash-reports.ts).
  useEffect(() => reportUiError(error), [error]);
  const tryAgain = async () => {
    await router.invalidate();
    reset();
  };
  return (
    <EmptyState
      description={COPY.description}
      icon={AlertCircleIcon}
      title={COPY.title}
      tone="error"
    >
      <Button onClick={tryAgain} size="sm" variant="secondary">
        Try again
      </Button>
    </EmptyState>
  );
};
