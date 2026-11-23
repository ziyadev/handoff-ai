import type { ErrorComponentProps } from "@tanstack/react-router";
import { useRouter } from "@tanstack/react-router";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { Button } from "#/components/ui/button.tsx";

const reload = () => window.location.reload();

export const RootErrorPage = ({ error, reset }: ErrorComponentProps) => {
  const router = useRouter();
  const tryAgain = async () => {
    await router.invalidate();
    reset();
  };
  return (
    <PublicShell minimal>
      <div className="mx-auto flex max-w-[420px] flex-col items-center gap-3 px-6 pt-28 pb-32 text-center max-sm:pt-16">
        <p className="text-fg-3 font-mono text-xs tracking-[0.08em]">ERROR</p>
        <h1 className="text-xl font-semibold tracking-[-0.018em]">
          Something went wrong
        </h1>
        <p className="text-fg-2 text-base">
          Handoff hit an error loading this page. Try again; if it keeps
          happening, reload the page.
        </p>
        <div className="mt-2 flex gap-2">
          <Button onClick={tryAgain}>Try again</Button>
          <Button onClick={reload} variant="secondary">
            Reload
          </Button>
        </div>
        {import.meta.env.DEV ? (
          <pre className="bg-sunken text-fg-2 mt-4 w-full rounded-lg border p-3 text-left font-mono text-xs break-words whitespace-pre-wrap">
            {error instanceof Error ? error.message : String(error)}
          </pre>
        ) : null}
      </div>
    </PublicShell>
  );
};
