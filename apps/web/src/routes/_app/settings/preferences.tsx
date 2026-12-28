import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageData } from "#/components/page-data.tsx";
import { DataLocationSection } from "#/components/settings/data-location.tsx";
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
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { NotifyPermission } from "#/lib/desktop-notifications.ts";
import {
  notificationPermission,
  requestNotificationPermission,
} from "#/lib/desktop-notifications.ts";
import {
  isRtlLanguage,
  LANGUAGE_CHOICES,
  languageLabel,
  systemLanguage,
  usePickedLanguage,
} from "#/lib/language.ts";
import type { Preferences } from "#/lib/preferences.ts";
import {
  DATE_FORMATS,
  HOME_VIEWS,
  storedPreferencesQuery,
  THREAD_OPEN_MODES,
  TIME_FORMATS,
  usePreferences,
  useUpdatePreferences,
} from "#/lib/preferences.ts";
import { prefetch } from "#/lib/route-data.ts";
import { seo } from "#/lib/seo.ts";

const PAGE_QUERIES = [storedPreferencesQuery];

// The desktop app's first settings pane (DESIGN.md 10.5).
const PAGE_TITLE = IS_DESKTOP ? "General" : "Preferences";
const PAGE_DESCRIPTION = IS_DESKTOP
  ? "How Handoff behaves on this computer."
  : "Personal defaults for how you work.";

export const Route = createFileRoute("/_app/settings/preferences")({
  head: () => ({ meta: seo({ title: PAGE_TITLE }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: PreferencesPageRoute,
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

const DESKTOP_NOTIFY_DESCRIPTION =
  "A notification on this computer when an agent needs your approval or input, or finishes a long job you're waiting on. Only while Handoff isn't in front.";

const permissionNote = (permission: NotifyPermission): string | null => {
  if (permission === "denied") {
    return IS_DESKTOP
      ? "Notifications are blocked for Handoff in your system settings."
      : "Notifications are blocked for this site in your browser settings.";
  }
  if (permission === "unsupported") {
    return "This browser can't show notifications.";
  }
  return null;
};

// "Desktop notifications": turning it on asks the OS (desktop app) or the
// browser for permission the first time.
const DesktopNotifySwitch = () => {
  const { preferences, setPreferences } = usePreferences();
  const [permission, setPermission] = useState<NotifyPermission>("default");
  useEffect(() => {
    notificationPermission()
      .then(setPermission)
      .catch(() => undefined);
  }, []);
  const onChange = useCallback(
    async (checked: boolean) => {
      await setPreferences({ notifyDesktop: checked });
      if (checked && permission === "default") {
        setPermission(await requestNotificationPermission());
      }
    },
    [permission, setPreferences]
  );
  const note = preferences.notifyDesktop ? permissionNote(permission) : null;
  return (
    <SettingsRow
      description={
        note
          ? `${DESKTOP_NOTIFY_DESCRIPTION} ${note}`
          : DESKTOP_NOTIFY_DESCRIPTION
      }
      htmlFor="notifyDesktop"
      title="Desktop notifications"
    >
      <Switch
        checked={preferences.notifyDesktop}
        id="notifyDesktop"
        onCheckedChange={onChange}
      />
    </SettingsRow>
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

/** "Same as this computer" in the Language select. */
const SYSTEM_LANGUAGE = "system";

const LanguageSelect = () => {
  const picked = usePickedLanguage();
  const setPreferences = useUpdatePreferences();
  const computer = systemLanguage();
  const choices = useMemo(
    () =>
      picked && !LANGUAGE_CHOICES.includes(picked)
        ? [...LANGUAGE_CHOICES, picked]
        : LANGUAGE_CHOICES,
    [picked]
  );
  const change = useCallback(
    (value: string) => {
      setPreferences({
        language: value === SYSTEM_LANGUAGE ? null : value,
      }).catch(() => undefined);
    },
    [setPreferences]
  );
  return (
    <Select onValueChange={change} value={picked ?? SYSTEM_LANGUAGE}>
      <SelectTrigger className="min-w-[180px]" id="language">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" position="popper">
        <SelectGroup>
          <SelectItem value={SYSTEM_LANGUAGE}>
            Same as this computer ({languageLabel(computer)})
          </SelectItem>
          {choices.map((tag) => (
            <SelectItem
              dir={isRtlLanguage(tag) ? "rtl" : "ltr"}
              key={tag}
              lang={tag}
              value={tag}
            >
              {languageLabel(tag)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
};

function PreferencesPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <PreferencesPage />
    </PageData>
  );
}

function PreferencesPage() {
  return (
    <SettingsPage description={PAGE_DESCRIPTION} title={PAGE_TITLE}>
      {IS_DESKTOP ? null : (
        <SettingsNote className="mb-5">
          Saved to your account, so they follow you to every device.
        </SettingsNote>
      )}

      <SettingsSection title={IS_DESKTOP ? "Startup & threads" : "General"}>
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
          description="Asks before removing, revoking or stopping something."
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

      <SettingsSection title="Language">
        <SettingsRow
          description="Your agents write to you in it, and dates follow it."
          htmlFor="language"
          title="App language"
        >
          <LanguageSelect />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Date & time">
        <SettingsRow
          description="Used for dates across the app."
          htmlFor="dateFormat"
          title="Date format"
        >
          <PrefSelect
            labels={dateLabels}
            options={DATE_FORMATS}
            prefKey="dateFormat"
          />
        </SettingsRow>
        <SettingsRow
          description="Used for the timeline and other clock times."
          htmlFor="timeFormat"
          title="Time format"
        >
          <PrefSelect
            labels={timeLabels}
            options={TIME_FORMATS}
            prefKey="timeFormat"
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        description="What marks your inbox unread. Turned off, items still land in your inbox already read, and pending approvals stay in your To-do."
        title="Notifications"
      >
        <DesktopNotifySwitch />
        <SettingsRow
          description="When someone or an agent @mentions you."
          htmlFor="notifyMentions"
          title="Mentions"
        >
          <PrefSwitch prefKey="notifyMentions" />
        </SettingsRow>
        <SettingsRow
          description={
            IS_DESKTOP
              ? "When an agent's branch on your thread is ready for review."
              : "When a pull request on your thread is ready for review."
          }
          htmlFor="notifyAssignments"
          title="Reviews"
        >
          <PrefSwitch prefKey="notifyAssignments" />
        </SettingsRow>
        <SettingsRow
          description="When an agent needs your approval to continue."
          htmlFor="notifyAgentQuestions"
          title="Agent questions"
        >
          <PrefSwitch prefKey="notifyAgentQuestions" />
        </SettingsRow>
        <SettingsRow
          description="When a run or thread you're on fails."
          htmlFor="notifyRunFailures"
          title="Run failures"
        >
          <PrefSwitch prefKey="notifyRunFailures" />
        </SettingsRow>
        {/* No email leaves the desktop app. */}
        {IS_DESKTOP ? null : (
          <SettingsRow
            description="An email of your unread inbox items, every weekday at 8:00 UTC. Skipped when there's nothing new."
            htmlFor="notifyDigest"
            title="Daily digest"
          >
            <PrefSwitch prefKey="notifyDigest" />
          </SettingsRow>
        )}
      </SettingsSection>

      {IS_DESKTOP ? <DataLocationSection /> : null}
    </SettingsPage>
  );
}
