import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ProviderIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  HarnessStatusBadge,
  HarnessTile,
  RuntimePill,
} from "#/components/harnesses/harness-badges.tsx";
import type { HarnessWithConnection } from "#/lib/harness-types.ts";

const MAX_PROVIDER_ICONS = 3;

const uniqueProviders = (harness: HarnessWithConnection) => [
  ...new Set(harness.models.map((model) => model.provider)),
];

const modelsLabel = (count: number) => {
  if (count === 0) {
    return "Bring your own model";
  }
  return count === 1 ? "1 model" : `${count} models`;
};

const CardFooterMeta = ({ harness }: { harness: HarnessWithConnection }) => {
  const providers = uniqueProviders(harness).slice(0, MAX_PROVIDER_ICONS);
  if (harness.connection) {
    const { account } = harness.connection;
    return (
      <span className="min-w-0 truncate">{account.email ?? account.name}</span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {providers.length > 0 ? (
        <span className="inline-flex items-center gap-0.5">
          {providers.map((provider) => (
            <ProviderIcon key={provider} provider={provider} size={12} />
          ))}
        </span>
      ) : null}
      {modelsLabel(harness.models.length)}
    </span>
  );
};

/** DESIGN.md 5.6 project card, as a link that opens the detail sheet. */
export const HarnessCard = ({
  harness,
  index,
}: {
  harness: HarnessWithConnection;
  index: number;
}) => {
  const comingSoon = harness.status === "coming-soon";
  return (
    <Link
      className={cn(
        "group bg-card animate-rise-in flex flex-col gap-3 rounded-xl border p-3.5 transition-[border-color,box-shadow,transform] duration-200 outline-none",
        "hover:border-border-strong hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)]",
        "focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
      )}
      resetScroll={false}
      search={{ harness: harness.id }}
      style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
      to="/harnesses"
    >
      <div className="flex items-start gap-3">
        <HarnessTile
          className={cn(comingSoon && "opacity-70")}
          icon={harness.icon}
          size={36}
        />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold">{harness.name}</h3>
          <p className="text-fg-3 truncate text-xs">{harness.vendor}</p>
        </div>
        <HarnessStatusBadge harness={harness} />
      </div>
      <p className="text-fg-2 line-clamp-2 min-h-[2lh] text-sm">
        {harness.description}
      </p>
      <div className="border-divider text-fg-3 mt-auto flex items-center gap-2 border-t pt-2.5 text-xs">
        <span className="flex shrink-0 gap-1">
          {harness.runtimes.map((runtime) => (
            <RuntimePill key={runtime} runtime={runtime} />
          ))}
        </span>
        <span className="ml-auto flex min-w-0 justify-end">
          <CardFooterMeta harness={harness} />
        </span>
      </div>
    </Link>
  );
};
