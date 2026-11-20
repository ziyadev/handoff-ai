import { useCallback } from "react";
import { toast } from "sonner";
import { ProviderIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import type {
  HarnessConnection,
  HarnessDefinition,
} from "#/lib/harness-types.ts";
import { modelById } from "#/lib/harness-types.ts";
import { harnessClient } from "#/lib/harnesses.ts";

export const DefaultModelSelect = ({
  harness,
  connection,
  disabled,
  id,
}: {
  connection: HarnessConnection;
  disabled?: boolean;
  harness: HarnessDefinition;
  id?: string;
}) => {
  const current = modelById(harness, connection.defaultModelId);
  const change = useCallback(
    async (modelId: string) => {
      await harnessClient.setDefaultModel(harness.id, modelId);
      const model = modelById(harness, modelId);
      toast.success(
        `New ${harness.name} threads use ${model?.name ?? modelId}`
      );
    },
    [harness]
  );
  return (
    <Select disabled={disabled} onValueChange={change} value={current?.id}>
      <SelectTrigger
        aria-label={`Default model for ${harness.name}`}
        className="min-w-[200px]"
        id={id}
        size="sm"
      >
        <SelectValue placeholder="Choose a model" />
      </SelectTrigger>
      <SelectContent position="popper">
        {harness.models.map((model) => (
          <SelectItem key={model.id} value={model.id}>
            <ProviderIcon provider={model.provider} size={14} />
            {model.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
