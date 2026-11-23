import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { ImageUpload01Icon } from "@hugeicons/core-free-icons";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import type { ChangeEvent } from "react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { SubmitButton } from "#/components/auth/auth-controls.tsx";
import { UserAvatar } from "#/components/entity-avatars.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";

// Keep in sync with packages/backend/convex/profile.ts (shared limits).
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const INVALID_FILE = "Use a PNG, JPEG, WebP or GIF image up to 2 MB.";

const errorText = (error: unknown) => {
  if (error instanceof ConvexError && typeof error.data === "string") {
    return error.data;
  }
  return error instanceof Error ? error.message : authErrorMessage(null);
};

interface AvatarFieldProps {
  image: string | null;
  name: string;
}

/**
 * Profile picture: uploads to Convex file storage (api.avatars), then sets
 * Better Auth `user.image`. Initials show when there is no picture.
 */
export const AvatarField = ({ name, image }: AvatarFieldProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<"upload" | "remove" | null>(null);
  const generateUploadUrl = useMutation(api.avatars.generateUploadUrl);
  const saveAvatar = useMutation(api.avatars.save);
  const removeAvatar = useMutation(api.avatars.remove);

  const openPicker = useCallback(() => inputRef.current?.click(), []);

  const upload = useCallback(
    async (file: File) => {
      if (!ALLOWED_TYPES.includes(file.type) || file.size > MAX_AVATAR_BYTES) {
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
        const url = await saveAvatar({ storageId });
        const { error } = await authClient.updateUser({ image: url });
        if (error) {
          throw new Error(authErrorMessage(error));
        }
        toast.success("Profile picture updated");
      } catch (error) {
        toast.error(errorText(error));
      } finally {
        setPending(null);
      }
    },
    [generateUploadUrl, saveAvatar]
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
      await removeAvatar();
      const { error } = await authClient.updateUser({ image: null });
      if (error) {
        throw new Error(authErrorMessage(error));
      }
      toast.success("Profile picture removed");
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setPending(null);
    }
  }, [removeAvatar]);

  return (
    <div className="flex items-center gap-4">
      <UserAvatar image={image} name={name} size={64} />
      <div className="flex flex-col gap-2">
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
              {image ? "Change picture" : "Upload picture"}
            </span>
          </SubmitButton>
          {image ? (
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
        <p className="text-fg-3 text-xs">PNG, JPEG, WebP or GIF, up to 2 MB.</p>
      </div>
      <input
        accept={ALLOWED_TYPES.join(",")}
        aria-label="Upload profile picture"
        className="sr-only"
        onChange={handleFile}
        ref={inputRef}
        tabIndex={-1}
        type="file"
      />
    </div>
  );
};
