import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import {
  Alert02Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Key01Icon,
  ReloadIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { useFormatDate } from "#/lib/format-date.ts";
import { errorMessage } from "#/lib/repositories.ts";

// Workspace key (docs/plans/team-launch.md 1.3): an Anthropic Console API
// key admins add so runs can fall back to it. Shown to `harness:manage`.

const HARNESS_ID = "claude-code";
const HARNESS_NAME = "Claude Agent";

const workspaceKeysQuery = convexQuery(api.harnesses.workspaceKeys, {});

const healthInfo = {
  ok: { dot: "bg-green", label: "Healthy" },
  degraded: { dot: "bg-amber", label: "Degraded" },
  failing: { dot: "bg-red", label: "Failing" },
} as const;

interface KeyFormProps {
  initialPreferred: boolean;
  onCancel?: () => void;
  onDone: () => void;
  submitLabel: string;
}

const KeyForm = ({
  initialPreferred,
  onCancel,
  onDone,
  submitLabel,
}: KeyFormProps) => {
  const connect = useAction(api.harnesses.connectWorkspaceKey);
  const ids = useId();
  const [token, setToken] = useState("");
  const [preferred, setPreferred] = useState(initialPreferred);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onToken = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setToken(event.target.value);
    setError(null);
  }, []);

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setPending(true);
      setError(null);
      try {
        const result = await connect({
          harnessId: HARNESS_ID,
          token: token.trim(),
          preferred,
        });
        if (result.connected) {
          toast.success("Workspace key saved");
          setToken("");
          onDone();
        } else {
          setError(
            result.test.error?.message ?? "The key didn't pass a test prompt."
          );
        }
      } catch (caught) {
        setError(errorMessage(caught, "Couldn't save the key."));
      } finally {
        setPending(false);
      }
    },
    [connect, onDone, preferred, token]
  );

  const buttonLabel = pending ? "Testing key…" : submitLabel;

  return (
    <form className="mt-3 flex max-w-[440px] flex-col gap-3" onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <label className="text-sm font-medium" htmlFor={`${ids}-key`}>
          Anthropic Console API key
        </label>
        <Input
          aria-describedby={error ? `${ids}-error` : undefined}
          aria-invalid={error !== null}
          autoComplete="off"
          className="h-7.5 font-mono text-sm"
          id={`${ids}-key`}
          onChange={onToken}
          placeholder="sk-ant-api…"
          spellCheck={false}
          type="password"
          value={token}
        />
        {error ? (
          <p className="text-red text-xs" id={`${ids}-error`} role="alert">
            {error}
          </p>
        ) : (
          <p className="text-fg-3 text-xs">
            Console API keys only. Subscription logins stay personal.
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Switch
          aria-label="Always use the workspace key"
          checked={preferred}
          id={`${ids}-preferred`}
          onCheckedChange={setPreferred}
        />
        <label className="text-sm" htmlFor={`${ids}-preferred`}>
          Always use the workspace key
        </label>
      </div>
      <div className="flex items-center gap-2">
        <Button disabled={pending || token.trim() === ""} type="submit">
          {buttonLabel}
        </Button>
        {onCancel ? (
          <Button onClick={onCancel} type="button" variant="ghost">
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
};

type WorkspaceKey = FunctionReturnType<
  typeof api.harnesses.workspaceKeys
>[number];

const KeyDetails = ({
  keyRow,
  onReplace,
}: {
  keyRow: WorkspaceKey;
  onReplace: () => void;
}) => {
  const format = useFormatDate();
  const test = useAction(api.harnesses.testWorkspaceKey);
  const remove = useAction(api.harnesses.removeWorkspaceKey);
  const setPreferred = useMutation(api.harnesses.setWorkspaceKeyPreferred);
  const [testing, setTesting] = useState(false);
  const ids = useId();
  const health = healthInfo[keyRow.health];
  const account = keyRow.accountLabel ?? keyRow.accountEmail ?? "API key";

  const runTest = useCallback(async () => {
    setTesting(true);
    try {
      const result = await test({ harnessId: HARNESS_ID });
      if (result.ok) {
        toast.success("The workspace key answered a test prompt");
      } else {
        toast.error(result.error?.message ?? "The test prompt failed.");
      }
    } catch (caught) {
      toast.error(errorMessage(caught, "Couldn't test the key."));
    } finally {
      setTesting(false);
    }
  }, [test]);

  const togglePreferred = useCallback(
    async (next: boolean) => {
      try {
        await setPreferred({ harnessId: HARNESS_ID, preferred: next });
      } catch (caught) {
        toast.error(errorMessage(caught, "Couldn't change the setting."));
      }
    },
    [setPreferred]
  );

  const removeKey = useCallback(async () => {
    try {
      await remove({ harnessId: HARNESS_ID });
      toast.success("Workspace key removed");
      return true;
    } catch (caught) {
      toast.error(errorMessage(caught, "Couldn't remove the key."));
      return false;
    }
  }, [remove]);

  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-sm">{account}</span>
        <span className="text-fg-2 flex items-center gap-1.5 text-xs">
          <span className={`${health.dot} size-1.5 rounded-full`} />
          {health.label}
        </span>
        <span className="text-fg-3 text-xs">
          Added {format.date(keyRow.connectedAt, { withYear: true })}
        </span>
        {keyRow.status === "error" ? (
          <Badge variant="red">
            <Icon icon={Alert02Icon} />
            Needs attention
          </Badge>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <Switch
          aria-label="Always use the workspace key"
          checked={keyRow.preferred}
          id={`${ids}-preferred`}
          onCheckedChange={togglePreferred}
        />
        <label className="text-sm" htmlFor={`${ids}-preferred`}>
          Always use the workspace key
        </label>
      </div>
      <p className="text-fg-3 -mt-1 text-xs">
        {keyRow.preferred
          ? "Runs use the workspace key, not members' own connections."
          : "Runs use the workspace key only when the requester has no working connection."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={testing}
          onClick={runTest}
          size="sm"
          variant="secondary"
        >
          <Icon
            icon={
              keyRow.health === "ok" && !testing
                ? CheckmarkCircle02Icon
                : ReloadIcon
            }
          />
          {testing ? "Testing…" : "Test key"}
        </Button>
        <Button onClick={onReplace} size="sm" variant="secondary">
          Replace key
        </Button>
        <ConfirmAction
          confirmLabel="Remove key"
          description="Runs will then need each requester's own connection. Threads already running keep going."
          onConfirm={removeKey}
          title="Remove the workspace key?"
          triggerLabel="Remove"
        />
      </div>
    </div>
  );
};

/** "Workspace key" card for members with `harness:manage`. */
export const WorkspaceKeyCard = () => {
  const { data: keys } = useQuery(workspaceKeysQuery);
  const [editing, setEditing] = useState(false);
  const startEditing = useCallback(() => setEditing(true), []);
  const stopEditing = useCallback(() => setEditing(false), []);
  const keyRow = keys?.find((item) => item.harnessId === HARNESS_ID);

  let body: ReactNode = null;
  if (keys) {
    if (keyRow && !editing) {
      body = <KeyDetails keyRow={keyRow} onReplace={startEditing} />;
    } else if (keyRow || editing) {
      body = (
        <KeyForm
          initialPreferred={keyRow?.preferred ?? false}
          onCancel={stopEditing}
          onDone={stopEditing}
          submitLabel="Replace key"
        />
      );
    } else {
      body = (
        <div className="mt-3">
          <Button onClick={startEditing} size="sm" variant="secondary">
            <Icon icon={Key01Icon} />
            Add a workspace key
          </Button>
        </div>
      );
    }
  }

  return (
    <section
      aria-label="Workspace key"
      className="bg-card mb-6 rounded-xl border p-4"
    >
      <Collapsible defaultOpen={Boolean(keyRow)}>
        <CollapsibleTrigger className="group focus-visible:outline-ring flex w-full items-center gap-1.5 rounded-md text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2">
          <Icon
            className="text-fg-4 size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90"
            icon={ArrowRight01Icon}
          />
          <h2 className="text-base font-semibold">
            Optional — API key (billed per use)
          </h2>
        </CollapsibleTrigger>
        <p className="text-fg-2 mt-0.5 max-w-[560px] text-sm">
          Not needed if everyone connects their own subscription.
        </p>
        <CollapsibleContent>
          <p className="text-fg-2 mt-2 max-w-[560px] text-sm">
            A shared {HARNESS_NAME} API key for the whole workspace. By default
            each run is billed to the member who started it; the workspace key
            covers members who haven't connected.
          </p>
          {body}
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
};
