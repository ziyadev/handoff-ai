import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { ProviderIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { orchestratorModelsQuery, providerIconId } from "#/lib/threads.ts";

const EMPTY_MODELS: never[] = [];

/**
 * Model the orchestrator itself runs on (workers use their role's model):
 * the OpenRouter catalog from `api.orchestratorModels.list`, default first.
 */
export const ModelPicker = ({
  value,
  onChange,
  label = "Orchestrator model",
  readOnly = false,
}: {
  label?: string;
  readOnly?: boolean;
  onChange: (value: string) => void;
  value: string;
}) => {
  const id = useId();
  const { data: models = EMPTY_MODELS, isPending } = useQuery(
    orchestratorModelsQuery
  );
  const current = models.find((model) => model.id === value);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3.5 py-3">
      <div className="min-w-0 flex-1 basis-[220px]">
        <label className="text-sm font-medium" htmlFor={id}>
          {label}
        </label>
        <p className="text-fg-2 text-xs">
          {IS_DESKTOP
            ? "Thinks with your AI subscription (Settings → AI subscription) on this computer."
            : "Runs inside Handoff through OpenRouter and is billed to the workspace."}{" "}
          Workers use the model set on their role.
        </p>
      </div>
      <Select
        disabled={readOnly || isPending}
        onValueChange={onChange}
        value={value}
      >
        <SelectTrigger className="w-[200px]" id={id}>
          <SelectValue>
            {current ? (
              <>
                <ProviderIcon
                  provider={providerIconId(current.provider)}
                  size={14}
                />
                {current.label}
              </>
            ) : (
              value
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectGroup>
            {models.map((model) => (
              <SelectItem key={model.id} value={model.id}>
                <ProviderIcon
                  provider={providerIconId(model.provider)}
                  size={14}
                />
                {model.label}
                {model.isDefault ? (
                  <span className="text-fg-3 ml-auto text-xs">Default</span>
                ) : null}
              </SelectItem>
            ))}
            {current || isPending ? null : (
              <SelectItem value={value}>{value}</SelectItem>
            )}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
};
