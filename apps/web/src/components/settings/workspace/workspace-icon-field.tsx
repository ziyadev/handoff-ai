import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { ImageUpload01Icon } from "@hugeicons/core-free-icons";
import { useAction, useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import type { ChangeEvent } from "react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { SubmitButton } from "#/components/auth/auth-controls.tsx";
import { WorkspaceIcon } from "#/components/settings/workspace/workspace-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";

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
 * same flow as the profile picture). A generated mark shows without one.
 */
export const WorkspaceIconField = ({
  id,
  name,
  logo,
  canEdit,
}: WorkspaceIconFieldProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<"find" | "upload" | "remove" | null>(
    null
  );
  const generateUploadUrl = useMutation(api.workspaces.generateIconUploadUrl);
  const saveIcon = useMutation(api.workspaces.saveIcon);
  const removeIcon = useMutation(api.workspaces.removeIcon);

  const findLogo = useAction(api.workspaceLogo.find);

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
        toast.success("Workspace logo updated");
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

  const handleFind = useCallback(async () => {
    setPending("find");
    try {
      if (await findLogo()) {
        toast.success("Workspace logo found");
      } else {
        toast("No logo found. Upload one instead.");
      }
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setPending(null);
    }
  }, [findLogo]);

  const handleRemove = useCallback(async () => {
    setPending("remove");
    try {
      await removeIcon();
      toast.success("Workspace logo removed");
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
        <div className="text-sm font-medium">Workspace logo</div>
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
                <Icon className="size-3.5" icon={ImageUpload01Icon} />
                {logo ? "Change logo" : "Upload logo"}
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
            ) : (
              <Button
                disabled={pending !== null}
                onClick={handleFind}
                size="sm"
                type="button"
                variant="ghost"
              >
                {pending === "find" ? "Looking…" : "Find logo"}
              </Button>
            )}
          </div>
        ) : null}
        <p className="text-fg-3 text-xs">
          {canEdit
            ? "PNG, JPEG, WebP or GIF, up to 2 MB. Find logo looks at your GitHub organization, then your company's website."
            : "Only members who can edit workspace settings can change it."}
        </p>
      </div>
      {canEdit ? (
        <input
          accept={ALLOWED_TYPES.join(",")}
          aria-label="Upload workspace logo"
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
