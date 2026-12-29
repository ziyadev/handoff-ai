import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useState } from "react";
import { toast } from "sonner";
import { CodeBlock } from "#/components/settings/code-block.tsx";
import {
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { CrashSettings } from "#/lib/crash-reports.ts";
import {
  useCrashReportSettings,
  useSetCrashReports,
} from "#/lib/crash-reports.ts";

const SWITCH_ID = "send-crash-reports";

const SENT = [
  "The kind of error and where in Handoff's own code it happened (file, line, function)",
  "Which part broke: the window, the background app, the desktop shell or an agent run",
  "For a failed agent run, only why it failed (signed out, usage limit or other)",
  "The Handoff version, your OS and a random ID made for this install",
] as const;

const NEVER = [
  "Your prompts, chats, files or what agents wrote",
  "Error messages, file paths, links or anything you typed",
  "Your name, email, keys or tokens",
] as const;

const WhatWeSend = ({ example }: { example: CrashSettings["example"] }) => {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible className="py-3" onOpenChange={setOpen} open={open}>
      <CollapsibleTrigger asChild>
        <button
          className="text-fg-2 hover:text-foreground flex items-center gap-1.5 text-sm font-medium transition-colors"
          type="button"
        >
          <Icon
            aria-hidden="true"
            className={cn("size-3.5 transition-transform", open && "rotate-90")}
            icon={ArrowRight01Icon}
          />
          What we send
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-3 flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="text-sm font-medium">Sent</p>
            <ul className="text-fg-2 mt-1 flex list-disc flex-col gap-1 pl-4 text-sm">
              {SENT.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-sm font-medium">Never sent</p>
            <ul className="text-fg-2 mt-1 flex list-disc flex-col gap-1 pl-4 text-sm">
              {NEVER.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
        <CodeBlock
          copyLabel="Copy example report"
          label="An example report"
          text={JSON.stringify(example, null, 2)}
        />
      </CollapsibleContent>
    </Collapsible>
  );
};

/**
 * Settings > About & updates: opt-in crash reports (desktop only). Off until
 * the person turns them on; "What we send" shows the fields and an example.
 */
export const CrashReportsSection = () => {
  const { data: settings, isError } = useCrashReportSettings();
  const save = useSetCrashReports();
  if (isError) {
    return null;
  }
  const onCheckedChange = (enabled: boolean) => {
    save.mutate(enabled, {
      onSuccess: () => {
        toast.success(
          enabled
            ? "Crash reports on. Thank you for helping fix bugs."
            : "Crash reports off. Nothing is sent."
        );
      },
      onError: (error) => {
        toast.error(error.message);
      },
    });
  };
  return (
    <SettingsSection
      description="When something in Handoff breaks, a small report helps the Handoff team fix it. Off unless you turn it on."
      title="Crash reports"
    >
      <SettingsRow
        description="Only what went wrong and where in Handoff's code. Never your prompts, chats, files or personal details."
        htmlFor={SWITCH_ID}
        title="Send crash reports"
      >
        <Switch
          checked={settings?.enabled ?? false}
          disabled={!settings || save.isPending}
          id={SWITCH_ID}
          onCheckedChange={onCheckedChange}
        />
      </SettingsRow>
      {settings && !settings.configured ? (
        <SettingsNote className="my-3">
          This build of Handoff has nowhere to send reports, so nothing leaves
          your computer even when this is on.
        </SettingsNote>
      ) : null}
      {settings ? <WhatWeSend example={settings.example} /> : null}
    </SettingsSection>
  );
};
