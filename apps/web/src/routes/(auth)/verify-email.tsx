import { MailValidation01Icon } from "@hugeicons/core-free-icons";
import { useForm, useStore } from "@tanstack/react-form";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { FormAlert, SubmitButton } from "#/components/auth/auth-controls.tsx";
import { AuthForm, selectIsSubmitting } from "#/components/auth/auth-form.tsx";
import { AuthLayout } from "#/components/auth/auth-layout.tsx";
import { TextField } from "#/components/auth/text-field.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import {
  DEFAULT_AUTHED_PATH,
  skipEmailPagesOnDesktop,
} from "#/lib/auth-guard.ts";
import { forgotPasswordSchema } from "#/lib/auth-schemas.ts";
import { searchParams, textParam } from "#/lib/search-params.ts";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

const RESEND_COOLDOWN_SECONDS = 30;
const VERIFY_CALLBACK_URL = "/verify-email?verified=true";

// `?verified=true` (Better Auth callback) and `?verified=1` both count; the
// router JSON-parses search values, so these arrive as boolean/number/string.
const TRUTHY_FLAGS = new Set<unknown>([true, 1, "1", "true"]);
const verifiedFlag = (value: unknown) =>
  TRUTHY_FLAGS.has(value) ? true : undefined;

// One page for the whole verification flow:
// - pending ("check your inbox") after sign-up / unverified sign-in, with resend
// - callback: the emailed link verifies, signs in, and lands on ?verified=true
// - error: an invalid/expired link lands on ?error=...
export const Route = createFileRoute("/(auth)/verify-email")({
  validateSearch: searchParams({
    email: textParam,
    verified: verifiedFlag,
    error: textParam,
  }),
  beforeLoad: skipEmailPagesOnDesktop,
  head: () => pageHead(PUBLIC_PAGES.verifyEmail),
  component: VerifyEmailPage,
});

function VerifyEmailPage() {
  const search = Route.useSearch();
  const { isAuthenticated } = Route.useRouteContext();

  if (search.error) {
    // Better Auth redirects with lowercase codes (e.g. ?error=invalid_token).
    return (
      <AuthLayout
        character="triage"
        description={authErrorMessage({
          code: search.error.toUpperCase(),
          status: 400,
        })}
        title="Link didn't work"
      >
        <ResendForm defaultEmail={search.email} />
      </AuthLayout>
    );
  }

  if (search.verified || isAuthenticated) {
    return <VerifiedState isAuthenticated={isAuthenticated} />;
  }

  return (
    <AuthLayout
      character="triage"
      description={
        search.email ? (
          <>
            We sent a verification link to{" "}
            <span className="text-foreground font-medium">{search.email}</span>.
            Open it to finish setting up your account.
          </>
        ) : (
          "We sent you a verification link. Open it to finish setting up your account."
        )
      }
      footer={
        <Link
          className="text-brand font-medium underline-offset-3 hover:underline"
          to="/sign-in"
        >
          Back to sign in
        </Link>
      }
      title="Check your inbox"
    >
      <div className="flex flex-col gap-4">
        <div className="bg-brand-soft flex items-start gap-2.5 rounded-lg px-3 py-2.5 text-sm">
          <Icon
            aria-hidden
            className="text-primary mt-px size-3.5 shrink-0"
            icon={MailValidation01Icon}
          />
          <p className="leading-normal">
            The link expires in 1 hour. Check your spam folder if you don't see
            it.
          </p>
        </div>
        <ResendForm defaultEmail={search.email} />
      </div>
    </AuthLayout>
  );
}

function VerifiedState({ isAuthenticated }: { isAuthenticated: boolean }) {
  return (
    <AuthLayout
      character="triage"
      description={
        isAuthenticated
          ? "Your email is confirmed and you're signed in."
          : "Your email is confirmed. Sign in to continue."
      }
      title="Email verified"
    >
      {isAuthenticated ? (
        <Button asChild className="w-full" size="lg">
          {/* Plain <a>: a full page load starts the Convex client authenticated. */}
          <a href={DEFAULT_AUTHED_PATH}>Continue to Handoff</a>
        </Button>
      ) : (
        <Button asChild className="w-full" size="lg">
          <Link to="/sign-in">Sign in</Link>
        </Button>
      )}
    </AuthLayout>
  );
}

function ResendForm({ defaultEmail }: { defaultEmail?: string }) {
  const [status, setStatus] = useState<{ ok: boolean; message: string }>();
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) {
      return;
    }
    const timer = window.setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const form = useForm({
    defaultValues: { email: defaultEmail ?? "" },
    validators: { onSubmit: forgotPasswordSchema },
    onSubmit: async ({ value }) => {
      setStatus(undefined);
      const { error } = await authClient.sendVerificationEmail({
        email: value.email,
        callbackURL: VERIFY_CALLBACK_URL,
      });
      if (error) {
        setStatus({ ok: false, message: authErrorMessage(error) });
        return;
      }
      setCooldown(RESEND_COOLDOWN_SECONDS);
      setStatus({
        ok: true,
        message: "If that address needs verifying, a new link is on its way.",
      });
    },
  });
  const isSubmitting = useStore(form.store, selectIsSubmitting);

  const submitLabel =
    cooldown > 0 ? `Resend in ${cooldown}s` : "Resend verification email";

  return (
    <AuthForm onSubmit={form.handleSubmit}>
      {status ? (
        <FormAlert variant={status.ok ? "ok" : "danger"}>
          {status.message}
        </FormAlert>
      ) : null}
      {defaultEmail ? null : (
        <form.Field name="email">
          {(field) => (
            <TextField
              autoComplete="email"
              field={field}
              label="Email"
              placeholder="you@company.com"
              type="email"
            />
          )}
        </form.Field>
      )}
      <SubmitButton
        disabled={cooldown > 0}
        pending={isSubmitting}
        variant="secondary"
      >
        {submitLabel}
      </SubmitButton>
    </AuthForm>
  );
}
