import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { ArrowLeft01Icon, Copy01Icon } from "@hugeicons/core-free-icons";
import { useAction, useConvex } from "convex/react";
import type { ChangeEvent, FormEvent, MouseEvent, ReactNode } from "react";
import { useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { closePopup, navigatePopup, openBlankPopup } from "#/lib/auth-popup.ts";
import type { CustomerProvider } from "#/lib/customer-inbox.ts";
import {
  CUSTOMER_PROVIDERS,
  PROVIDER_BLURB,
  PROVIDER_ICON,
  PROVIDER_LABEL,
} from "#/lib/customer-inbox.ts";
import { errorMessage } from "#/lib/repositories.ts";

// "Connect an account" for customer messages (docs/inbox-connectors.md).
// Each provider asks for what its official API needs; nothing pasted here
// is shown again or given to an agent (the backend stores it encrypted).

const POPUP_NAME = "handoff-customer-inbox-auth";

export interface WebhookSetup {
  verifyToken: string;
  webhookUrl: string;
}

const TextField = ({
  help,
  label,
  onChange,
  placeholder,
  secret = false,
  value,
}: {
  help?: ReactNode;
  label: string;
  onChange: (value: string) => void;
  placeholder?: string;
  secret?: boolean;
  value: string;
}) => {
  const id = useId();
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
    [onChange]
  );
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      <Input
        autoComplete="off"
        id={id}
        onChange={change}
        placeholder={placeholder}
        spellCheck={false}
        type={secret ? "password" : "text"}
        value={value}
      />
      {help ? <p className="text-fg-3 text-xs">{help}</p> : null}
    </div>
  );
};

const Steps = ({ children }: { children: ReactNode }) => (
  <ol className="text-fg-2 bg-surface-2 list-decimal rounded-lg border py-2.5 pr-3 pl-7 text-sm [&>li+li]:mt-1">
    {children}
  </ol>
);

const Footer = ({
  disabled,
  label,
  onCancel,
}: {
  disabled: boolean;
  label: string;
  onCancel: () => void;
}) => (
  <div className="flex items-center gap-2 border-t px-4 py-3">
    <span className="flex-1" />
    <Button onClick={onCancel} type="button" variant="ghost">
      Cancel
    </Button>
    <Button disabled={disabled} type="submit">
      {label}
    </Button>
  </div>
);

const useSubmit = (run: () => Promise<void>) => {
  const [pending, setPending] = useState(false);
  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (pending) {
        return;
      }
      setPending(true);
      try {
        await run();
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't connect. Try again."));
      } finally {
        setPending(false);
      }
    },
    [pending, run]
  );
  return { pending, submit };
};

/** Waits for the loopback sign-in to finish (integrations.authRequest). */
const useAuthWatch = () => {
  const convex = useConvex();
  return useCallback(
    (requestId: Id<"integrationAuthRequests">) =>
      new Promise<void>((resolve, reject) => {
        const watch = convex.watchQuery(api.integrations.authRequest, {
          requestId,
        });
        let unsubscribe: (() => void) | undefined;
        const check = () => {
          const result = watch.localQueryResult();
          if (result?.status === "done") {
            unsubscribe?.();
            resolve();
          } else if (result?.status === "error" || result === null) {
            unsubscribe?.();
            reject(
              new Error(result?.error ?? "Sign-in didn't finish. Try again.")
            );
          }
        };
        unsubscribe = watch.onUpdate(check);
        check();
      }),
    [convex]
  );
};

const GmailForm = ({
  onCancel,
  onDone,
}: {
  onCancel: () => void;
  onDone: () => void;
}) => {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [waiting, setWaiting] = useState(false);
  const start = useAction(api.customerInboxSync.startGmail);
  const watchAuth = useAuthWatch();
  const run = useCallback(async () => {
    // Opened in the click, before any await, so it isn't blocked.
    const popup = openBlankPopup(POPUP_NAME);
    try {
      const { requestId, url } = await start({ clientId, clientSecret });
      if (!navigatePopup(popup, url)) {
        window.open(url, POPUP_NAME);
      }
      setWaiting(true);
      await watchAuth(requestId);
      toast.success("Gmail connected");
      onDone();
    } catch (error) {
      closePopup(popup);
      throw error;
    } finally {
      setWaiting(false);
    }
  }, [clientId, clientSecret, onDone, start, watchAuth]);
  const { pending, submit } = useSubmit(run);
  return (
    <form className="flex min-h-0 flex-col" onSubmit={submit}>
      <div className="flex flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
        <Steps>
          <li>
            In Google Cloud Console, create a project and turn on the Gmail API.
          </li>
          <li>
            Set up the OAuth consent screen and add your own address as a test
            user.
          </li>
          <li>
            Create an OAuth client of type <strong>Desktop app</strong> and
            paste its ID and secret here.
          </li>
        </Steps>
        <TextField
          label="Client ID"
          onChange={setClientId}
          placeholder="1234-abc.apps.googleusercontent.com"
          value={clientId}
        />
        <TextField
          help="Stored encrypted on this computer. Agents never see it."
          label="Client secret"
          onChange={setClientSecret}
          secret
          value={clientSecret}
        />
        {waiting ? (
          <p className="text-fg-2 text-sm" role="status">
            Finish signing in with Google in the window that opened.
          </p>
        ) : null}
      </div>
      <Footer
        disabled={pending || !(clientId.trim() && clientSecret.trim())}
        label="Sign in with Google"
        onCancel={onCancel}
      />
    </form>
  );
};

const CopyLine = ({ label, value }: { label: string; value: string }) => {
  const copy = useCallback(() => {
    navigator.clipboard
      .writeText(value)
      .then(() => toast.success(`${label} copied`))
      .catch(() => toast.error("Couldn't copy. Select it and copy it."));
  }, [label, value]);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <code className="bg-surface-2 min-w-0 flex-1 truncate rounded-md border px-2 py-1.5 font-mono text-xs">
          {value}
        </code>
        <Button
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={copy}
          size="sm"
          type="button"
          variant="secondary"
        >
          <Icon icon={Copy01Icon} />
        </Button>
      </div>
    </div>
  );
};

export const WebhookSteps = ({ setup }: { setup: WebhookSetup }) => (
  <div className="flex flex-col gap-3">
    <p className="text-fg-2 text-sm">
      Last step: in your Meta app, open WhatsApp &gt; Configuration, paste these
      as the callback URL and verify token, and subscribe to{" "}
      <strong>messages</strong>. Meta needs to reach this address from the
      internet (see the setup guide).
    </p>
    <CopyLine label="Callback URL" value={setup.webhookUrl} />
    <CopyLine label="Verify token" value={setup.verifyToken} />
  </div>
);

const WhatsappForm = ({
  onCancel,
  onConnected,
}: {
  onCancel: () => void;
  onConnected: (setup: WebhookSetup) => void;
}) => {
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const connect = useAction(api.customerInboxSync.connectWhatsapp);
  const run = useCallback(async () => {
    const result = await connect({ phoneNumberId, accessToken, appSecret });
    toast.success("WhatsApp connected");
    onConnected(result);
  }, [accessToken, appSecret, connect, onConnected, phoneNumberId]);
  const { pending, submit } = useSubmit(run);
  return (
    <form className="flex min-h-0 flex-col" onSubmit={submit}>
      <div className="flex flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
        <Steps>
          <li>
            In Meta for Developers, create a Business app and add WhatsApp.
          </li>
          <li>
            Copy the <strong>Phone number ID</strong> from WhatsApp &gt; API
            Setup.
          </li>
          <li>
            Create a system user token with whatsapp_business_messaging, and
            copy the app secret from App settings &gt; Basic.
          </li>
        </Steps>
        <TextField
          label="Phone number ID"
          onChange={setPhoneNumberId}
          placeholder="106540352242922"
          value={phoneNumberId}
        />
        <TextField
          label="Access token"
          onChange={setAccessToken}
          secret
          value={accessToken}
        />
        <TextField
          help="Checks that messages really come from Meta. Stored encrypted; agents never see these."
          label="App secret"
          onChange={setAppSecret}
          secret
          value={appSecret}
        />
      </div>
      <Footer
        disabled={
          pending ||
          !(phoneNumberId.trim() && accessToken.trim() && appSecret.trim())
        }
        label="Connect WhatsApp"
        onCancel={onCancel}
      />
    </form>
  );
};

const InstagramForm = ({
  onCancel,
  onDone,
}: {
  onCancel: () => void;
  onDone: () => void;
}) => {
  const [accessToken, setAccessToken] = useState("");
  const connect = useAction(api.customerInboxSync.connectInstagram);
  const run = useCallback(async () => {
    await connect({ accessToken });
    toast.success("Instagram connected");
    onDone();
  }, [accessToken, connect, onDone]);
  const { pending, submit } = useSubmit(run);
  return (
    <form className="flex min-h-0 flex-col" onSubmit={submit}>
      <div className="flex flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
        <Steps>
          <li>
            Your Instagram account must be a professional (business or creator)
            account.
          </li>
          <li>
            In Meta for Developers, create an app and add Instagram (API setup
            with Instagram login).
          </li>
          <li>
            Add your account and generate its access token, with
            instagram_business_manage_messages.
          </li>
        </Steps>
        <TextField
          help="Stored encrypted on this computer and renewed before it runs out. Agents never see it."
          label="Access token"
          onChange={setAccessToken}
          secret
          value={accessToken}
        />
      </div>
      <Footer
        disabled={pending || !accessToken.trim()}
        label="Connect Instagram"
        onCancel={onCancel}
      />
    </form>
  );
};

const ProviderChoice = ({
  onPick,
}: {
  onPick: (provider: CustomerProvider) => void;
}) => {
  const pick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const provider = CUSTOMER_PROVIDERS.find(
        (option) => option === event.currentTarget.dataset.provider
      );
      if (provider) {
        onPick(provider);
      }
    },
    [onPick]
  );
  return (
    <ul
      aria-label="Where your customers write"
      className="flex flex-col gap-2 px-4 py-3.5"
    >
      {CUSTOMER_PROVIDERS.map((provider) => (
        <li key={provider}>
          <button
            className="hover:bg-surface-2 focus-visible:outline-ring flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-2"
            data-provider={provider}
            onClick={pick}
            type="button"
          >
            <span className="bg-surface-2 text-fg-2 flex size-8 shrink-0 items-center justify-center rounded-lg border">
              <Icon icon={PROVIDER_ICON[provider]} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-base font-medium">
                {PROVIDER_LABEL[provider]}
              </span>
              <span className="text-fg-3 text-sm">
                {PROVIDER_BLURB[provider]}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
};

type Step =
  | { kind: "choose" }
  | { kind: "form"; provider: CustomerProvider }
  | { kind: "webhook"; setup: WebhookSetup };

const StepBody = ({
  close,
  setStep,
  step,
}: {
  close: () => void;
  setStep: (step: Step) => void;
  step: Step;
}) => {
  const onWebhook = useCallback(
    (setup: WebhookSetup) => setStep({ kind: "webhook", setup }),
    [setStep]
  );
  const onPick = useCallback(
    (provider: CustomerProvider) => setStep({ kind: "form", provider }),
    [setStep]
  );
  if (step.kind === "choose") {
    return <ProviderChoice onPick={onPick} />;
  }
  if (step.kind === "webhook") {
    return (
      <>
        <div className="px-4 py-3.5">
          <WebhookSteps setup={step.setup} />
        </div>
        <div className="flex items-center gap-2 border-t px-4 py-3">
          <span className="flex-1" />
          <Button onClick={close} type="button">
            Done
          </Button>
        </div>
      </>
    );
  }
  if (step.provider === "gmail") {
    return <GmailForm onCancel={close} onDone={close} />;
  }
  if (step.provider === "whatsapp") {
    return <WhatsappForm onCancel={close} onConnected={onWebhook} />;
  }
  return <InstagramForm onCancel={close} onDone={close} />;
};

const titleOf = (step: Step): string => {
  if (step.kind === "form") {
    return `Connect ${PROVIDER_LABEL[step.provider]}`;
  }
  return step.kind === "webhook"
    ? "Point WhatsApp at Handoff"
    : "Connect customer messages";
};

export const CustomerConnectDialog = ({
  onOpenChange,
  open,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const back = useCallback(() => setStep({ kind: "choose" }), []);
  useEffect(() => {
    if (!open) {
      setStep({ kind: "choose" });
    }
  }, [open]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[min(560px,calc(100%-2rem))] gap-0 p-0">
        <div className="flex items-start gap-2 px-4 pt-3.5 pr-12">
          {step.kind === "form" ? (
            <Button
              aria-label="Back"
              className="-ml-1.5"
              onClick={back}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <Icon icon={ArrowLeft01Icon} />
            </Button>
          ) : null}
          <div className="flex flex-col gap-1">
            <DialogTitle>{titleOf(step)}</DialogTitle>
            <DialogDescription className="text-fg-2 text-sm">
              Agents read new messages and draft replies. Nothing is sent until
              you approve that exact reply.
            </DialogDescription>
          </div>
        </div>
        {open ? <StepBody close={close} setStep={setStep} step={step} /> : null}
      </DialogContent>
    </Dialog>
  );
};
