import {
  ExternalLinkIcon,
  HandIcon,
  LockIcon,
  MonitorOffIcon,
  RotateCwIcon,
  SendIcon,
} from "lucide-react";
import { useCallback, useState } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { notBuiltYet } from "#/components/nav-items.ts";
import { Button } from "#/components/ui/button.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { PreviewTabProps } from "#/components/workspace/types.ts";

// Preview of the sandbox's dev server. MOCK: the frame renders a static page
// (`srcDoc`) instead of loading the sandbox URL, so nothing leaves the app.

const START_DEV_SERVER =
  "Start the dev server (bun run dev) so I can preview the change.";

// The app under test, not Handoff UI: plain styles on purpose.
const MOCK_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  *{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,sans-serif;color:#111;background:#fafafa}
  header{display:flex;align-items:center;gap:8px;padding:14px 24px;border-bottom:1px solid #e5e5e5;background:#fff;font-weight:600}
  header span{width:18px;height:18px;border-radius:5px;background:#111}
  main{max-width:440px;margin:32px auto;padding:0 16px}
  h1{font-size:22px;margin:0 0 16px}
  .card{background:#fff;border:1px solid #e5e5e5;border-radius:10px;padding:16px}
  .row{display:flex;justify-content:space-between;padding:6px 0}
  .muted{color:#666}.total{font-weight:600;border-top:1px solid #eee;margin-top:6px;padding-top:12px}
  .saved{display:flex;gap:10px;align-items:center;margin:16px 0;padding:12px;border:1px solid #d4d4d4;border-radius:8px;background:#fff}
  .brand{font:600 11px system-ui;background:#1a1f71;color:#fff;border-radius:4px;padding:3px 6px}
  button{width:100%;height:42px;border:0;border-radius:8px;background:#111;color:#fff;font:600 14px system-ui}
  .ok{margin-top:12px;color:#15803d;font-size:13px;text-align:center}
</style></head>
<body><header><span></span>Acme</header>
<main><h1>Checkout</h1>
<div class="card">
  <div class="row"><span>Trail runner 2</span><span>$36.00</span></div>
  <div class="row muted"><span>Shipping</span><span>$6.00</span></div>
  <div class="row total"><span>Total</span><span>$42.00</span></div>
</div>
<div class="saved"><span class="brand">VISA</span><span>Saved card •••• 4242</span></div>
<button type="button">Pay $42.00</button>
<p class="ok">Saved cards charge in your store's settlement currency (USD).</p>
</main></body></html>`;

const IconAction = ({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof RotateCwIcon;
  label: string;
  onClick: () => void;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        onClick={onClick}
        size="icon-sm"
        variant="ghost"
      >
        <Icon />
      </Button>
    </TooltipTrigger>
    <TooltipContent side="bottom">{label}</TooltipContent>
  </Tooltip>
);

const openExternal = () => notBuiltYet("Opening sandbox previews");

export const PreviewTab = ({
  data,
  driving,
  onAskAgent,
  session,
}: PreviewTabProps) => {
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => setReloads((count) => count + 1), []);
  const ask = useCallback(() => onAskAgent(START_DEV_SERVER), [onAskAgent]);
  const { preview } = data;
  const ended = session.state === "finished" || session.state === "failed";

  if (preview.status !== "running" || !preview.url) {
    const AskIcon = driving ? SendIcon : HandIcon;
    return (
      <EmptyState
        description={
          ended
            ? "The session has ended, so its sandbox is shut down."
            : `Ask ${session.agent} to start one and the preview shows up here.`
        }
        icon={MonitorOffIcon}
        title="No dev server running"
      >
        {ended ? null : (
          <Button onClick={ask} size="sm" variant="secondary">
            <AskIcon />
            {driving
              ? `Ask ${session.agent} to start one`
              : `Take over to ask ${session.agent}`}
          </Button>
        )}
      </EmptyState>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        <IconAction
          icon={RotateCwIcon}
          label="Reload preview"
          onClick={reload}
        />
        <p className="bg-sunken text-fg-2 flex h-6.5 min-w-0 flex-1 items-center gap-1.5 rounded-md border px-2 font-mono text-[11px]">
          <LockIcon aria-hidden="true" className="text-fg-4 size-3 shrink-0" />
          <span className="sr-only">Preview URL </span>
          <span className="truncate">{preview.url}</span>
        </p>
        <IconAction
          icon={ExternalLinkIcon}
          label="Open in new tab"
          onClick={openExternal}
        />
      </div>
      <div className="bg-sunken min-h-0 flex-1 p-3 max-sm:p-0">
        <iframe
          className="size-full rounded-lg border bg-white max-sm:rounded-none max-sm:border-0"
          key={reloads}
          sandbox=""
          srcDoc={MOCK_PAGE}
          title={`${session.agent}'s dev server preview`}
        />
      </div>
    </div>
  );
};
