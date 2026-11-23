import { AlertCircleIcon, Key01Icon } from "@hugeicons/core-free-icons";
import type { ChangeEvent, FocusEvent, FormEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "#/components/harnesses/connect-steps.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import type { SignalSourceId, SignalSourceKind } from "#/lib/signals.ts";
import {
  signalErrorMessage,
  sourceLabel,
  useSetSigningSecret,
} from "#/lib/signals.ts";

// What to paste where for each source kind (docs/signals-design.md §1), the
// "copy once" URL/secret fields and the vendor-secret paste-back form.

const SECRET_PLACEHOLDER = "<secret>";
/** What the generic webhook signature covers: `<t>.<raw body>`. */
const SIGNED_PAYLOAD = "<t>.<body>";

const selectAll = (event: FocusEvent<HTMLInputElement>) =>
  event.currentTarget.select();

/** Read-only value with a copy button (URL, secret, header). */
export const CopyField = ({
  label,
  value,
  hint,
}: {
  hint?: ReactNode;
  label: string;
  value: string;
}) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      <div className="flex items-center gap-2">
        <Input
          className="min-w-0 flex-1 font-mono text-xs"
          id={id}
          onFocus={selectAll}
          readOnly
          value={value}
        />
        <CopyButton label={`Copy ${label.toLowerCase()}`} text={value} />
      </div>
      {hint ? <p className="text-fg-3 text-xs">{hint}</p> : null}
    </div>
  );
};

const Code = ({ children }: { children: ReactNode }) => (
  <code className="bg-surface-2 rounded-[4px] px-1 font-mono text-[12px] [overflow-wrap:anywhere]">
    {children}
  </code>
);

const curlExample = (url: string, secret: string) =>
  `curl -X POST '${url}' \\
  -H 'Authorization: Bearer ${secret}' \\
  -H 'Content-Type: application/json' \\
  -d '{"title":"Checkout returns 500","severity":"high","kind":"error","environment":"production","fingerprint":"checkout-500"}'`;

const stepsFor = (
  kind: SignalSourceKind,
  url: string,
  secret: string
): ReactNode[] => {
  switch (kind) {
    case "webhook":
      return [
        <>
          POST JSON to the URL with <Code>Authorization: Bearer {secret}</Code>,
          or sign the body:{" "}
          <Code>X-Handoff-Signature: t=&lt;unix&gt;,v1=&lt;hex&gt;</Code> where
          the hex is HMAC-SHA256 of <Code>{SIGNED_PAYLOAD}</Code> with the
          secret.
        </>,
        <>
          Send <Code>title</Code> (required) and any of <Code>severity</Code>{" "}
          (critical, high, medium, low, info), <Code>kind</Code>,{" "}
          <Code>summary</Code>, <Code>fingerprint</Code>,{" "}
          <Code>environment</Code>, <Code>subject</Code>, <Code>repo</Code>,{" "}
          <Code>url</Code> and <Code>attributes</Code>. Same fingerprint = same
          signal.
        </>,
        <>
          Retries: send an <Code>Idempotency-Key</Code> header and duplicates
          are ignored.
        </>,
      ];
    case "posthog":
      return [
        <>
          In PostHog, open <b>Data pipelines → Destinations → New</b> and pick{" "}
          <b>HTTP Webhook</b>.
        </>,
        <>
          Set the webhook URL to the URL above, method POST, and add the header{" "}
          <Code>Authorization: Bearer {secret}</Code>.
        </>,
        <>
          Filter on the events <Code>$error_tracking_issue_created</Code>,{" "}
          <Code>$error_tracking_issue_reopened</Code> and{" "}
          <Code>$error_tracking_issue_spiking</Code>, then enable it.
        </>,
      ];
    case "sentry":
      return [
        <>
          In Sentry, open{" "}
          <b>Settings → Developer Settings → Custom Integrations</b> and create
          an <b>internal integration</b>.
        </>,
        <>
          Paste the URL above as the <b>Webhook URL</b>, turn on{" "}
          <b>Alert Rule Action</b>, and subscribe to <b>issue</b> webhooks. Give
          it Read access to Issue &amp; Event.
        </>,
        <>
          Save, copy the integration&rsquo;s <b>Client Secret</b> and paste it
          below. Sentry signs every delivery with it.
        </>,
      ];
    case "grafana":
      return [
        <>
          In Grafana, open <b>Alerting → Contact points → Add contact point</b>{" "}
          and choose the <b>Webhook</b> integration.
        </>,
        <>
          Paste the URL above. Under optional settings, set{" "}
          <b>HMAC signature secret</b> to the secret (or the authorization
          header to <Code>Bearer {secret}</Code>).
        </>,
        <>
          Save, then route alerts to it from a notification policy. Grafana
          groups repeats by alert fingerprint.
        </>,
      ];
    case "vercel":
      return [
        <>
          In Vercel, open <b>Team Settings → Webhooks → Create Webhook</b>.
        </>,
        <>
          Select the <b>deployment.error</b> event (and the projects to watch),
          and paste the URL above as the endpoint.
        </>,
        <>
          Vercel shows a signing secret once. Paste it below so Handoff can
          verify <Code>x-vercel-signature</Code>.
        </>,
      ];
    case "linear":
      return [
        <>
          In Linear, open <b>Settings → API → Webhooks → New webhook</b> (an
          admin can do this).
        </>,
        <>
          Paste the URL above, pick the teams, and subscribe to <b>Issues</b>.
        </>,
        <>
          Copy the webhook&rsquo;s <b>signing secret</b> and paste it below.
        </>,
      ];
    case "github":
      return [
        <>
          GitHub signals come through the Handoff GitHub App: no URL or secret
          to copy.
        </>,
        <>
          Install the GitHub App if you haven&rsquo;t (the button below, or
          Repositories). Failed workflow runs and labeled issues on installed
          repositories show up here.
        </>,
      ];
    default:
      return [url];
  }
};

/** Numbered per-vendor instructions (the secret inline when known). */
export const SetupSteps = ({
  kind,
  url,
  secret,
}: {
  kind: SignalSourceKind;
  secret?: string | null;
  url: string | null;
}) => {
  const steps = stepsFor(kind, url ?? "", secret ?? SECRET_PLACEHOLDER);
  return (
    <div className="flex flex-col gap-2.5">
      <ol className="text-fg-2 marker:text-fg-4 flex list-decimal flex-col gap-1.5 pl-4 text-sm leading-[1.55]">
        {steps.map((step, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static instructions
          <li key={index}>{step}</li>
        ))}
      </ol>
      {kind === "webhook" && url ? (
        <pre className="bg-sunken text-fg-2 overflow-x-auto rounded-lg border p-3 font-mono text-xs leading-[1.6] [overflow-wrap:anywhere] whitespace-pre-wrap">
          {curlExample(url, secret ?? SECRET_PLACEHOLDER)}
        </pre>
      ) : null}
    </div>
  );
};

/** Paste-back of a vendor-generated signing secret (Sentry, Vercel, Linear). */
export const VendorSecretForm = ({
  sourceId,
  kind,
  onSaved,
}: {
  kind: SignalSourceKind;
  onSaved?: () => void;
  sourceId: SignalSourceId;
}) => {
  const setSecret = useSetSigningSecret();
  const id = useId();
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onValue = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setValue(event.target.value);
    setError(null);
  }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!value.trim()) {
      setError("Paste the signing secret.");
      return;
    }
    setPending(true);
    try {
      await setSecret({ id: sourceId, secret: value.trim() });
      setValue("");
      toast.success(`Saved the ${sourceLabel(kind)} signing secret`);
      onSaved?.();
    } catch (failure) {
      setError(
        signalErrorMessage(failure, "Couldn't save the secret. Try again.")
      );
    } finally {
      setPending(false);
    }
  };
  const label =
    kind === "sentry"
      ? "Sentry Client Secret"
      : `${sourceLabel(kind)} signing secret`;
  return (
    <form className="flex flex-col gap-1.5" onSubmit={submit}>
      <label className="text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Icon
            aria-hidden="true"
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            icon={Key01Icon}
          />
          <Input
            aria-invalid={error ? true : undefined}
            autoComplete="off"
            className="pl-[30px] font-mono text-xs"
            id={id}
            onChange={onValue}
            placeholder="Paste the secret"
            spellCheck={false}
            type="password"
            value={value}
          />
        </div>
        <Button disabled={pending} size="sm" type="submit">
          {pending ? <Spinner /> : null}
          Save
        </Button>
      </div>
      {error ? (
        <p className="text-red flex items-start gap-1 text-xs" role="alert">
          <Icon
            aria-hidden="true"
            className="mt-px size-3 shrink-0"
            icon={AlertCircleIcon}
          />
          {error}
        </p>
      ) : (
        <p className="text-fg-3 text-xs">
          Stored encrypted. Handoff only uses it to verify deliveries.
        </p>
      )}
    </form>
  );
};
