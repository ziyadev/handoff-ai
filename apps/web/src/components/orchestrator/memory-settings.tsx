import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { Icon } from "#/components/ui/icon.tsx";
import { Switch } from "#/components/ui/switch.tsx";

// The editor's "Memory and skills" section: whether the orchestrator learns
// from its finished threads (saved with the draft), and a link to the Memory
// tab where people read, edit, pin and archive what it keeps.

interface MemorySettingsProps {
  onChange: (value: boolean) => void;
  readOnly: boolean;
  slug: string;
  value: boolean;
}

export const MemorySettings = ({
  onChange,
  readOnly,
  slug,
  value,
}: MemorySettingsProps) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3.5 py-3">
        <div className="min-w-0 flex-1 basis-[220px]">
          <label className="text-sm font-medium" htmlFor={id}>
            Learn from finished threads
          </label>
          <p className="text-fg-2 text-xs">
            When a thread is done or failed, a short review saves up to three
            lessons or skill updates. Each one is in the audit log.
          </p>
        </div>
        <Switch
          checked={value}
          disabled={readOnly}
          id={id}
          onCheckedChange={onChange}
        />
      </div>
      <Link
        className="text-primary inline-flex w-fit items-center gap-1 text-sm underline-offset-3 hover:underline"
        params={{ orchestratorId: slug }}
        search={{ tab: "memory" }}
        to="/orchestrators/$orchestratorId"
      >
        Open memory and skills
        <Icon className="size-3.5" icon={ArrowRight01Icon} />
      </Link>
    </div>
  );
};
