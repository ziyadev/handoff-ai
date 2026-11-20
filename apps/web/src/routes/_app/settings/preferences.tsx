import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
import {
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { Preferences } from "#/lib/preferences.ts";
import {
  DATE_FORMATS,
  HOME_VIEWS,
  storedPreferencesQuery,
  THREAD_OPEN_MODES,
  TIME_FORMATS,
  usePreferences,
  WEEK_STARTS,
} from "#/lib/preferences.ts";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/settings/preferences")({
  head: () => ({ meta: seo({ title: "Preferences" }) }),
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(storedPreferencesQuery),
  component: PreferencesPage,
});

type SelectKey = {
  [K in keyof Preferences]: Preferences[K] extends string ? K : never;
}[keyof Preferences];

type SwitchKey = {
  [K in keyof Preferences]: Preferences[K] extends boolean ? K : never;
}[keyof Preferences];

interface PrefSelectProps<K extends SelectKey> {
  labels: Record<Preferences[K], string>;
  options: readonly Preferences[K][];
  prefKey: K;
}

// Select bound to one string preference. `options` are the allowed values and
// `labels` their display text.
const PrefSelect = <K extends SelectKey>({
  prefKey,
  options,
  labels,
}: PrefSelectProps<K>) => {
  const { preferences, setPreferences } = usePreferences();
  const onChange = useCallback(
    (value: string) => {
      const next = options.find((option) => option === value);
      if (next !== undefined) {
        setPreferences({ [prefKey]: next } as Partial<Preferences>);
      }
    },
    [options, prefKey, setPreferences]
  );
  return (
    <Select onValueChange={onChange} value={preferences[prefKey]}>
      <SelectTrigger className="min-w-[180px]" id={prefKey}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" position="popper">
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {labels[option]}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
};

const PrefSwitch = ({ prefKey }: { prefKey: SwitchKey }) => {
  const { preferences, setPreferences } = usePreferences();
  const onChange = useCallback(
    (checked: boolean) => setPreferences({ [prefKey]: checked }),
    [prefKey, setPreferences]
  );
  return (
    <Switch
      checked={preferences[prefKey]}
      id={prefKey}
      onCheckedChange={onChange}
    />
  );
};

const homeLabels: Record<Preferences["homeView"], string> = {
  "/dashboard": "Home",
  "/inbox": "Inbox",
  "/my-threads": "My threads",
};

const openLabels: Record<Preferences["openThreadsIn"], string> = {
  drawer: "Side panel",
  full: "Full page",
};

const weekLabels: Record<Preferences["weekStart"], string> = {
  monday: "Monday",
  sunday: "Sunday",
  saturday: "Saturday",
};

const dateLabels: Record<Preferences["dateFormat"], string> = {
  "MMM d": "Oct 1",
  "d/M": "1/10",
  "M/d": "10/1",
  "yyyy-MM-dd": "2026-10-01",
};

const timeLabels: Record<Preferences["timeFormat"], string> = {
  "12": "12-hour (2:30 PM)",
  "24": "24-hour (14:30)",
};

function PreferencesPage() {
  return (
    <SettingsPage
      description="Personal defaults for how you work."
      title="Preferences"
    >
      <SettingsNote className="mb-5">
        Saved to your account, so they follow you to every device.
      </SettingsNote>

      <SettingsSection title="General">
        <SettingsRow
          description="The page you see when Handoff opens."
          htmlFor="homeView"
          title="Open on launch"
        >
          <PrefSelect
            labels={homeLabels}
            options={HOME_VIEWS}
            prefKey="homeView"
          />
        </SettingsRow>
        <SettingsRow
          description="Side panel keeps your place in the list."
          htmlFor="openThreadsIn"
          title="Open threads in"
        >
          <PrefSelect
            labels={openLabels}
            options={THREAD_OPEN_MODES}
            prefKey="openThreadsIn"
          />
        </SettingsRow>
        <SettingsRow
          description="Asks before deleting threads or stopping a run."
          htmlFor="confirmDelete"
          title="Confirm before deleting"
        >
          <PrefSwitch prefKey="confirmDelete" />
        </SettingsRow>
        <SettingsRow
          description="Show G-chord and key hints in tooltips and menus."
          htmlFor="showShortcutHints"
          title="Keyboard shortcut hints"
        >
          <PrefSwitch prefKey="showShortcutHints" />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Date & time">
        <SettingsRow
          description="Affects calendars and the timeline."
          htmlFor="weekStart"
          title="Start week on"
        >
          <PrefSelect
            labels={weekLabels}
            options={WEEK_STARTS}
            prefKey="weekStart"
          />
        </SettingsRow>
        <SettingsRow htmlFor="dateFormat" title="Date format">
          <PrefSelect
            labels={dateLabels}
            options={DATE_FORMATS}
            prefKey="dateFormat"
          />
        </SettingsRow>
        <SettingsRow htmlFor="timeFormat" title="Time format">
          <PrefSelect
            labels={timeLabels}
            options={TIME_FORMATS}
            prefKey="timeFormat"
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        description="In-app and email notifications. Delivery isn't wired up yet; these only save your choice."
        title="Notifications"
      >
        <SettingsRow
          description="When someone @mentions you."
          htmlFor="notifyMentions"
          title="Mentions"
        >
          <PrefSwitch prefKey="notifyMentions" />
        </SettingsRow>
        <SettingsRow
          description="When a thread is assigned to you."
          htmlFor="notifyAssignments"
          title="Assignments"
        >
          <PrefSwitch prefKey="notifyAssignments" />
        </SettingsRow>
        <SettingsRow
          description="When an agent needs your input to continue."
          htmlFor="notifyAgentQuestions"
          title="Agent questions"
        >
          <PrefSwitch prefKey="notifyAgentQuestions" />
        </SettingsRow>
        <SettingsRow
          description="When a run you own exits with an error."
          htmlFor="notifyRunFailures"
          title="Run failures"
        >
          <PrefSwitch prefKey="notifyRunFailures" />
        </SettingsRow>
        <SettingsRow
          description="A summary of what changed, every weekday at 8:00."
          htmlFor="notifyDigest"
          title="Daily digest"
        >
          <PrefSwitch prefKey="notifyDigest" />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
