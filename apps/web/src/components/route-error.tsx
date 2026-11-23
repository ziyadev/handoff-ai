import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { useRouter } from "@tanstack/react-router";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";

/** Router-wide default: renders inside the nearest layout (e.g. the app shell). */
export const RouteError = ({ reset }: ErrorComponentProps) => {
  const router = useRouter();
  const tryAgain = async () => {
    await router.invalidate();
    reset();
  };
  return (
    <EmptyState
      description="Something failed while loading. Try again; it may have been a dropped connection."
      icon={AlertCircleIcon}
      title="Couldn't load this page"
      tone="error"
    >
      <Button onClick={tryAgain} size="sm" variant="secondary">
        Try again
      </Button>
    </EmptyState>
  );
};
