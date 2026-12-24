import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { TagInput } from "#/components/settings/workspace/tag-input.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import type { AvailabilityState, MemberProfile } from "#/lib/ownership.ts";
import {
  availabilityLabel,
  fromDateInput,
  isValidTimezone,
  memberProfileQuery,
  memberProfilesQuery,
  toAreaSlug,
  toDateInput,
  useNowMinute,
} from "#/lib/ownership.ts";
import { errorMessage, repositoriesOverviewQuery } from "#/lib/repositories.ts";

// DESIGN.md 5.16 drawer: what a member owns (docs/plans/team-launch.md 2.2).
// Members open their own; `member:manage` holders open anyone's.

const NO_BACKUP = "__none__";
const NO_REPOSITORY = "__add__";
const MIN_CAPACITY = 1;
const MAX_CAPACITY = 100;
const AVAILABILITIES: readonly AvailabilityState[] = [
  "available",
  "limited",
  "away",
];

interface RepoEntry {
  paths: string[];
  repositoryId: Id<"repositories">;
}

const isAvailability = (value: string): value is AvailabilityState =>
  value === "available" || value === "limited" || value === "away";

const LEADING_DOT_SLASH = /^\.\//u;

const trimGlob = (value: string) => value.trim().replace(LEADING_DOT_SLASH, "");

const Field = ({
  htmlFor,
  label,
  hint,
  children,
}: {
  children: ReactNode;
  hint?: string;
  htmlFor?: string;
  label: string;
}) => (
  <div className="flex flex-col gap-1.5">
    <label className="text-sm font-medium" htmlFor={htmlFor}>
      {label}
    </label>
    {children}
    {hint ? <p className="text-fg-3 text-xs">{hint}</p> : null}
  </div>
);

const RepoRow = ({
  entry,
  name,
  onChange,
  onRemove,
}: {
  entry: RepoEntry;
  name: string;
  onChange: (paths: string[]) => void;
  onRemove: () => void;
}) => (
  <li className="bg-card rounded-lg border p-2.5">
    <div className="mb-1.5 flex items-center gap-2">
      <span className="min-w-0 flex-1 truncate font-mono text-sm">{name}</span>
      <Button
        aria-label={`Remove ${name}`}
        onClick={onRemove}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <Icon icon={Cancel01Icon} />
      </Button>
    </div>
    <TagInput
      label={`Path globs in ${name}`}
      normalize={trimGlob}
      onChange={onChange}
      placeholder="Whole repository. Add globs like src/payments/**"
      values={entry.paths}
    />
  </li>
);

interface RepositoriesFieldProps {
  entries: RepoEntry[];
  onChange: (entries: RepoEntry[]) => void;
  profile: MemberProfile;
}

const RepositoriesField = ({
  entries,
  onChange,
  profile,
}: RepositoriesFieldProps) => {
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const names = new Map<string, string>();
  for (const repo of overview?.repositories ?? []) {
    names.set(repo._id, repo.fullName);
  }
  for (const item of profile.ownership) {
    if (item.repoFullName) {
      names.set(item.repositoryId, item.repoFullName);
    }
  }
  const taken = new Set(entries.map((entry) => entry.repositoryId));
  const available = (overview?.repositories ?? []).filter(
    (repo) => !taken.has(repo._id)
  );

  const add = (value: string) => {
    const repository = available.find((repo) => repo._id === value);
    if (repository) {
      onChange([...entries, { repositoryId: repository._id, paths: [] }]);
    }
  };
  const update = (repositoryId: string) => (paths: string[]) =>
    onChange(
      entries.map((entry) =>
        entry.repositoryId === repositoryId ? { ...entry, paths } : entry
      )
    );
  const remove = (repositoryId: string) => () =>
    onChange(entries.filter((entry) => entry.repositoryId !== repositoryId));

  return (
    <div className="flex flex-col gap-2">
      {entries.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {entries.map((entry) => (
            <RepoRow
              entry={entry}
              key={entry.repositoryId}
              name={names.get(entry.repositoryId) ?? "Removed repository"}
              onChange={update(entry.repositoryId)}
              onRemove={remove(entry.repositoryId)}
            />
          ))}
        </ul>
      ) : null}
      {available.length > 0 ? (
        <Select onValueChange={add} value={NO_REPOSITORY}>
          <SelectTrigger
            aria-label="Add a repository"
            className="w-full sm:w-[260px]"
            size="sm"
          >
            <SelectValue placeholder="Add a repository" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem disabled value={NO_REPOSITORY}>
              Add a repository
            </SelectItem>
            {available.map((repo) => (
              <SelectItem key={repo._id} value={repo._id}>
                {repo.fullName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {entries.length === 0 && available.length === 0 ? (
        <p className="text-fg-3 text-sm">
          No repositories connected to this workspace yet.
        </p>
      ) : null}
    </div>
  );
};

const BackupSelect = ({
  id,
  now,
  onChange,
  userId,
  value,
}: {
  id: string;
  now: number;
  onChange: (value: string) => void;
  userId: string;
  value: string;
}) => {
  const { data } = useQuery(memberProfilesQuery(now));
  const options = (data?.members ?? []).filter(
    (member) => !member.isGuest && member.userId !== userId
  );
  return (
    <Select onValueChange={onChange} value={value}>
      <SelectTrigger className="w-full sm:w-[260px]" id={id} size="sm">
        <SelectValue placeholder="No backup" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_BACKUP}>No backup</SelectItem>
        {options.map((member) => (
          <SelectItem key={member.userId} value={member.userId}>
            {member.name || member.handle}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

interface OwnershipFormProps {
  now: number;
  onDone: () => void;
  profile: MemberProfile;
}

const OwnershipForm = ({ profile, now, onDone }: OwnershipFormProps) => {
  const upsert = useMutation(api.memberProfiles.upsert);
  const ids = useId();
  const [areas, setAreas] = useState<string[]>(profile.areas);
  const [skills, setSkills] = useState<string[]>(profile.skills);
  const [entries, setEntries] = useState<RepoEntry[]>(
    profile.ownership.map(({ repositoryId, paths }) => ({
      repositoryId,
      paths,
    }))
  );
  const [capacity, setCapacity] = useState(String(profile.capacity));
  const [availability, setAvailability] = useState(profile.availability);
  const [awayUntil, setAwayUntil] = useState(toDateInput(profile.awayUntil));
  const [timezone, setTimezone] = useState(profile.timezone ?? "");
  const [backup, setBackup] = useState(profile.backupUserId ?? NO_BACKUP);
  const [saving, setSaving] = useState(false);

  const capacityValue = Number(capacity);
  const capacityValid =
    Number.isInteger(capacityValue) &&
    capacityValue >= MIN_CAPACITY &&
    capacityValue <= MAX_CAPACITY;
  const timezoneValid = timezone.trim() === "" || isValidTimezone(timezone);

  const onAvailability = useCallback((value: string) => {
    if (isAvailability(value)) {
      setAvailability(value);
    }
  }, []);
  const onCapacity = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setCapacity(event.target.value),
    []
  );
  const onAwayUntil = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setAwayUntil(event.target.value),
    []
  );
  const onTimezone = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setTimezone(event.target.value),
    []
  );
  const clearAwayUntil = useCallback(() => setAwayUntil(""), []);

  const save = useCallback(async () => {
    setSaving(true);
    try {
      await upsert({
        userId: profile.userId,
        areas,
        skills,
        ownership: entries,
        capacity: capacityValue,
        availability,
        awayUntil: fromDateInput(awayUntil),
        timezone: timezone.trim() === "" ? null : timezone.trim(),
        backupUserId: backup === NO_BACKUP ? null : backup,
      });
      toast.success(
        profile.isViewer
          ? "Saved what you own"
          : `Saved what ${profile.name} owns`
      );
      onDone();
    } catch (error) {
      toast.error(
        errorMessage(error, "Couldn't save. Check the values and try again.")
      );
    } finally {
      setSaving(false);
    }
  }, [
    areas,
    availability,
    awayUntil,
    backup,
    capacityValue,
    entries,
    onDone,
    profile.isViewer,
    profile.name,
    profile.userId,
    skills,
    timezone,
    upsert,
  ]);

  const onSubmit = useCallback(
    (event: { preventDefault: () => void }) => {
      event.preventDefault();
      save();
    },
    [save]
  );

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={onSubmit}
    >
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-6 pt-5 pb-8">
        <Field
          hint="Product or system areas, like billing, auth or ios. Press Enter to add."
          label="Areas"
        >
          <TagInput
            label="Areas"
            normalize={toAreaSlug}
            onChange={setAreas}
            placeholder="billing, auth, ios"
            values={areas}
          />
        </Field>
        <Field
          hint="Leave the globs empty to own the whole repository."
          label="Repositories"
        >
          <RepositoriesField
            entries={entries}
            onChange={setEntries}
            profile={profile}
          />
        </Field>
        <Field hint="Expertise tags the orchestrator can match." label="Skills">
          <TagInput
            label="Skills"
            normalize={toAreaSlug}
            onChange={setSkills}
            placeholder="postgres, react, terraform"
            values={skills}
          />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            hint="Load points you can carry. Limited halves it."
            htmlFor={`${ids}-capacity`}
            label="Capacity"
          >
            <Input
              aria-invalid={!capacityValid}
              className="h-7.5 w-24 text-sm"
              id={`${ids}-capacity`}
              inputMode="numeric"
              onChange={onCapacity}
              value={capacity}
            />
          </Field>
          <Field label="Availability">
            <ToggleGroup
              aria-label="Availability"
              onValueChange={onAvailability}
              type="single"
              value={availability}
            >
              {AVAILABILITIES.map((state) => (
                <ToggleGroupItem key={state} value={state}>
                  {availabilityLabel[state]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            hint="Treated as away until this day starts."
            htmlFor={`${ids}-away`}
            label="Away until (optional)"
          >
            <div className="flex items-center gap-1.5">
              <Input
                className="h-7.5 w-[160px] text-sm"
                id={`${ids}-away`}
                onChange={onAwayUntil}
                type="date"
                value={awayUntil}
              />
              {awayUntil ? (
                <Button
                  onClick={clearAwayUntil}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Clear
                </Button>
              ) : null}
            </div>
          </Field>
          <Field
            hint={timezoneValid ? "IANA name, like Europe/Berlin." : undefined}
            htmlFor={`${ids}-tz`}
            label="Timezone"
          >
            <Input
              aria-invalid={!timezoneValid}
              className="h-7.5 text-sm"
              id={`${ids}-tz`}
              onChange={onTimezone}
              placeholder="Europe/Berlin"
              value={timezone}
            />
            {timezoneValid ? null : (
              <p className="text-red text-xs">Not a valid timezone name.</p>
            )}
          </Field>
        </div>
        <Field
          hint="Who covers while you are away."
          htmlFor={`${ids}-backup`}
          label="Backup"
        >
          <BackupSelect
            id={`${ids}-backup`}
            now={now}
            onChange={setBackup}
            userId={profile.userId}
            value={backup}
          />
        </Field>
      </div>
      <div className="flex items-center justify-end gap-2 border-t px-6 py-3">
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <Button
          disabled={saving || !capacityValid || !timezoneValid}
          type="submit"
        >
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
};

interface OwnershipSheetProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** Whose profile; omit for the viewer's own. */
  userId?: string;
}

/** Edit-ownership drawer. Mount it once per page; toggle with `open`. */
export const OwnershipSheet = ({
  open,
  onOpenChange,
  userId,
}: OwnershipSheetProps) => {
  const now = useNowMinute();
  const { data: profile } = useQuery({
    ...memberProfileQuery(userId, now),
    enabled: open,
  });
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const title =
    profile?.isViewer === false ? `What ${profile.name} owns` : "What you own";

  let body = (
    <div className="flex flex-col gap-3 px-6 pt-5">
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
  if (profile) {
    body = (
      <OwnershipForm
        key={`${profile.userId}:${profile.updatedAt ?? 0}`}
        now={now}
        onDone={close}
        profile={profile}
      />
    );
  }

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="w-[min(620px,100vw)] gap-0 border-l p-0 sm:max-w-none"
        overlayClassName="bg-transparent"
      >
        <div className="flex h-(--topbar-h) shrink-0 items-center border-b px-4">
          <SheetTitle className="text-base font-semibold">{title}</SheetTitle>
        </div>
        <SheetDescription className="sr-only">
          Areas, repositories, skills, capacity and availability used to route
          work.
        </SheetDescription>
        {body}
      </SheetContent>
    </Sheet>
  );
};
