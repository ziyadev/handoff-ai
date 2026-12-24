import {
  AlertCircleIcon,
  LinkSquare02Icon,
  SecurityCheckIcon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  CopyButton,
  toFailure,
} from "#/components/harnesses/connect-steps.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { StepNumber } from "#/components/harnesses/live-login-steps.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import type {
  ConnectionTestResult,
  HarnessAuthMethod,
  HarnessDefinition,
} from "#/lib/harness-types.ts";
import { useHarnessClient } from "#/lib/harnesses.ts";

// Paste-a-token sign-in (single-token model, docs/harness-auth-plan.md): the
// token goes to Convex -> the runtime Worker, which sends one tiny real
// prompt with it in a fresh container and stores it encrypted only if that
// works. The token never comes back to the browser.

const BACKTICK = "`";

/** Renders `code` spans in a step's text. */
const StepText = ({ text }: { text: string }) => {
  const parts = text.split(BACKTICK);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <span
            className="inline-flex items-center gap-0.5 align-middle"
            // biome-ignore lint/suspicious/noArrayIndexKey: static text split.
            key={index}
          >
            <code className="bg-surface-2 rounded-xs px-1 py-px font-mono text-[13px]">
              {part}
            </code>
            <CopyButton compact label="Copy command" text={part} />
          </span>
        ) : (
          part
        )
      )}
    </>
  );
};

/** What a rejected token means, in the vendor's words where we have them. */
const rejectionMessage = (
  harness: HarnessDefinition,
  method: HarnessAuthMethod,
  test: ConnectionTestResult
) => {
  const code = test.error?.code;
  const provider = method.provider ?? harness.vendor;
  if (code === "invalid_token") {
    return `${provider} rejected this token. Check you copied all of it, or create a new one.`;
  }
  if (code === "forbidden") {
    return `This ${provider} account can't use ${harness.name}. Check your plan or your organization's policy.`;
  }
  if (code === "timeout") {
    return `${harness.name} didn't answer the test prompt in time. Try again.`;
  }
  return test.error?.message ?? "The test prompt failed. Try again.";
};

export const TokenStep = ({
  harness,
  method,
  onConnected,
}: {
  harness: HarnessDefinition;
  method: HarnessAuthMethod;
  onConnected: (test: ConnectionTestResult) => void;
}) => {
  const client = useHarnessClient();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const [token, setToken] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // The input is disabled while the token is tested, which drops focus:
  // put it back so a rejected token can be fixed right away.
  useEffect(() => {
    if (error && !pending) {
      input.current?.focus();
    }
  }, [error, pending]);

  const onChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setToken(event.target.value);
    setError(null);
  }, []);
  const toggleReveal = useCallback(() => setRevealed((value) => !value), []);

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!token.trim()) {
        setError("Paste a token to continue.");
        return;
      }
      setPending(true);
      setError(null);
      try {
        const result = await client.connectWithToken(harness.id, token);
        if (result.connected) {
          setToken("");
          onConnected(result.test);
          return;
        }
        setError(rejectionMessage(harness, method, result.test));
      } catch (caught) {
        setError(toFailure(caught).message);
      } finally {
        setPending(false);
      }
    },
    [client, harness, method, onConnected, token]
  );

  const placeholder = method.keyPrefix ? `${method.keyPrefix}…` : "Paste token";
  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
      {method.steps && method.steps.length > 0 ? (
        <ol className="flex flex-col gap-3">
          {method.steps.map((step, index) => (
            <li className="flex gap-3 text-sm" key={step}>
              <StepNumber n={index + 1} />
              <span className="min-w-0 flex-1 pt-px">
                <StepText text={step} />
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {method.keyUrl ? (
        <Button asChild className="self-start" variant="secondary">
          <a href={method.keyUrl} rel="noopener noreferrer" target="_blank">
            {method.keyUrlLabel ?? "Create a token"}
            <Icon icon={LinkSquare02Icon} />
          </a>
        </Button>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium" htmlFor={inputId}>
            {method.label}
          </label>
          {method.envVar ? (
            <code className="text-fg-3 font-mono text-[12px]">
              {method.envVar}
            </code>
          ) : null}
        </div>
        <div className="relative">
          <Input
            aria-describedby={error ? errorId : hintId}
            aria-invalid={error ? true : undefined}
            autoCapitalize="off"
            autoComplete="off"
            autoFocus
            className="pr-9 font-mono text-sm"
            disabled={pending}
            id={inputId}
            onChange={onChange}
            placeholder={placeholder}
            ref={input}
            spellCheck={false}
            type={revealed ? "text" : "password"}
            value={token}
          />
          <Button
            aria-label={revealed ? "Hide token" : "Show token"}
            aria-pressed={revealed}
            className="absolute top-1/2 right-1 -translate-y-1/2"
            onClick={toggleReveal}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            {revealed ? (
              <Icon icon={ViewOffSlashIcon} />
            ) : (
              <Icon icon={ViewIcon} />
            )}
          </Button>
        </div>
        {error ? (
          <p
            className="text-red flex items-start gap-1 text-xs"
            id={errorId}
            role="alert"
          >
            <Icon className="mt-px size-3 shrink-0" icon={AlertCircleIcon} />
            {error}
          </p>
        ) : (
          <p className="text-fg-3 text-xs" id={hintId}>
            {method.description}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={pending} type="submit">
          {pending ? <Spinner /> : null}
          {pending ? "Testing the token…" : "Connect"}
        </Button>
        {pending ? (
          <span aria-live="polite" className="text-fg-3 text-xs" role="status">
            Sending a tiny test prompt to {harness.name}. This takes a few
            seconds.
          </span>
        ) : (
          <span className="text-fg-3 flex items-center gap-1.5 text-xs">
            <Icon className="size-3" icon={SecurityCheckIcon} />
            Stored encrypted. Only this workspace's agent sandboxes ever see it.
          </span>
        )}
      </div>
    </form>
  );
};
