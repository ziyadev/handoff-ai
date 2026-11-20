import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { ImageUpIcon } from "lucide-react";
import type { ChangeEvent } from "react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { SubmitButton } from "#/components/auth/auth-controls.tsx";
import { WorkspaceIcon } from "#/components/settings/workspace/workspace-icon.tsx";
import { Button } from "#/components/ui/button.tsx";

// Keep in sync with packages/backend/convex/profile.ts (shared limits).
const MAX_ICON_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const INVALID_FILE = "Use a PNG, JPEG, WebP or GIF image up to 2 MB.";

const errorText = (error: unknown) => {
  if (error instanceof ConvexError && typeof error.data === "string") {
    return error.data;
  }
  return error instanceof Error ? error.message : "Something went wrong.";
};

interface WorkspaceIconFieldProps {
  canEdit: boolean;
  id: string;
  logo: string | null;
  name: string;
}

/**
 * Workspace icon: uploads to Convex file storage (api.workspaces.saveIcon,
 * same flow as the profile picture). The letter tile shows without one.
 */
export const WorkspaceIconField = ({
  id,
  name,
  logo,
  canEdit,
}: WorkspaceIconFieldProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<"upload" | "remove" | null>(null);
  const generateUploadUrl = useMutation(api.workspaces.generateIconUploadUrl);
  const saveIcon = useMutation(api.workspaces.saveIcon);
  const removeIcon = useMutation(api.workspaces.removeIcon);

  const openPicker = useCallback(() => inputRef.current?.click(), []);

  const upload = useCallback(
    async (file: File) => {
      if (!ALLOWED_TYPES.includes(file.type) || file.size > MAX_ICON_BYTES) {
        toast.error(INVALID_FILE);
        return;
      }
      setPending("upload");
      try {
        const uploadUrl = await generateUploadUrl();
        const response = await fetch(uploadUrl, {
          method: "POST",
          headers: { "Content-Type": file.type },
          body: file,
        });
        if (!response.ok) {
          throw new Error("Upload failed. Try again.");
        }
        const { storageId } = (await response.json()) as {
          storageId: Id<"_storage">;
        };
        await saveIcon({ storageId });
        toast.success("Workspace icon updated");
      } catch (error) {
        toast.error(errorText(error));
      } finally {
        setPending(null);
      }
    },
    [generateUploadUrl, saveIcon]
  );

  const handleFile = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      // Reset so picking the same file again still fires onChange.
      event.target.value = "";
      if (file) {
        upload(file);
      }
    },
    [upload]
  );

  const handleRemove = useCallback(async () => {
    setPending("remove");
    try {
      await removeIcon();
      toast.success("Workspace icon removed");
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setPending(null);
    }
  }, [removeIcon]);

  return (
    <div className="mt-4 flex items-center gap-4">
      <WorkspaceIcon id={id} logo={logo} name={name} size={52} />
      <div className="flex flex-col gap-2">
        <div className="text-sm font-medium">Workspace icon</div>
        {canEdit ? (
          <div className="flex items-center gap-1.5">
            <SubmitButton
              className="w-auto"
              disabled={pending !== null}
              onClick={openPicker}
              pending={pending === "upload"}
              size="sm"
              type="button"
              variant="secondary"
            >
              <span className="inline-flex items-center gap-1.5">
                <ImageUpIcon
                  aria-hidden
                  className="size-3.5"
                  strokeWidth={1.8}
                />
                {logo ? "Change icon" : "Upload icon"}
              </span>
            </SubmitButton>
            {logo ? (
              <Button
                disabled={pending !== null}
                onClick={handleRemove}
                size="sm"
                type="button"
                variant="ghost"
              >
                {pending === "remove" ? "Removing…" : "Remove"}
              </Button>
            ) : null}
          </div>
        ) : null}
        <p className="text-fg-3 text-xs">
          {canEdit
            ? "PNG, JPEG, WebP or GIF, up to 2 MB. Shown in the workspace switcher."
            : "Only members who can edit workspace settings can change it."}
        </p>
      </div>
      {canEdit ? (
        <input
          accept={ALLOWED_TYPES.join(",")}
          aria-label="Upload workspace icon"
          className="sr-only"
          onChange={handleFile}
          ref={inputRef}
          tabIndex={-1}
          type="file"
        />
      ) : null}
    </div>
  );
};
