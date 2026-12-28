import { api } from "@handoff/backend/convex/_generated/api";
import { ROUTINE_NAME_MAX } from "@handoff/backend/convex/routineModel";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import type { RoutineRow } from "#/lib/routines.ts";
import { routineErrorMessage } from "#/lib/routines.ts";

// The routine page's title, renamed in place: click it, type, Enter (or
// click away) saves, Escape keeps the old name. Handoff names a routine from
// its two sentences, so this is where a person changes that name.

const TITLE =
  "text-2xl leading-[1.2] font-semibold tracking-[-0.022em] text-balance max-sm:text-xl";

export const RoutineName = ({ routine }: { routine: RoutineRow }) => {
  const update = useMutation(api.routines.update);
  const [draft, setDraft] = useState<string | null>(null);

  const start = useCallback(() => setDraft(routine.name), [routine.name]);
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
    []
  );
  const save = useCallback(async () => {
    const name = draft?.trim() ?? "";
    setDraft(null);
    if (name === "" || name === routine.name) {
      return;
    }
    try {
      await update({ routineId: routine._id, name });
      toast.success(`Renamed to ${name}`);
    } catch (error) {
      toast.error(routineErrorMessage(error, "Couldn't rename it. Try again."));
    }
  }, [draft, routine._id, routine.name, update]);
  const onBlur = useCallback(() => {
    save().catch(() => undefined);
  }, [save]);
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDraft(null);
    }
  }, []);

  if (!routine.canEdit) {
    return <h1 className={TITLE}>{routine.name}</h1>;
  }
  if (draft !== null) {
    return (
      <h1 className={TITLE}>
        <input
          aria-label="Name"
          autoFocus
          className={cn(
            TITLE,
            "w-[min(36rem,80vw)] rounded-sm bg-transparent outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          )}
          maxLength={ROUTINE_NAME_MAX}
          onBlur={onBlur}
          onChange={onChange}
          onKeyDown={onKeyDown}
          value={draft}
        />
      </h1>
    );
  }
  return (
    <h1 className={TITLE}>
      <button
        className="hover:bg-surface-2 -mx-1 rounded-sm px-1 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        data-testid="routine-name"
        onClick={start}
        title="Rename"
        type="button"
      >
        {routine.name}
      </button>
    </h1>
  );
};
