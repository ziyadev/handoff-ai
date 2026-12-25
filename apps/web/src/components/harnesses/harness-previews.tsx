import {
  CircleDotIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { HarnessLogo } from "#/components/harnesses/harness-badges.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type {
  HarnessDefinition,
  HarnessPreviewKind,
} from "#/lib/harness-types.ts";

// Placeholder "screenshots" for the gallery, drawn with DOM + tokens so they
// follow the theme and need no image assets. Decorative: the gallery gives
// each slide a text caption.

export const previewCaption: Record<HarnessPreviewKind, string> = {
  thread: "Live run inside a Handoff thread",
  terminal: "Session streamed from the runner",
  diff: "Reviewable diff before anything merges",
  "pull-request": "Pull request opened with checks",
};

const Window = ({
  title,
  children,
  inverted = false,
}: {
  children: ReactNode;
  inverted?: boolean;
  title: string;
}) => (
  <div
    className={cn(
      "flex h-full flex-col overflow-hidden rounded-lg border shadow-[0_8px_24px_-16px_rgba(0,0,0,.35)]",
      inverted
        ? "text-fg-inv border-transparent bg-[color-mix(in_srgb,var(--foreground)_94%,var(--background))]"
        : "bg-background"
    )}
  >
    <div
      className={cn(
        "flex h-6 shrink-0 items-center gap-1 px-2.5",
        inverted
          ? "border-b border-[color-mix(in_srgb,var(--fg-inv)_12%,transparent)]"
          : "border-divider border-b"
      )}
    >
      <span className="size-[7px] rounded-full bg-[color-mix(in_srgb,var(--red)_70%,transparent)]" />
      <span className="size-[7px] rounded-full bg-[color-mix(in_srgb,var(--amber)_70%,transparent)]" />
      <span className="size-[7px] rounded-full bg-[color-mix(in_srgb,var(--green)_70%,transparent)]" />
      <span className="mx-auto font-mono text-[10.5px] opacity-60">
        {title}
      </span>
    </div>
    <div className="min-h-0 flex-1 p-3">{children}</div>
  </div>
);

const cliName: Record<string, string> = {
  "claude-code": "claude",
  codex: "codex",
  "gemini-cli": "gemini",
  antigravity: "agy",
  opencode: "opencode",
  cline: "cline",
  acp: "my-agent",
};

const TerminalPreview = ({ harness }: { harness: HarnessDefinition }) => {
  const bin = cliName[harness.id] ?? "agent";
  return (
    <Window inverted title={`handoff-runner — ${bin}`}>
      <div className="flex flex-col gap-[3px] font-mono text-[11.5px] leading-[1.5]">
        <p>
          <span className="opacity-50">~/acme/web $</span> handoff run HND-42
          --harness {harness.id}
        </p>
        <p className="opacity-70">
          ● {harness.name} picked up “Fix flaky checkout test”
        </p>
        <p>
          <span className="text-green">✓</span> read src/checkout/cart.test.ts
        </p>
        <p>
          <span className="text-green">✓</span> edit src/checkout/cart.ts{" "}
          <span className="text-green">+12</span>{" "}
          <span className="text-red">−4</span>
        </p>
        <p>
          <span className="opacity-50">$</span> bun test checkout
        </p>
        <p className="text-green">14 pass · 0 fail · 1.82s</p>
        <p className="opacity-70">
          ● Waiting for review in thread HND-42
          <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-current align-middle" />
        </p>
      </div>
    </Window>
  );
};

const ThreadPreview = ({ harness }: { harness: HarnessDefinition }) => (
  <Window title="handoff.ai / HND-42">
    <div className="flex h-full gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-fg-3 font-mono text-[10px]">HND-42</span>
          <span className="text-amber inline-flex items-center gap-1 rounded-sm bg-[color-mix(in_srgb,var(--st-progress)_12%,transparent)] px-1 text-[10px] font-medium">
            <Icon className="size-2.5" icon={CircleDotIcon} />
            Running
          </span>
        </div>
        <p className="text-[13px] leading-tight font-semibold">
          Fix flaky checkout test
        </p>
        <div className="flex flex-col gap-1.5 text-[11px]">
          {[
            "Read the thread and 3 linked files",
            "Found a race in cart total recalculation",
            "Patched cart.ts and added a regression test",
          ].map((line) => (
            <div className="flex items-center gap-1.5" key={line}>
              <span className="bg-surface-2 grid size-4 shrink-0 place-items-center rounded-sm border">
                <HarnessLogo icon={harness.icon} size={9} />
              </span>
              <span className="text-fg-2 truncate">{line}</span>
            </div>
          ))}
        </div>
        <div className="bg-sunken text-fg-3 mt-auto rounded-md border p-1.5 font-mono text-[10px] leading-[1.5]">
          <p>$ bun test checkout</p>
          <p className="text-green">14 pass</p>
        </div>
      </div>
      <div className="border-divider hidden w-[34%] shrink-0 flex-col gap-1.5 border-l pl-3 text-[10.5px] min-[420px]:flex">
        {[
          ["Harness", harness.name],
          ["Model", harness.models[0]?.name ?? "Default"],
          ["Branch", "fix/cart-race"],
          ["Runtime", "4m 12s"],
        ].map(([label, value]) => (
          <div key={label}>
            <p className="text-fg-3">{label}</p>
            <p className="truncate font-medium">{value}</p>
          </div>
        ))}
      </div>
    </div>
  </Window>
);

const diffLines: ["ctx" | "add" | "del", string][] = [
  ["ctx", "export const cartTotal = (items: Item[]) => {"],
  ["del", "  let total = 0;"],
  ["del", "  items.forEach((item) => (total += item.price));"],
  ["add", "  const total = items.reduce("],
  ["add", "    (sum, item) => sum + item.price * item.qty,"],
  ["add", "    0"],
  ["add", "  );"],
  ["ctx", "  return roundCents(total);"],
  ["ctx", "};"],
];

const diffTone = {
  ctx: "text-fg-2",
  add: "bg-[color-mix(in_srgb,var(--green)_12%,transparent)] text-foreground",
  del: "bg-[color-mix(in_srgb,var(--red)_10%,transparent)] text-fg-2",
} as const;

const diffMark = { ctx: " ", add: "+", del: "−" } as const;

const DiffPreview = () => (
  <Window title="src/checkout/cart.ts">
    <div className="flex h-full flex-col">
      <div className="text-fg-3 mb-1.5 flex items-center gap-2 text-[10.5px]">
        <span className="font-mono">cart.ts</span>
        <span className="text-green">+4</span>
        <span className="text-red">−2</span>
      </div>
      <div className="overflow-hidden rounded-md border font-mono text-[11px] leading-[1.65]">
        {diffLines.map(([kind, text], index) => (
          <div
            className={cn("flex gap-2 px-1.5", diffTone[kind])}
            // biome-ignore lint/suspicious/noArrayIndexKey: static decorative lines
            key={index}
          >
            <span className="text-fg-4 w-3 shrink-0 text-right">
              {index + 18}
            </span>
            <span className="w-2 shrink-0">{diffMark[kind]}</span>
            <span className="truncate whitespace-pre">{text}</span>
          </div>
        ))}
      </div>
    </div>
  </Window>
);

const PullRequestPreview = ({ harness }: { harness: HarnessDefinition }) => (
  <Window title="github.com / acme/web / pull/318">
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <span className="text-green inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--green)_12%,transparent)] px-1.5 py-px text-[10px] font-medium">
          <Icon className="size-2.5" icon={GitPullRequestIcon} />
          Open
        </span>
        <span className="text-fg-3 text-[10.5px]">#318</span>
      </div>
      <p className="text-[13px] leading-tight font-semibold">
        Fix race in cart total recalculation
      </p>
      <p className="text-fg-3 flex items-center gap-1 text-[10.5px]">
        <Icon className="size-2.5" icon={GitBranchIcon} />
        <span className="font-mono">fix/cart-race</span> → main · by{" "}
        {harness.name} via Handoff
      </p>
      <div className="mt-1 flex flex-col overflow-hidden rounded-md border text-[11px]">
        {["Typecheck", "Unit tests", "E2E (checkout)", "Lint"].map((check) => (
          <div
            className="border-divider flex items-center gap-1.5 border-t px-2 py-1 first:border-t-0"
            key={check}
          >
            <Icon className="text-green size-3" icon={Tick02Icon} />
            <span className="flex-1">{check}</span>
            <span className="text-fg-3">passed</span>
          </div>
        ))}
      </div>
      <p className="text-fg-2 mt-auto text-[11px]">
        All checks passed · Ready for review
      </p>
    </div>
  </Window>
);

export const HarnessPreview = ({
  kind,
  harness,
}: {
  harness: HarnessDefinition;
  kind: HarnessPreviewKind;
}) => {
  if (kind === "terminal") {
    return <TerminalPreview harness={harness} />;
  }
  if (kind === "diff") {
    return <DiffPreview />;
  }
  if (kind === "pull-request") {
    return <PullRequestPreview harness={harness} />;
  }
  return <ThreadPreview harness={harness} />;
};
