import { api } from "@handoff/backend/convex/_generated/api";
import {
  Alert02Icon,
  ArrowDataTransferHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useAction, useMutation } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { useFormatDate } from "#/lib/format-date.ts";
import { errorMessage } from "#/lib/repositories.ts";
import type {
  AgentUsage,
  LimitWindow,
  LoginLimit,
  MeterTone,
} from "#/lib/usage.ts";
import {
  attentionLogins,
  formatTokens,
  hitWindow,
  limitStateNow,
  runsLabel,
  SWITCHABLE_LOGINS,
  toneOfPercent,
  windowPercentNow,
} from "#/lib/usage.ts";

// The usage meter (DESIGN.md 5.10 usage meters, 5.18 alerts): per login, a
// bar per plan window the provider reports (ink, amber from 80%, red at the
// cap); per agent, today's and this week's tokens and runs. A warning or a
// hit limit says which login, which window and when it resets, and offers
// moving the agents to another signed-in login.

const DAY_MS = 86_400_000;

const FILL: Record<MeterTone, string> = {
  ok: "bg-primary",
  warning: "bg-amber",
  limited: "bg-red",
};

/** A usage meter bar: `h-1.5 rounded-[3px]`, ink, amber, then red. */
export const MeterBar = ({
  label,
  percent,
}: {
  label: string;
  percent: number;
}) => {
  const tone = toneOfPercent(percent);
  return (
    <div
      className="bg-surface-3 h-1.5 w-full shrink-0 overflow-hidden rounded-[3px]"
      data-meter={label}
      data-percent={Math.round(percent)}
      data-tone={tone}
    >
      <span className="sr-only">{`${label}: ${Math.round(percent)}% used`}</span>
      <div
        aria-hidden="true"
        className={cn(
          "h-full w-full origin-left rounded-[inherit] transition-transform duration-300",
          FILL[tone]
        )}
        style={{ transform: `scaleX(${Math.min(percent, 100) / 100})` }}
      />
    </div>
  );
};

/** "3:40 PM", or "Dec 30, 3:40 PM" when it is more than a day away. */
const useResetText = () => {
  const format = useFormatDate();
  return (resetsAt: number, now: number): string =>
    resetsAt - now < DAY_MS ? format.time(resetsAt) : format.dateTime(resetsAt);
};

const windowName = (window: LimitWindow | undefined): string =>
  window ? `${window.label.toLowerCase()} limit` : "usage limit";

/** The sentence a warning or a hit limit shows. */
const useLimitText = () => {
  const resetText = useResetText();
  return (limit: LoginLimit, now: number) => {
    const window = hitWindow(limit);
    const resetsAt = limit.resetsAt ?? window?.resetsAt;
    const when =
      resetsAt === undefined
        ? ""
        : ` It resets at ${resetText(resetsAt, now)}.`;
    const who =
      limit.kind === "agents" ? `${limit.label} (agents' login)` : limit.label;
    if (limitStateNow(limit, now) === "limited") {
      const wait =
        limit.kind === "agents"
          ? " Runs on it wait and restart by themselves then."
          : " Agents on it wait until then.";
      return {
        title: `${who} hit its ${windowName(window)}.`,
        body: `${when.trim()}${wait}`.trim(),
      };
    }
    const percent = window ? Math.round(windowPercentNow(window, now)) : 0;
    return {
      title: `${who} is at ${percent}% of its ${windowName(window)}.`,
      body: when.trim(),
    };
  };
};

/** Signed-in gateway logins (desktop app), read once; [] elsewhere. */
const useSignedInLogins = (wanted: boolean): string[] => {
  const status = useAction(api.llmGateway.status);
  const [logins, setLogins] = useState<string[]>([]);
  useEffect(() => {
    if (!(wanted && IS_DESKTOP)) {
      return;
    }
    let live = true;
    status({})
      .then((next) => {
        if (live) {
          setLogins(
            next.providers
              .filter((provider) => provider.signedIn)
              .map((provider) => provider.id)
          );
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [status, wanted]);
  return logins;
};

const SwitchActions = ({
  limit,
  signedIn,
}: {
  limit: LoginLimit;
  signedIn: readonly string[];
}) => {
  const switchLogin = useMutation(api.usage.switchLogin);
  const [busy, setBusy] = useState(false);
  const targets = signedIn.filter(
    (login) => login !== limit.login && SWITCHABLE_LOGINS.includes(login)
  );
  const onSwitch = async (to: string, label: string) => {
    setBusy(true);
    try {
      const { moved } = await switchLogin({ from: limit.login, to });
      toast.success(
        moved === 1
          ? `1 agent moved to ${label}.`
          : `${moved} agents moved to ${label}.`
      );
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't switch the agents."));
    } finally {
      setBusy(false);
    }
  };
  if (targets.length === 0) {
    return (
      <Button asChild size="sm" variant="secondary">
        <Link to="/settings/ai-subscription">Connect another login</Link>
      </Button>
    );
  }
  return (
    <>
      {targets.map((login) => (
        <SwitchButton
          busy={busy}
          key={login}
          label={LOGIN_NAMES[login] ?? login}
          login={login}
          onSwitch={onSwitch}
        />
      ))}
    </>
  );
};

const SwitchButton = ({
  busy,
  label,
  login,
  onSwitch,
}: {
  busy: boolean;
  label: string;
  login: string;
  onSwitch: (to: string, label: string) => Promise<void>;
}) => {
  const onClick = useCallback(() => {
    onSwitch(login, label).catch(() => undefined);
  }, [label, login, onSwitch]);
  return (
    <Button disabled={busy} onClick={onClick} size="sm" variant="secondary">
      <Icon icon={ArrowDataTransferHorizontalIcon} />
      Switch agents to {label}
    </Button>
  );
};

const LOGIN_NAMES: Readonly<Record<string, string>> = {
  anthropic: "Claude",
  "openai-codex": "ChatGPT",
  "google-antigravity": "Google AI",
  "google-gemini-cli": "Gemini CLI",
};

/** One login's warning or hit limit, with what to do about it. */
export const LimitAlert = ({
  limit,
  now,
  signedIn,
}: {
  limit: LoginLimit;
  now: number;
  signedIn: readonly string[];
}) => {
  const text = useLimitText()(limit, now);
  const limited = limitStateNow(limit, now) === "limited";
  const canSwitch = limited && limit.kind === "orchestrator";
  return (
    <Alert
      className="items-start"
      data-limit-state={limited ? "limited" : "warning"}
      data-login={limit.login}
      variant={limited ? "danger" : "warn"}
    >
      <Icon className="mt-0.5" icon={Alert02Icon} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <AlertTitle>{text.title}</AlertTitle>
          {text.body ? <AlertDescription>{text.body}</AlertDescription> : null}
        </div>
        {canSwitch ? (
          <div className="flex flex-wrap gap-1.5">
            <SwitchActions limit={limit} signedIn={signedIn} />
          </div>
        ) : null}
      </div>
    </Alert>
  );
};

/** Every login that needs attention now (none: nothing). */
export const LimitAlerts = ({
  className,
  logins,
  now,
}: {
  className?: string;
  logins: readonly LoginLimit[];
  now: number;
}) => {
  const attention = attentionLogins(logins, now);
  const anyLimited = attention.some(
    (limit) =>
      limit.kind === "orchestrator" && limitStateNow(limit, now) === "limited"
  );
  const signedIn = useSignedInLogins(anyLimited);
  if (attention.length === 0) {
    return null;
  }
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {attention.map((limit) => (
        <LimitAlert
          key={`${limit.kind}:${limit.login}`}
          limit={limit}
          now={now}
          signedIn={signedIn}
        />
      ))}
    </div>
  );
};

/** One login's plan windows, each as a meter with its reset time. */
export const LoginMeters = ({
  limit,
  now,
}: {
  limit: LoginLimit;
  now: number;
}) => {
  const resetText = useResetText();
  if (limit.windows.length === 0) {
    return (
      <p className="text-fg-3 text-sm">
        {limitStateNow(limit, now) === "limited"
          ? "Hit its limit; the provider gave no numbers."
          : "No limit numbers reported yet."}
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2.5">
      {limit.windows.map((window) => {
        const percent = windowPercentNow(window, now);
        return (
          <li className="flex flex-col gap-1" key={window.id}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-fg-2">{window.label}</span>
              <span className="text-fg-3 tabular text-xs">
                {Math.round(percent)}% used
                {window.resetsAt !== undefined && window.resetsAt > now
                  ? ` · resets ${resetText(window.resetsAt, now)}`
                  : ""}
              </span>
            </div>
            <MeterBar
              label={`${limit.label} ${window.label.toLowerCase()} limit`}
              percent={percent}
            />
          </li>
        );
      })}
    </ul>
  );
};

/** Seven tiny bars, one per day (oldest first), scaled to the busiest. */
const WeekSpark = ({ days }: { days: AgentUsage["days"] }) => {
  const peak = Math.max(1, ...days.map((day) => day.tokens));
  return (
    <span aria-hidden="true" className="flex h-4 items-end gap-0.5">
      {days.map((day) => (
        <i
          className={cn(
            "w-1 rounded-[1px]",
            day.tokens > 0 ? "bg-fg-3" : "bg-surface-3"
          )}
          key={day.day}
          style={{ height: `${Math.max(12, (day.tokens / peak) * 100)}%` }}
        />
      ))}
    </span>
  );
};

/** Per agent: today and this week (tokens, runs), most-used first. */
export const AgentUsageTable = ({
  agents,
}: {
  agents: readonly AgentUsage[];
}) => {
  if (agents.length === 0) {
    return (
      <p className="text-fg-3 py-3.5 text-sm">
        No agent has run this week yet.
      </p>
    );
  }
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-fg-3 text-left text-xs">
          <th className="py-2 font-medium" scope="col">
            Agent
          </th>
          <th className="py-2 text-right font-medium" scope="col">
            Today
          </th>
          <th className="py-2 text-right font-medium" scope="col">
            This week
          </th>
          <th className="w-14 py-2 font-medium" scope="col">
            <span className="sr-only">Last 7 days</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {agents.map((agent) => (
          <tr
            className="border-divider border-t"
            data-agent={agent.agentKey}
            key={agent.agentKey}
          >
            <th className="py-2.5 text-left font-medium" scope="row">
              <span className="block truncate">{agent.name}</span>
              <span className="text-fg-3 text-xs font-normal">
                {agent.kind === "orchestrator" ? "Lead" : "Agent"}
              </span>
            </th>
            <td className="tabular py-2.5 text-right">
              {formatTokens(agent.today.tokens)} tokens
              <span className="text-fg-3 block text-xs">
                {runsLabel(agent.today.runs)}
              </span>
            </td>
            <td className="tabular py-2.5 text-right">
              {formatTokens(agent.week.tokens)} tokens
              <span className="text-fg-3 block text-xs">
                {runsLabel(agent.week.runs)}
              </span>
            </td>
            <td className="py-2.5 pl-3">
              <WeekSpark days={agent.days} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};
