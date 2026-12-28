import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { MarkPicker } from "#/components/avatars/mark-picker.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import type { StoredMark } from "#/lib/agent-marks.ts";

// The avatar at the top of a peek or profile. Click it to pick another mark
// (or have the model draw one) in a popover, not a 400px gallery inline; the
// pick saves at once.

export const AvatarButton = ({
  avatar,
  description,
  name,
  onSave,
  readOnly,
  value,
}: {
  avatar: ReactNode;
  /** What the agent does, for Generate. */
  description: string;
  name: string;
  onSave: (mark: StoredMark) => Promise<void>;
  readOnly: boolean;
  /** The mark it wears now. */
  value: StoredMark;
}) => {
  const [open, setOpen] = useState(false);
  const pick = useCallback(
    (mark: StoredMark) => {
      onSave(mark).catch(() => undefined);
    },
    [onSave]
  );
  if (readOnly) {
    return <span className="shrink-0">{avatar}</span>;
  }
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        aria-label={`Change ${name}'s avatar`}
        className="hover:bg-surface-2 data-[state=open]:bg-surface-2 -m-1 shrink-0 rounded-xl p-1 transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        title="Change avatar"
      >
        {avatar}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-[min(560px,80vh)] w-[min(440px,calc(100vw-32px))] max-w-none p-3"
      >
        <MarkPicker
          description={description}
          name={name}
          onChange={pick}
          value={value}
        />
      </PopoverContent>
    </Popover>
  );
};
