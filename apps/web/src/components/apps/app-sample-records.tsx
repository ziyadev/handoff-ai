import { api } from "@handoff/backend/convex/_generated/api";
import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { AppId } from "#/lib/apps.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// An app copied from a template starts with a few made-up records
// (appTemplates.ts) so it shows how it works. This note says so on top of
// the app until they're gone; "Clear sample records" removes just those
// (apps.clearSampleRecords), never the person's own.

const plural = (count: number): string =>
  count === 1 ? "1 sample record" : `${count} sample records`;

/** The note itself (no data): how many samples are left and the button. */
export const SampleRecordsNote = ({
  clearing,
  count,
  onClear,
}: {
  clearing: boolean;
  count: number;
  onClear: () => void;
}) => (
  <Alert
    aria-label="Sample records"
    data-app-samples={count}
    role="region"
    variant="note"
  >
    <Icon icon={InformationCircleIcon} />
    <div className="flex min-w-0 flex-col">
      <AlertTitle>This app has {plural(count)}</AlertTitle>
      <AlertDescription>
        They're made up, to show how it works. Clear them when you're ready to
        add your own; anything you added stays.
      </AlertDescription>
    </div>
    <AlertAction>
      <Button
        disabled={clearing}
        onClick={onClear}
        size="sm"
        variant="secondary"
      >
        Clear sample records
      </Button>
    </AlertAction>
  </Alert>
);

/** The note for one app, wired to clearing its samples. */
export const SampleRecordsBanner = ({
  appId,
  count,
}: {
  appId: AppId;
  count: number;
}) => {
  const clear = useMutation(api.apps.clearSampleRecords);
  const [clearing, setClearing] = useState(false);
  const onClear = useCallback(async () => {
    setClearing(true);
    try {
      const removed = await clear({ artifactId: appId });
      toast.success(`Cleared ${plural(removed)}`);
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't clear them. Try again."));
    } finally {
      setClearing(false);
    }
  }, [appId, clear]);
  if (count <= 0) {
    return null;
  }
  return (
    <SampleRecordsNote clearing={clearing} count={count} onClear={onClear} />
  );
};
