import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  Copy01Icon,
  LinkSquare02Icon,
  Plug01Icon,
  RefreshIcon,
  Unlink02Icon,
} from "@hugeicons/core-free-icons";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type {
  BrowserName,
  BrowserStatus,
  ExtensionCheck,
} from "#/lib/browser.ts";
import { useExtensionActions } from "#/lib/browser.ts";

// Settings > Connections > Web browser > Your browser (docs/browser.md
// "Your own browser"): agents use the person's own Chrome, Edge or Brave,
// with their sign-ins, through Handoff's extension. Three steps: install
// the extension, turn it on, connect; then a check says it works, or the
// one thing to fix.

const BROWSERS: BrowserName[] = ["Chrome", "Edge", "Brave"];

const Dot = () => (
  <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
);

type Extension = BrowserStatus["extension"];

const StateBadge = ({
  check,
  extension,
}: {
  check: ExtensionCheck | undefined;
  extension: Extension;
}) => {
  if (check && !check.ok) {
    return (
      <Badge variant="red">
        <Dot />
        Needs a fix
      </Badge>
    );
  }
  if (extension.connected) {
    return (
      <Badge variant="green">
        <Dot />
        {check?.ok ? "Connected · working" : "Connected"}
      </Badge>
    );
  }
  return extension.paired ? (
    <Badge variant="amber">
      <Dot />
      Off
    </Badge>
  ) : (
    <Badge>
      <Dot />
      Not connected
    </Badge>
  );
};

const metaOf = (extension: Extension): string => {
  if (extension.connected) {
    return `Agents use your ${extension.browser ?? "browser"}, with your sign-ins. Each task's tabs open in their own tab group, named after the task.`;
  }
  if (extension.paired) {
    return "Turn on the Handoff extension in your browser. Until then agents use the Handoff browser below.";
  }
  return "Let agents use your own Chrome, Edge or Brave, where you're already signed in. Each task's tabs open in their own tab group you can watch.";
};

const Step = ({
  children,
  number,
  title,
}: {
  children?: React.ReactNode;
  number: number;
  title: string;
}) => (
  <li className="flex gap-3">
    <span className="bg-surface-2 text-fg-2 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs font-medium">
      {number}
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="text-sm font-medium">{title}</span>
      {children}
    </span>
  </li>
);

const CheckResult = ({ check }: { check: ExtensionCheck }) => (
  <div
    className="border-divider flex flex-col gap-1.5 border-t px-3.5 py-2.5"
    role="status"
  >
    {check.ok ? (
      <span className="text-green flex items-center gap-1.5 text-sm font-medium">
        <Icon icon={CheckmarkCircle02Icon} />
        Connected · working
      </span>
    ) : (
      <span className="text-red flex items-center gap-1.5 text-sm">
        <Icon icon={Alert02Icon} />
        {check.problem ?? "Something isn't working yet."}
      </span>
    )}
    {check.steps.length > 0 ? (
      <ul className="text-fg-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {check.steps.map((step) => (
          <li className="flex items-center gap-1" key={step.id}>
            <Icon
              className={step.ok ? "text-green" : "text-red"}
              icon={step.ok ? CheckmarkCircle02Icon : Alert02Icon}
            />
            {step.text}
          </li>
        ))}
      </ul>
    ) : null}
  </div>
);

const copyText = (text: string) => {
  navigator.clipboard
    .writeText(text)
    .then(() => toast.success("Folder path copied"))
    .catch(() => toast.error("Couldn't copy the path."));
};

const SetupSteps = ({
  browser,
  canManage,
  folder,
  onBrowser,
  actions,
}: {
  actions: ReturnType<typeof useExtensionActions>;
  browser: BrowserName;
  canManage: boolean;
  folder: string | undefined;
  onBrowser: (browser: BrowserName) => void;
}) => {
  const busy = actions.pending !== undefined;
  const { connect, install } = actions;
  const pick = useCallback(
    (value: string) => {
      const picked = BROWSERS.find((name) => name === value);
      if (picked) {
        onBrowser(picked);
      }
    },
    [onBrowser]
  );
  const openPage = useCallback(() => {
    install(browser).catch(() => undefined);
  }, [browser, install]);
  const pair = useCallback(() => {
    connect(browser).catch(() => undefined);
  }, [browser, connect]);
  const copyFolder = useCallback(() => {
    if (folder) {
      copyText(folder);
    }
  }, [folder]);
  return (
    <ol className="border-divider flex flex-col gap-3.5 border-t px-3.5 py-3">
      <Step number={1} title="Install the Handoff extension">
        <ToggleGroup
          aria-label="Your browser"
          onValueChange={pick}
          type="single"
          value={browser}
        >
          {BROWSERS.map((name) => (
            <ToggleGroupItem key={name} value={name}>
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="text-fg-3 text-sm">
          Open the extensions page, turn on Developer mode, click Load unpacked
          and pick the Handoff extension folder (it opens with the page).
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Button
            disabled={!canManage || busy}
            onClick={openPage}
            size="sm"
            variant="secondary"
          >
            {actions.pending === "install" ? (
              <Spinner className="size-3 border-[1.5px]" />
            ) : (
              <Icon icon={LinkSquare02Icon} />
            )}
            Open extensions page
          </Button>
          {folder ? (
            <Button
              onClick={copyFolder}
              size="sm"
              title={folder}
              variant="ghost"
            >
              <Icon icon={Copy01Icon} />
              Copy folder path
            </Button>
          ) : null}
        </span>
      </Step>
      <Step number={2} title="Turn it on">
        <span className="text-fg-3 text-sm">
          Make sure Handoff is switched on in the extensions list.
        </span>
      </Step>
      <Step number={3} title="Connect">
        <span className="text-fg-3 text-sm">
          Handoff opens a page in your browser to pair with the extension, then
          checks that agents can open a tab group, read the page and use your
          sign-ins. Handoff never reads your passwords or copies your cookies.
        </span>
        <span>
          <Button disabled={!canManage || busy} onClick={pair} size="sm">
            {actions.pending === "connect" ? (
              <Spinner className="size-3 border-[1.5px]" />
            ) : (
              <Icon icon={Plug01Icon} />
            )}
            Connect your browser
          </Button>
        </span>
      </Step>
    </ol>
  );
};

export const BrowserExtensionCard = ({
  canManage,
  status,
}: {
  canManage: boolean;
  status: BrowserStatus | undefined;
}) => {
  const actions = useExtensionActions();
  const [browser, setBrowser] = useState<BrowserName>("Chrome");
  const extension: Extension = status?.extension ?? {
    paired: false,
    connected: false,
  };
  const folder = actions.folder ?? extension.folder;
  const busy = actions.pending !== undefined;
  const showSetup = !extension.connected;
  const { disconnect, recheck } = actions;
  const checkAgain = useCallback(() => {
    recheck().catch(() => undefined);
  }, [recheck]);
  const forget = useCallback(() => {
    disconnect().catch(() => undefined);
  }, [disconnect]);
  return (
    <div className="bg-card overflow-hidden rounded-xl border">
      <div className="flex min-h-14 flex-wrap items-center gap-3 px-3.5 py-2">
        <span className="bg-surface-2 text-fg-2 flex size-8 shrink-0 items-center justify-center rounded-lg border">
          <Icon icon={Plug01Icon} />
        </span>
        <span className="flex min-w-0 flex-1 basis-48 flex-col">
          <span className="flex items-center gap-2 text-base font-medium">
            Your browser
            <StateBadge check={actions.check} extension={extension} />
          </span>
          <span className="text-fg-3 text-sm">{metaOf(extension)}</span>
        </span>
        {extension.paired ? (
          <span className="flex items-center gap-1.5">
            <Button
              disabled={busy}
              onClick={checkAgain}
              size="sm"
              variant="secondary"
            >
              {actions.pending === "check" ? (
                <Spinner className="size-3 border-[1.5px]" />
              ) : (
                <Icon icon={RefreshIcon} />
              )}
              Check
            </Button>
            <Button
              aria-label="Disconnect your browser"
              disabled={!canManage || busy}
              onClick={forget}
              size="sm"
              variant="ghost"
            >
              <Icon icon={Unlink02Icon} />
              Disconnect
            </Button>
          </span>
        ) : null}
      </div>
      {actions.check ? <CheckResult check={actions.check} /> : null}
      {showSetup ? (
        <SetupSteps
          actions={actions}
          browser={browser}
          canManage={canManage}
          folder={folder}
          onBrowser={setBrowser}
        />
      ) : null}
    </div>
  );
};
