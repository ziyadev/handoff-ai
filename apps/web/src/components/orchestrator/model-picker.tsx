import { useId } from "react";
import { ProviderIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { orchestratorModels } from "#/lib/mock-orchestrator.ts";

/** Model the orchestrator itself runs on (workers use their role's model). */
export const ModelPicker = ({
  value,
  onChange,
  label = "Orchestrator model",
}: {
  label?: string;
  onChange: (value: string) => void;
  value: string;
}) => {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3.5 py-3">
      <div className="min-w-0 flex-1 basis-[220px]">
        <label className="text-sm font-medium" htmlFor={id}>
          {label}
        </label>
        <p className="text-fg-2 text-xs">
          Runs inside Handoff via API and is billed to the workspace. Workers
          use the model set on their role.
        </p>
      </div>
      <Select onValueChange={onChange} value={value}>
        <SelectTrigger className="w-[200px]" id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {orchestratorModels.map((model) => (
            <SelectItem key={model.id} value={model.id}>
              <ProviderIcon provider={model.provider} size={14} />
              {model.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};
