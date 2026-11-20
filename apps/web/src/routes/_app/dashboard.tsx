import { createFileRoute, Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ActivityIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  PlusIcon,
  TriangleAlertIcon,
  UserPlusIcon,
} from "lucide-react";
import { useSyncExternalStore } from "react";
import { AppPage } from "#/components/app-page.tsx";
import { AgentAvatar, HarnessPill } from "#/components/entity-avatars.tsx";
import { notBuiltYet } from "#/components/nav-items.ts";
import { StatusIcon, statusLabel } from "#/components/status-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import type { DashboardStat } from "#/lib/mock-data.ts";
import {
  agents,
  dashboardStats,
  harnessHue,
  recentThreads,
} from "#/lib/mock-data.ts";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/dashboard")({
  head: () => ({ meta: seo({ title: "Dashboard" }) }),
  component: DashboardPage,
});

const MORNING_END = 12;
const AFTERNOON_END = 18;

const subscribeNoop = () => () => undefined;
const inviteMember = () => notBuiltYet("Invite member");
const newThread = () => notBuiltYet("New thread");
const greetingNow = () => {
  const hour = new Date().getHours();
  if (hour < MORNING_END) {
    return "Good morning";
  }
  if (hour < AFTERNOON_END) {
    return "Good afternoon";
  }
  return "Good evening";
};
const greetingServer = () => "Welcome back";

const statIcon: Record<string, typeof ActivityIcon> = {
  "Active runs": ActivityIcon,
  "Needs review": GitPullRequestIcon,
  "Merged this week": GitMergeIcon,
  "Failed runs": TriangleAlertIcon,
};

const deltaTone: Record<DashboardStat["tone"], string> = {
  good: "text-green",
  bad: "text-red",
  neutral: "text-fg-3",
};

const agentStatusLabel = {
  running: "Running",
  idle: "Idle",
  error: "Error",
  offline: "Offline",
} as const;

function DashboardPage() {
  const greeting = useSyncExternalStore(
    subscribeNoop,
    greetingNow,
    greetingServer
  );
  const user = useCurrentUser();
  const [firstName] = user.name.split(" ");

  return (
    <AppPage
      actions={
        <>
          <Button onClick={inviteMember} variant="secondary">
            <UserPlusIcon />
            Invite member
          </Button>
          <Button onClick={newThread}>
            <PlusIcon />
            New thread
          </Button>
        </>
      }
      subtitle="Here's what your agents have been up to."
      title={`${greeting}, ${firstName}`}
    >
      {/* DESIGN.md 5.6 KPI stats strip */}
      <div className="max-nav:grid-cols-2 grid grid-cols-4 overflow-hidden rounded-xl border">
        {dashboardStats.map((stat, index) => {
          const Icon = statIcon[stat.label] ?? ActivityIcon;
          return (
            <div
              className={cn(
                "hover:bg-surface-2 flex flex-col gap-1.5 px-4 py-3.5 transition-colors",
                index > 0 && "border-l",
                index >= 2 && "max-nav:border-t",
                index === 2 && "max-nav:border-l-0"
              )}
              key={stat.label}
            >
              <span className="text-fg-2 flex items-center gap-1.5 text-sm">
                <Icon className="text-fg-4 size-3.5" />
                {stat.label}
              </span>
              <span
                className={cn(
                  "text-[22px] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums",
                  stat.tone === "bad" && "text-red"
                )}
              >
                {stat.value}
              </span>
              <span className={cn("text-xs", deltaTone[stat.tone])}>
                {stat.delta}
              </span>
            </div>
          );
        })}
      </div>

      <div className="wide:grid-cols-[1.55fr_1fr] mt-4 grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Recent threads</CardTitle>
            <CardAction>
              <Button asChild size="sm" variant="ghost">
                <Link to="/threads">View all</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <ul className="flex flex-col">
            {recentThreads.map((thread) => (
              <li key={thread.key}>
                <Link
                  className="border-divider hover:bg-surface-2 flex min-h-[38px] items-center gap-2.5 border-t px-3.5 transition-colors"
                  to="/threads"
                >
                  <StatusIcon status={thread.status} />
                  <span className="text-fg-3 font-mono text-[11px]">
                    {thread.key}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-base font-[450]">
                    {thread.title}
                  </span>
                  {thread.harness ? (
                    <span className="max-sm:hidden">
                      <HarnessPill
                        hue={harnessHue[thread.harness]}
                        name={thread.harness}
                      />
                    </span>
                  ) : null}
                  <span className="text-fg-3 w-12 text-right text-xs tabular-nums max-sm:hidden">
                    {thread.cost}
                  </span>
                  <span className="text-fg-3 w-8 text-right text-xs">
                    {thread.time}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Agents</CardTitle>
              <CardAction>
                <Button asChild size="sm" variant="ghost">
                  <Link to="/agents">Manage</Link>
                </Button>
              </CardAction>
            </CardHeader>
            <ul className="flex flex-col">
              {agents.map((agent) => (
                <li
                  className="border-divider flex min-h-[38px] items-center gap-2.5 border-t px-3.5"
                  key={agent.id}
                >
                  <AgentAvatar
                    hue={harnessHue[agent.harness]}
                    size={20}
                    status={agent.status}
                  />
                  <span className="min-w-0 flex-1 truncate text-base font-[450]">
                    {agent.name}
                  </span>
                  <span className="text-fg-3 text-xs">{agent.harness}</span>
                  <span
                    className={cn(
                      "w-14 text-right text-xs",
                      agent.status === "error" ? "text-red" : "text-fg-3"
                    )}
                  >
                    {agentStatusLabel[agent.status]}
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Needs review</CardTitle>
              <CardAction>
                <Button asChild size="sm" variant="ghost">
                  <Link to="/review">Open queue</Link>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="text-fg-2 flex flex-col gap-2 text-sm">
              {recentThreads
                .filter((thread) => thread.status === "review")
                .map((thread) => (
                  <div className="flex items-center gap-2" key={thread.key}>
                    <StatusIcon status={thread.status} />
                    <span className="text-foreground truncate">
                      {thread.title}
                    </span>
                    <span className="text-fg-3 ml-auto text-xs">
                      {statusLabel[thread.status]} · {thread.time}
                    </span>
                  </div>
                ))}
              <p className="text-fg-3 text-xs">
                Review requests from agents land here first.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </AppPage>
  );
}
