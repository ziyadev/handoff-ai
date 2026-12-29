import { api } from "@handoff/backend/convex/_generated/api";
import type {
  AppDefinition,
  DatabaseHint,
} from "@handoff/backend/convex/appModel";
import type {
  DatabaseErrorCode,
  DatabaseKind,
} from "@handoff/backend/convex/databaseModel";
import {
  DATABASE_ERROR_TITLES,
  DATABASE_KIND_LABELS,
  DATABASE_KINDS,
  DEFAULT_PORTS,
  readOnlyUserSql,
  suggestedPassword,
} from "@handoff/backend/convex/databaseModel";
import type { DatabaseConnectionView } from "@handoff/backend/convex/databases";
import {
  Alert02Icon,
  Copy01Icon,
  DatabaseIcon,
  DatabaseLockedIcon,
  RefreshIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { useAction } from "convex/react";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "#/components/ui/field.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import type { DatabaseSources } from "#/lib/app-databases.ts";
import { REFRESH_CHOICES, refreshLabel } from "#/lib/app-databases.ts";
import type { AppId } from "#/lib/apps.ts";
import { formatAgo } from "#/lib/signals.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// The databases an app reads (appModel `databases`, backend databases.ts),
// on top of the app: a Connect card for one not connected yet (the person
// types the password here; it goes to this computer only, encrypted, and
// never to an agent), and for one that is, a line with when it was read
// ("Updated 1m ago"), how often it reads while open, Refresh, and what's
// wrong when a read fails (down, wrong password, tables changed). The rest
// of the app keeps working either way. Self-contained so it can move into
// the app component kit as is.

const TICK_MS = 30_000;
const APP_DEFAULT = "app";

/** "Updated 1m ago", kept current. */
const useNow = (): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
};

const whereOf = (row: DatabaseConnectionView): string => {
  if (row.kind === "sqlite") {
    return row.file ?? "";
  }
  const at = `${row.host ?? "localhost"}${row.port ? `:${row.port}` : ""}`;
  return row.database ? `${at}/${row.database}` : at;
};

// ---- Connect -------------------------------------------------------------------------------

interface Draft {
  database: string;
  file: string;
  host: string;
  kind: DatabaseKind;
  password: string;
  port: string;
  user: string;
}

const draftOf = (
  hint: DatabaseHint,
  row: DatabaseConnectionView | undefined
): Draft => {
  const kind = row?.kind ?? hint.kind ?? "postgres";
  const port = row?.port ?? hint.port ?? DEFAULT_PORTS[kind];
  return {
    kind,
    host: row?.host ?? hint.host ?? "localhost",
    port: port ? String(port) : "",
    database: row?.database ?? hint.database ?? "",
    user: row?.user ?? hint.user ?? "",
    password: "",
    file: row?.file ?? hint.file ?? "",
  };
};

const ReadOnlyAdvice = ({ draft }: { draft: Draft }) => {
  const [password] = useState(suggestedPassword);
  const sql = readOnlyUserSql({
    kind: draft.kind,
    user: "handoff_reader",
    password,
    database: draft.database,
  });
  const copy = useCallback(() => {
    if (sql) {
      navigator.clipboard
        .writeText(sql)
        .then(() => toast.success("Copied."))
        .catch(() => toast.error("Couldn't copy it."));
    }
  }, [sql]);
  if (!sql) {
    return (
      <p className="text-fg-3 text-xs">
        Handoff opens the file read-only: it can't change it.
      </p>
    );
  }
  return (
    <details className="group text-sm" data-database-advice>
      <summary className="text-fg-2 hover:text-foreground cursor-pointer text-xs font-medium">
        Recommended: a user that can only read
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        <p className="text-fg-2 text-xs">
          Handoff only ever reads, on a read-only connection. For extra safety,
          have the database's owner run this once, then connect as
          handoff_reader with that password.
        </p>
        <pre className="bg-sunken text-fg-2 overflow-x-auto rounded-md border p-2.5 font-mono text-xs leading-relaxed">
          {sql}
        </pre>
        <Button
          className="self-start"
          onClick={copy}
          size="sm"
          type="button"
          variant="secondary"
        >
          <Icon icon={Copy01Icon} />
          Copy SQL
        </Button>
      </div>
    </details>
  );
};

const KindSelect = ({
  id,
  onChange,
  value,
}: {
  id: string;
  onChange: (kind: DatabaseKind) => void;
  value: DatabaseKind;
}) => {
  const onValue = useCallback(
    (next: string) => onChange(next as DatabaseKind),
    [onChange]
  );
  return (
    <Select onValueChange={onValue} value={value}>
      <SelectTrigger className="w-full" id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {DATABASE_KINDS.map((kind) => (
          <SelectItem key={kind} value={kind}>
            {DATABASE_KIND_LABELS[kind]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const TextField = ({
  autoComplete,
  hint,
  label,
  name,
  onChange,
  placeholder,
  type = "text",
  value,
}: {
  autoComplete?: string;
  hint?: string;
  label: string;
  name: keyof Draft;
  onChange: (name: keyof Draft, value: string) => void;
  placeholder?: string;
  type?: string;
  value: string;
}) => {
  const id = useId();
  const onInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      onChange(name, event.target.value),
    [name, onChange]
  );
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        autoComplete={autoComplete}
        data-database-field={name}
        id={id}
        name={name}
        onChange={onInput}
        placeholder={placeholder}
        type={type}
        value={value}
      />
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </Field>
  );
};

interface Found {
  host: string;
  kind: DatabaseKind;
  port: number;
}

const FoundChip = ({
  found,
  onPick,
}: {
  found: Found;
  onPick: (found: Found) => void;
}) => {
  const pick = useCallback(() => onPick(found), [found, onPick]);
  return (
    <Button onClick={pick} size="sm" type="button" variant="secondary">
      {DATABASE_KIND_LABELS[found.kind]} on port {found.port}
    </Button>
  );
};

const ServerFields = ({
  draft,
  set,
}: {
  draft: Draft;
  set: (name: keyof Draft, value: string) => void;
}) => (
  <>
    <div className="grid grid-cols-[1fr_120px] gap-3">
      <TextField
        label="Host"
        name="host"
        onChange={set}
        placeholder="localhost"
        value={draft.host}
      />
      <TextField
        label="Port"
        name="port"
        onChange={set}
        type="number"
        value={draft.port}
      />
    </div>
    <TextField
      label="Database"
      name="database"
      onChange={set}
      placeholder="shop"
      value={draft.database}
    />
    <div className="grid grid-cols-2 gap-3">
      <TextField
        autoComplete="off"
        label="User"
        name="user"
        onChange={set}
        value={draft.user}
      />
      <TextField
        autoComplete="new-password"
        hint="Kept on this computer, encrypted. Agents never see it."
        label="Password"
        name="password"
        onChange={set}
        type="password"
        value={draft.password}
      />
    </div>
  </>
);

/** Type, where it is, user and password; Connect tries them on this computer. */
export const DatabaseConnectCard = ({
  appId,
  dbKey,
  hint,
  onCancel,
  row,
  wakeAgent,
}: {
  appId: AppId;
  dbKey: string;
  hint: DatabaseHint;
  onCancel?: () => void;
  row?: DatabaseConnectionView;
  /** Tell the agent once it's connected (the app doesn't read it yet). */
  wakeAgent: boolean;
}) => {
  const connect = useAction(api.databases.connect);
  const discover = useAction(api.databases.discover);
  const [draft, setDraft] = useState<Draft>(() => draftOf(hint, row));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const kindId = useId();
  const set = useCallback(
    (name: keyof Draft, value: string) =>
      setDraft((before) => ({ ...before, [name]: value })),
    []
  );
  const setKind = useCallback((kind: DatabaseKind) => {
    setDraft((before) => {
      const port = DEFAULT_PORTS[kind];
      return { ...before, kind, port: port ? String(port) : "" };
    });
  }, []);
  const onFind = useCallback(() => {
    discover({})
      .then((list) => setFound(list))
      .catch(() => setFound([]));
  }, [discover]);
  const onPick = useCallback((pick: Found) => {
    setDraft((before) => ({
      ...before,
      kind: pick.kind,
      host: pick.host,
      port: String(pick.port),
    }));
  }, []);
  const onSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setBusy(true);
      setError(null);
      const port = Number.parseInt(draft.port, 10);
      const sqlite = draft.kind === "sqlite";
      connect({
        key: dbKey,
        label: hint.label,
        kind: draft.kind,
        ...(sqlite ? { file: draft.file } : {}),
        ...(!sqlite && draft.host ? { host: draft.host } : {}),
        ...(!sqlite && Number.isFinite(port) ? { port } : {}),
        ...(!sqlite && draft.database ? { database: draft.database } : {}),
        ...(!sqlite && draft.user ? { user: draft.user } : {}),
        ...(!sqlite && draft.password ? { password: draft.password } : {}),
        ...(wakeAgent ? { artifactId: appId } : {}),
      })
        .then((result) => {
          if (result.ok) {
            toast.success(
              wakeAgent
                ? `Connected ${hint.label}. The agent is finishing the app.`
                : `Connected ${hint.label}.`
            );
            setDraft((before) => ({ ...before, password: "" }));
            onCancel?.();
          } else {
            setError(
              `${DATABASE_ERROR_TITLES[result.code]}. ${result.message}`
            );
          }
        })
        .catch((caught: unknown) =>
          setError(threadErrorMessage(caught, "That didn't work. Try again."))
        )
        .finally(() => setBusy(false));
    },
    [appId, connect, dbKey, draft, hint.label, onCancel, wakeAgent]
  );
  const sqlite = draft.kind === "sqlite";
  return (
    <form
      className="bg-card flex flex-col gap-4 rounded-xl border p-5"
      data-database-connect={dbKey}
      onSubmit={onSubmit}
    >
      <div className="flex items-start gap-3">
        <div className="bg-surface-2 text-fg-2 flex size-9 shrink-0 items-center justify-center rounded-lg">
          <Icon className="size-4.5" icon={DatabaseIcon} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-md font-semibold tracking-[-0.01em]">
            {row ? `Edit ${hint.label}` : `Connect ${hint.label}`}
          </h2>
          <p className="text-fg-2 text-sm">
            {hint.note ? `${hint.note} ` : ""}
            Handoff only reads it, on a read-only connection with limits, so the
            other app keeps working as usual.
          </p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={kindId}>Type</FieldLabel>
          <KindSelect id={kindId} onChange={setKind} value={draft.kind} />
        </Field>
        {sqlite ? null : (
          <Field>
            <FieldLabel>On this computer</FieldLabel>
            <Button
              className="justify-start"
              onClick={onFind}
              type="button"
              variant="secondary"
            >
              <Icon icon={Search01Icon} />
              Find databases
            </Button>
          </Field>
        )}
      </div>
      {found && !sqlite ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {found.length === 0 ? (
            <span className="text-fg-3">
              None found on the usual ports. Type where it is below.
            </span>
          ) : (
            found.map((each) => (
              <FoundChip
                found={each}
                key={`${each.kind}:${each.port}`}
                onPick={onPick}
              />
            ))
          )}
        </div>
      ) : null}
      {sqlite ? (
        <TextField
          hint="The database file's full path. Handoff opens it read-only."
          label="File"
          name="file"
          onChange={set}
          placeholder="/Users/me/Shop/shop.db"
          value={draft.file}
        />
      ) : (
        <ServerFields draft={draft} set={set} />
      )}
      {error ? <FieldError data-database-error>{error}</FieldError> : null}
      <ReadOnlyAdvice draft={draft} />
      <div className="flex justify-end gap-1.5">
        {onCancel ? (
          <Button onClick={onCancel} type="button" variant="ghost">
            Cancel
          </Button>
        ) : null}
        <Button disabled={busy} type="submit">
          <Icon icon={DatabaseLockedIcon} />
          {busy ? "Connecting…" : "Connect read-only"}
        </Button>
      </div>
    </form>
  );
};

// ---- Connected -----------------------------------------------------------------------------

interface Problem {
  code: DatabaseErrorCode;
  message: string;
}

const problemOf = (
  app: AppDefinition,
  key: string,
  live: DatabaseSources
): Problem | null => {
  for (const [sourceId, source] of Object.entries(app.sources ?? {})) {
    const state = live.states[sourceId];
    if (
      source.kind === "database" &&
      source.database === key &&
      state?.status === "error"
    ) {
      return { code: state.code, message: state.message };
    }
  }
  return null;
};

const IntervalSelect = ({ live }: { live: DatabaseSources }) => {
  const value = live.every === null ? APP_DEFAULT : String(live.every);
  const onValue = useCallback(
    (next: string) => {
      live
        .setEvery(next === APP_DEFAULT ? null : Number(next))
        .catch(() => toast.error("Couldn't save that. Try again."));
    },
    [live]
  );
  const appEvery = Number.isFinite(live.appSeconds) ? live.appSeconds : 120;
  return (
    <Select onValueChange={onValue} value={value}>
      <SelectTrigger aria-label="How often it reads" size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={APP_DEFAULT}>{refreshLabel(appEvery)}</SelectItem>
        {REFRESH_CHOICES.filter((each) => each !== appEvery).map((each) => (
          <SelectItem key={each} value={String(each)}>
            {refreshLabel(each)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const ConnectedRow = ({
  app,
  hint,
  live,
  onEdit,
  row,
}: {
  app: AppDefinition;
  hint: DatabaseHint;
  live: DatabaseSources;
  onEdit: () => void;
  row: DatabaseConnectionView;
}) => {
  const now = useNow();
  const problem = problemOf(app, row.key, live);
  const onRefresh = useCallback(() => {
    live.refreshAll(true).catch(() => undefined);
  }, [live]);
  let status = "Reading…";
  if (live.updatedAt !== null) {
    status = `Updated ${formatAgo(live.updatedAt, now)}`;
  }
  return (
    <div
      className="bg-card flex flex-col gap-2 rounded-xl border px-4 py-3"
      data-database-status={problem ? problem.code : "ok"}
      role="status"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Icon
          className={problem ? "text-red size-4" : "text-fg-2 size-4"}
          icon={problem ? Alert02Icon : DatabaseIcon}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="text-sm font-medium">
            {problem
              ? DATABASE_ERROR_TITLES[problem.code]
              : row.label || hint.label}
          </p>
          <p className="text-fg-3 truncate text-xs">
            {problem
              ? problem.message
              : `${DATABASE_KIND_LABELS[row.kind]} · ${whereOf(row)} · read-only`}
          </p>
        </div>
        <span className="text-fg-3 text-xs tabular-nums" data-database-updated>
          {status}
        </span>
        <IntervalSelect live={live} />
        <Button
          disabled={live.loading}
          onClick={onRefresh}
          size="sm"
          variant="secondary"
        >
          <Icon icon={RefreshIcon} />
          Refresh
        </Button>
        {problem && problem.code !== "elsewhere" ? (
          <Button onClick={onEdit} size="sm" variant="ghost">
            Edit connection
          </Button>
        ) : null}
      </div>
      {row.canWrite && !problem ? (
        <p className="text-fg-3 text-xs">
          This user could change data. Handoff only reads; a read-only user is
          safer (Edit connection shows how).
        </p>
      ) : null}
    </div>
  );
};

const DatabaseEntry = ({
  app,
  appId,
  dbKey,
  hint,
  live,
}: {
  app: AppDefinition;
  appId: AppId;
  dbKey: string;
  hint: DatabaseHint;
  live: DatabaseSources;
}) => {
  const [editing, setEditing] = useState(false);
  const onEdit = useCallback(() => setEditing(true), []);
  const onCancel = useCallback(() => setEditing(false), []);
  const row = live.connections.find((each) => each.key === dbKey);
  const read = Object.values(app.sources ?? {}).some(
    (source) => source.kind === "database" && source.database === dbKey
  );
  if (!row || editing) {
    return (
      <DatabaseConnectCard
        appId={appId}
        dbKey={dbKey}
        hint={hint}
        onCancel={row ? onCancel : undefined}
        row={row}
        wakeAgent={!read}
      />
    );
  }
  return (
    <ConnectedRow app={app} hint={hint} live={live} onEdit={onEdit} row={row} />
  );
};

/** One card per database the app reads, on top of the app. */
export const DatabasePanel = ({
  app,
  appId,
  live,
}: {
  app: AppDefinition;
  appId: AppId;
  live: DatabaseSources;
}) => {
  const entries = useMemo(() => Object.entries(app.databases ?? {}), [app]);
  if (entries.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2" data-database-panel>
      {entries.map(([key, hint]) => (
        <DatabaseEntry
          app={app}
          appId={appId}
          dbKey={key}
          hint={hint}
          key={key}
          live={live}
        />
      ))}
    </div>
  );
};
