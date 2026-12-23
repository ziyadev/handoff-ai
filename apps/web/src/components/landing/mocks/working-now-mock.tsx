import { cn } from "cn";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { ThreadKey } from "#/components/home/card-parts.tsx";
import type { MockRole } from "#/components/landing/mocks/fixtures.ts";
import { ROLES } from "#/components/landing/mocks/fixtures.ts";

// The sidebar's Working now popover (working-now-popover.tsx) on the
// DESIGN.md 5.12 popover surface: every agent mid-task, its live step and
// the thread it is on. The first row reads as hovered.

interface WorkingRow {
  key: string;
  role: MockRole;
  step: string;
  title: string;
}

const ROWS: WorkingRow[] = [
  {
    role: ROLES.fixer,
    step: "Running the auth test suite",
    key: "HND-244",
    title: "Fix OAuth refresh loop on Safari",
  },
  {
    role: ROLES.tester,
    step: "Writing a regression test",
    key: "HND-244",
    title: "Fix OAuth refresh loop on Safari",
  },
  {
    role: ROLES.fixer,
    step: "Updating 14 avatar call sites",
    key: "HND-238",
    title: "Migrate avatars to tinted tiles",
  },
  {
    role: ROLES.researcher,
    step: "Reading the audit schema",
    key: "HND-241",
    title: "Paginate the audit log API",
  },
];

export const WorkingNowMock = ({ className }: { className?: string }) => (
  <div
    aria-hidden="true"
    className={cn(
      "bg-popover shadow-pop w-[300px] rounded-xl p-1 text-left select-none",
      className
    )}
    inert
  >
    <div className="flex items-baseline gap-2 px-2 pt-2 pb-1.5">
      <span className="text-base font-semibold">Working now</span>
      <span className="text-fg-3 text-xs tabular-nums">
        4 agents · 3 threads
      </span>
    </div>
    <div className="flex flex-col">
      {ROWS.map((row, index) => (
        <div
          className={cn(
            "flex items-start gap-[9px] rounded-md px-2 py-1.5",
            index === 0 && "bg-surface-2"
          )}
          key={`${row.role.slug}-${row.key}`}
        >
          <span className="mt-px shrink-0">
            <RoleAvatar role={row.role} size={20} state="working" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 items-center gap-1.5 text-sm">
              <span className="shrink-0 font-medium">{row.role.name}</span>
              <span
                className={cn(
                  "min-w-0 truncate",
                  index === 0 ? "live-sweep" : "text-fg-3"
                )}
              >
                {row.step}
              </span>
            </span>
            <span className="flex min-w-0 items-center gap-1.5">
              <ThreadKey value={row.key} />
              <span className="text-fg-2 min-w-0 truncate text-xs">
                {row.title}
              </span>
            </span>
          </span>
        </div>
      ))}
    </div>
    <div className="border-divider -mx-1 mt-1 flex items-center justify-end gap-1 border-t px-1 pt-1">
      <span className="text-fg-2 flex h-7.5 items-center rounded-md px-2 text-sm">
        Orchestrators
      </span>
      <span className="text-fg-2 flex h-7.5 items-center rounded-md px-2 text-sm">
        Agent roles
      </span>
    </div>
  </div>
);
