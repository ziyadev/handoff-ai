import { api } from "@handoff/backend/convex/_generated/api";
import { useAction } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "#/lib/repositories.ts";

/**
 * "Open folder" (desktop app): shows a local repository's folder in the
 * computer's file manager. `open` takes the repository's `local/<name>`.
 */
export const useOpenFolder = (): {
  open: (fullName: string) => Promise<void>;
  pending: boolean;
} => {
  const openLocalFolder = useAction(api.repositories.openLocalFolder);
  const [pending, setPending] = useState(false);
  const open = useCallback(
    async (fullName: string) => {
      setPending(true);
      try {
        const result = await openLocalFolder({ fullName });
        if (!result.ok) {
          toast.error(result.message);
        }
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't open the folder."));
      } finally {
        setPending(false);
      }
    },
    [openLocalFolder]
  );
  return { open, pending };
};
