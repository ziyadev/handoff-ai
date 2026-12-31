# Apps

An app is something an agent builds for people to use again and again: a gym's members and renewals, a bakery's orders, a laptop health dashboard, a front-desk check-in kiosk. Apps open full page from **Apps** (or beside the chat from the agent's message). The agent can change or redesign an app whenever someone asks.

Forms were the first kind of app, and they still work: each form is now an app definition with one `entries` collection, a form and a table.

## Two kinds, one concept

Every app is an artifact with `kind: "app"`. Its versions hold a JSON **definition** (`packages/backend/convex/appModel.ts`). Both kinds of definition share the same identity and data:

- **Identity.** `name`, a one-sentence `description`, an `icon` from Handoff's icon set and an `accent` from the theme's hues. The schema enforces all four. The Apps card, the header and the panel show them.
- **`collections`.** The app's records, which people and agents add to. Each record is a row in `artifactRows` with its `collection`.
- **`sources`.** Rows the app reads:
  - `records`: a collection, filtered, sorted and with derived fields;
  - `computer`: this computer's battery, CPU, memory, storage and cores, read by the desktop runtime;
  - `integration`: rows from a connected integration. **Live** (`operation`, `params`, `fields`): the app calls one of the integration's read-only tools with the viewer's connection and shows the answer, re-read every `refresh_seconds`. **Synced** (`collection`, `instructions`): an agent copies rows into a collection when asked. See [Live integration data](#live-integration-data);
  - `static`: fixed rows.
- **`actions`.** Named things a button can do. `ask_agent` wakes the agent that made the app, with records and the person's text. Only actions written into the stored definition can run.

The two kinds differ only in how the app is drawn:

|                       | `spec` (the default)                                                                                                                                                                                                                                                      | `custom`                                                                                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What the agent writes | Pages and components from Handoff's catalog: stack, grid, card, tabs, heading, text, markdown, stat, progress, badge, alert, key_value, table, list, chart, form, input, select, segmented, button, chat_input, image, divider. Also state, and a tabs or sidebar layout. | One HTML page with its own CSS and JS (`html`), or several files: pages, CSS, JS modules and images (`files`, see below).                                                                                  |
| Look                  | Handoff's components and tokens (DESIGN.md), light and dark, in the app's accent. It cannot look off-brand.                                                                                                                                                               | Anything. Handoff's tokens and an `.hx-*` kit are already loaded, so it can still look like Handoff.                                                                                                       |
| Safety                | No code runs. The web app draws a checked definition.                                                                                                                                                                                                                     | A sandboxed iframe (`allow-scripts`, no same-origin) under a policy with no network at all.                                                                                                                |
| Data                  | Sources and actions, by id                                                                                                                                                                                                                                                | `window.handoff`: `records.list/add/update/remove`, `source(id)`, `run(actionId, {recordIds, text})`, `onChange(fn)`. The bridge checks every call against the app's own collections, sources and actions. |
| Changing it           | `update_app` with JSON-patch operations (small, reviewable) or a whole new definition                                                                                                                                                                                     | `update_app` with file edits (one file at a time), JSON-patch operations or a new definition                                                                                                               |

### When the agent chooses each

- **Spec**, almost always. Pick it for trackers, logs, lists, dashboards, forms, multi-page tools and anything with records. It stays on-brand and is safe to patch one component at a time. Most redesign requests can be met with spec too ("make it teal, cards instead of a table, a sidebar").
- **Custom** when the person asks for a look or interaction the catalog can't give. Examples: a full-screen kiosk, a game-like check-in, a bespoke visual, a layout that isn't a page of cards. The agent can turn a spec app into a custom one with `update_app` and a whole `kind: "custom"` definition. The records stay, because they belong to the app and not to its version.

The create_app tool description says this in one line. Everything else is enforced by the schema and the checks, not by prompt text.

## Multi-file custom apps

A custom app can be a small site instead of one page. Its definition has `files`, a map from relative paths to their text, and an `entry` page (default `index.html`), in place of `html`:

```json
{
  "kind": "custom",
  "name": "Pulse Studio",
  "files": {
    "index.html": "<link rel=\"stylesheet\" href=\"css/app.css\"> … <a href=\"classes.html\">Classes</a>",
    "classes.html": "… <script type=\"module\">import { classes } from \"./js/data.js\"; …</script>",
    "pages/about.html": "… <img src=\"../img/logo.svg\" alt=\"\"> …",
    "css/app.css": "@import \"./tokens.css\"; …",
    "js/data.js": "import { BRAND } from \"./nav.js\"; …",
    "img/logo.svg": "<svg …>"
  }
}
```

- **Files.** Paths are relative, with plain parts (`[A-Za-z0-9._-]`, no `.` or `..`), at most 6 folders deep. The allowed types are `.html`, `.css`, `.js`/`.mjs`, `.json`, `.svg`, `.txt`, `.md` and `.csv`. `.png`, `.jpg`, `.gif`, `.webp`, `.ico`, `.woff` and `.woff2` files are base64.
- **Limits** (`appFiles.ts`, checked by `checkApp` like everything else): at most 40 files, 200,000 characters in one file and 400,000 in all. The whole definition is capped at 600,000. A file over a limit is refused with its path and the numbers, e.g. `files.js/big.js: 200,001 characters; at most 200,000 in one file (split it)`.
- **Serving.** Nothing is fetched. The web app draws one page at a time as the sandboxed frame's document (`lib/custom-app-files.ts`) and resolves every reference against the file map, relative to the file it's in:
  - `<link rel="stylesheet">` becomes a `<style>`, with its `@import`s inlined and its `url()`s as data URLs;
  - a classic `<script src>` is inlined;
  - JS modules go through an import map of data URLs. Relative specifiers (`./nav.js`, `../js/data.js`, `/js/x.js`) are rewritten to `@app/<path>` ids, so modules can import each other, cycles included. JSON imports work the same way;
  - `<img>`, `<source>`, `<video>`, `<audio>` and icon links become data URLs;
  - a reference outside the app (another site, `..` above the root) is left as written, and the policy blocks it.
- **Navigation.** A click on a link to another page (`classes.html`, `../index.html`, `/pages/about.html#team`, `member.html?id=3`) asks Handoff over the bridge. Handoff draws that page as a new document in the same frame, so each page starts fresh, as on a real site. Inside the app, `window.handoff` also has:
  - `page`: `{ path, search, hash, params }`;
  - `files`: every path;
  - `asset(path)`: a data URL for an image or another file that isn't code, by its path from the app's root;
  - `navigate(href)` and `back()`.
- **Policy.** The same as one-page apps (`sandbox="allow-scripts"`, no same-origin, `connect-src 'none'`), plus `data:` in `script-src` for the import map's modules. Those are written from the app's own files, so there is still no network at all. Data goes through the bridge.
- **Editing.** `update_app`'s `files` takes edits, applied in order, without resending the rest:
  - `{ op: "write", path, content }` adds or replaces a file;
  - `{ op: "edit", path, find, replace }` replaces exact text that must be found once. If it's missing or found several times, the error says so;
  - `{ op: "delete", path }`;
  - `{ op: "rename", path, to }`. Renaming the entry moves it.

  A one-page app that gets file edits becomes a multi-file app, with its page as `index.html`. File edits can follow JSON-patch operations in the same call. `read_artifact` lists the files and their sizes before the definition.
- **Versions.** Every `update_app` stores the whole definition as a new version, so the version picker steps back through file edits too. If the open page was deleted, the frame shows the entry.
- **One-page apps** (`html`) are drawn exactly as before (`customAppSrcDoc`).

## Enforced in code

`checkApp` (appModel.ts) runs the Zod schema, then the cross-references:

- every component, page, source, action and state key that something names must exist;
- a component has one parent, and the tree has no cycles;
- a table column, list title, chart axis or condition must name a field its source really has (collection fields, derived fields, the computer view's fields, `_id`, `_created`, `_updated`);
- form fields must belong to their collection;
- `ask_agent` must be a named action, and `chat_input` must point at one;
- sizes are capped (pages, components, rows, HTML, a custom app's files);
- a custom app has `html` or `files`, not both, with valid paths and an `entry` page that exists.

A definition that fails is refused with up to six `path: message` lines. The agent sees exactly what to fix. The web app draws only checked definitions, and anything it can't read shows "This app can't be shown" with the reason, never a blank page.

Expressions use an `expr` discriminator, such as `{ "expr": "count", "source": "due" }` or `{ "expr": "today", "days": 7 }`. Convex field names can't start with `$`, so they are stored as JSON text.

## Data and actions

- **People** add, change and remove records with `artifacts.addRow`, `updateRow` and `deleteRow`, plus `apps.deleteRecords` for picked rows. Every value is checked against the collection's fields. Additions fire the workspace's "new entry" routines and, if asked, wake the agent.
- **Agents** use `write_app_records` (add / update by `_id` / remove), `query_artifact_rows` (with `collection`) and `read_artifact` (the definition plus each collection's newest records as CSV with ids).
- **Ask the agent.** `apps.runAction` loads the records that the action names (a source's rows, the picked rows or the clicked row) and wakes the agent that made the app with the prompt, the records as CSV and where to write results (`output_collection`). The gym's "Draft Arabic renewal messages" button works this way. A synced integration source's Refresh asks the agent to sync; a live one is simply read again.
- **The computer.** The runtime answers `GET /computer/metrics` (service secret) with one reading:
  - CPU use per core, measured over a short window;
  - memory;
  - disks via `statfs`;
  - battery from `/sys/class/power_supply` on Linux, `pmset` on macOS and `Win32_Battery` on Windows.

  The backend's `apps.computerSnapshot` action relays it, desktop only. The app polls while it is open, at the fastest `refresh_seconds` its sources ask for, and keeps a short history for charts.
- **Shared records.** A collection can carry `link: { app, collection }` to use another app's records. The kiosk checks in the gym's own members this way. The fields are copied from the other app when the definition is stored, and reads and writes go to that app's records (same workspace only).

## Live integration data

Apps read integrations through the MCP integrations Handoff already has (Connections: OAuth, tokens, tool lists, health). There is no second connector layer: a live source names a provider (`integration`, e.g. `"stripe"`) and one of its MCP tools (`operation`, e.g. `"list_customers"`) with `params`, then says which `fields` each row has.

```json
"customers": {
  "kind": "integration", "integration": "stripe",
  "operation": "list_customers", "params": { "limit": 20 }, "rows": "data",
  "fields": [
    { "key": "name" },
    { "key": "email", "label": "Email" },
    { "key": "created", "type": "date", "label": "Since" }
  ],
  "sort": [{ "field": "created", "dir": "desc" }], "refresh_seconds": 60
}
```

- **Shape.** `rows` is a dotted path to the list in the tool's answer (`"."` takes the whole answer as one row); without it the first list is used. A field's `path` reads nested values (`customer.name`). `type` turns values into numbers, money (`scale: 0.01` for cents, `currency` as an ISO code), dates (ISO or Unix seconds) or yes/no. `where`, `sort` and `limit` apply afterwards, and tables, lists, charts, stats and the custom bridge's `source(id)` read the rows as they read a collection's.
- **The viewer's connection.** `appIntegrations.integrationSource` uses the viewer's personal connection, else the workspace's. Tokens never leave the backend.
- **Read-only, in code.** The tool must be in the integration's tool list, marked read-only (`readOnlyHint`), and not turned off on the Connections page. `create_app` / `update_app` refuse anything else when the workspace is connected (`appIntegrationChecks.bindingErrors`), and the runtime refuses it again on every read. Changes go through an `ask_agent` action, so the agent's usual approval flow applies.
- **Not connected.** The source answers `not_connected` (or `expired`, `refused`, `error`) instead of rows. The app shows one banner per integration with **Connect Stripe** (or **Reconnect**), which opens the usual connect steps, and every component that reads it (stats, tables, lists, charts, progress, key/value, text) says what's missing instead of showing a 0. A custom app's `source(id)` rejects with the same reason. Connecting re-reads the app at once.
- **Money.** A money value is formatted with `Intl.NumberFormat` in its currency: the component's own `currency` (stat, chart) if set, else the field's. A value with no currency shows as a plain number, never with a guessed symbol.
- **Refresh.** Each source is re-read at its `refresh_seconds` (15 s to a day, default 5 minutes) while the app is open, and when a Refresh button or action names it.
- **Tests and staging.** `HANDOFF_INTEGRATION_URLS` (JSON, `{"stripe": "http://…/mcp"}`) points a provider at another server. The e2e uses it with a fake OAuth + MCP Stripe.

## Local databases

An app can read another app's SQL database on the same computer (Postgres, MySQL/MariaDB, SQLite, SQL Server), e.g. an analytics page over a shop's orders. The app names the database in `databases` (a label and what's known: kind, host, port, database or file) and reads it through `database` sources:

```json
"databases": { "shop": { "label": "Shop database", "kind": "postgres" } },
"sources": {
  "by_day": {
    "kind": "database", "database": "shop",
    "query": "select to_char(o.created_at, 'YYYY-MM-DD') as day, sum(o.total) as revenue from orders o where o.status <> 'refunded' and o.created_at >= current_date - cast(:days as integer) group by 1 order by 1",
    "params": { "days": { "expr": "state", "key": "days" } },
    "fields": [{ "key": "day", "type": "date" }, { "key": "revenue", "type": "money", "currency": "USD" }]
  }
}
```

- **The person connects it.** Each declared database shows a Connect card on top of the app: type, host and port (or a file), database, user, password, **Find databases** (a TCP probe of the usual local ports; nothing is read) and the SQL for a read-only user to create. Connect tries the details on this computer and the desktop runtime keeps them encrypted with its `CRED_KEY` (`databases/connections.json`, AES-GCM bound to the connection and workspace). Convex keeps only the label, kind, host and server version (`databaseConnections`). No agent tool ever sees the password. Connecting from an app that doesn't read the database yet wakes the agent that made it.
- **Read-only at every layer, in code.** (1) A real SQL parser (`node-sql-parser`, per dialect) allows exactly one `SELECT`/`WITH` statement: writes, DDL, `SELECT … INTO`, `FOR UPDATE`/`SHARE` and lock hints, data-modifying CTEs, several statements and side-effect functions (`pg_sleep`, `set_config`, `nextval`, `sleep`, `load_file`, `xp_…`) are refused, and anything it can't parse is refused. Values are bound parameters (`:name`), never pasted in. (2) The session is read-only as well. Postgres: `default_transaction_read_only=on` at connect, each query in `BEGIN TRANSACTION READ ONLY` with a snapshot taken first, `statement_timeout`, `lock_timeout` and the extended protocol (no multi-statements). MySQL: `SET SESSION TRANSACTION READ ONLY`, `START TRANSACTION READ ONLY`, `max_execution_time` (or MariaDB's `max_statement_time`) and lock wait limits. SQLite: opened `readonly` in a separate process with `query_only` on, killed on timeout. SQL Server: `ApplicationIntent=ReadOnly`, `READ UNCOMMITTED` (takes no shared locks), `LOCK_TIMEOUT` and a transaction that is always rolled back. A read-only database user, which the card recommends, is a third layer.
- **Gentle on the other app.** One connection per database, closed after 5 idle minutes. Rows are capped (1,000 by default, 5,000 at most) and so is each query's time (10 s by default, 30 s at most). Answers are cached and shared for the refresh interval. Nothing is read while nobody has the app open in a visible window.
- **Refresh.** While the app is open it reads every `refresh_seconds` (30 s to a day, 2 minutes by default). The person can change that per app on the card (`appDataSettings`), press **Refresh**, and see "Updated 1m ago". Changing a filter that a query's `params` read re-reads it.
- **Failures.** The card says what's wrong: the database is down or unreachable, the sign-in was refused, the tables changed (a missing table or column, or a column the query no longer gives), the query was refused or took too long. **Edit connection** reopens the form. Views of that source show "Couldn't read …" and the rest of the app keeps working.
- **Agent tools.** `list_databases`, `read_database_schema` (tables, columns, row estimates, three sample rows each) and `query_database` (try a read and see up to 50 rows). All three go through the same guard and read-only session.
- **Tests.** `packages/runtime/test/database-guard.test.ts` (the parser), `databases.test.ts` (real SQLite, Postgres and MySQL/MariaDB with a seeded shop: refusals at the parser and session layers, timeouts, one connection, data unchanged), and `apps/desktop/e2e/db-analytics.ts` (real Postgres: the agent builds the page, a DELETE is refused, the data is unchanged, a schema change shows on the card). CI runs MySQL as a service and Postgres from the runner's binaries.

## Templates

Ready-made apps for common businesses live in `appTemplates.ts`: **Gym members** (members, plans, check-ins, renewals), **Shop orders** (orders and stock), **Leads** (a simple CRM pipeline), **Bookings** (appointments), **Expenses** (spending by category, missing receipts) and **Team tasks** (a board). Each is plain data in `create_app`'s own shape: a spec definition (icon, accent, name, description) and a few sample `records` per collection, dated relative to the day it's picked (`{"expr": "today", "days": -3}`, `appStartRecords.ts`). `tests/app-templates.test.ts` checks every template against `create_app`'s schema, `checkApp` and each sample record against its collection's fields, and copies every one, so a template can't drift from the model.

- **People** pick one under Apps, "Start from a template" (icon, name, description). `appGallery.createFromTemplate` copies it through the same create path as `create_app` (`artifacts.createArtifact`) into a chat of its own (the person's pick, then the lead's message with the app's chip; nobody is woken), with its sample records marked on the app (`sampleRows`). The app opens with `?adapt=true`, which offers "Ask an agent to adapt it" with a prefilled message, and a note on top ("This app has 5 sample records") whose **Clear sample records** (`apps.clearSampleRecords`) removes just those; the person's own records stay. A sample removed by hand drops off the list, and the note goes with the last one.
- **Agents** call `list_app_templates` (ids, pages and records), then `create_app` with `template` (and an optional `name`) instead of a whole `app`, and adapt it with `update_app`. A template from an agent comes without samples: the agent fills in real records. `create_app` also takes `records` with `app` or `form_app`, to start an app with the records the person already gave.

## Mentioning apps

People `@mention` apps in a message, on Home and in threads: `@` lists the workspace's apps (icon, name, what it's for, its `@handle`) beside the agents, filtered as you type, picked with the arrows and Enter. Each mentioned app shows as a chip over the text (removing it removes its `@handle`), and in the sent message as a chip that opens the app (struck through once it's deleted). Handles are slugs of app names given oldest app first, so they stay put, and never take an agent's handle (`lib/entity-mentions.ts`, `components/composer/entity-mentions.tsx`).

A message is sent with its mentions as typed references (`{type: "app", id, handle}`; `mentionModel.ts` is ready for tasks, routines and folders). `mentions.checkMentions` keeps only those whose `@handle` is in the text, at most 8, and refuses an app that isn't a live app of this workspace; the message stores each with the app's name then (`mentions` on the message activity). An `@app` wakes no one by itself: the lead answers as for any message.

When the agent's turn is built (`orchestratorAgent.turnPrompt`), each mentioned app is read again as it is now (`mentions.forActivities`): its id, what it does, its pages, collections and fields, its 3 newest records with ids, sources and actions, at most 3,500 characters each and 12,000 in all, with how to act on it by id (`read_artifact`, `update_app`, `write_app_records`) and how to link one app to another's data. An app deleted since is named as deleted, and the agent says so in its reply. `apps/desktop/e2e/mention-apps.ts` mentions Expenses and Team tasks in one message and checks the model's request, the `update_app` ids and the changed app.

## Empty apps

An app with nothing to show yet gets one card on top (`app-empty-state.tsx`): what it is (its description), why it's empty and one next step. Why is worked out from the definition's sources, never per app (`lib/app-empty.ts`):

- **It reads a computer and can't:** `apps.computerSnapshot` answers `reason: "elsewhere"` when this Handoff isn't the desktop app on that computer ("Open Handoff on that computer"), or `"failed"` when reading broke ("Try again"). The per-chart notes are hidden then.
- **An integration source hasn't synced:** "Sync now" asks the agent to sync.
- **Every collection is empty:** "Add the first member" opens the page with that collection's form and puts the cursor in it; "Ask an agent to fill it" offers a prefilled message.

The card goes away as soon as there is data. The app stays usable underneath.

## Versions and migration

`create_app` and `update_app` make artifact versions like every other artifact. People can step back through them in the panel's version picker. Records are never part of a version, so a redesign never loses data.

Forms are migrated for real:

- `migrations.ts` `formsToAppsNow` runs at the desktop host's start and turns form versions into app definitions (`formToApp`) and form artifacts into apps with their Apps card.
- `formVersionsToApps`, `formsToApps` and `formEntriesCollection` do the same through `migrations:runAll`.
- Readers accept both shapes meanwhile (`appContent.appOfContent`), so the `form` literals can be dropped from the validators in a later release.

## Research

What we looked at, and what we took from each:

- **OpenUI** (thesys, MIT; [openui.com](https://www.openui.com)). You declare a component library and it generates the model's system prompt. Output streams as a compact "OpenUI Lang". _Taken:_ the catalog is ours and its schema is what the model sees.
- **json-render** (Vercel; [json-render.dev](https://json-render.dev)). A catalog of components with Zod props is the guardrail. Specs are validated and can stream as JSON patches. _Taken:_ a Zod catalog, validation before drawing, and JSON patches for edits (`update_app`).
- **A2UI** (Google, Apache 2.0; [a2ui.org](https://a2ui.org), [github.com/google/A2UI](https://github.com/google/A2UI)). A declarative JSON UI with a **flat list of components referenced by id** and a separate data model. The client keeps a catalog of trusted components and the agent never sends code. _Taken:_ flat components by id (easy to patch one), data apart from layout, and trusted client components.
- **MCP Apps** (the official MCP extension that succeeds MCP-UI and the Apps SDK pattern; [modelcontextprotocol.io](https://modelcontextprotocol.io/extensions/apps)). HTML resources (`ui://`) run in a sandboxed iframe and talk to the host with JSON-RPC over postMessage. _Taken:_ custom apps work this way, with a small bridge that only reaches this app's own data.
- **Thesys C1 / Crayon** ([thesys.dev](https://www.thesys.dev)). An OpenAI-compatible API that returns UI drawn with their React components. _Not taken:_ a hosted model in the loop for every render. Our definitions are stored and drawn locally.
- **CopilotKit** ([docs.copilotkit.ai](https://docs.copilotkit.ai)) describes three tiers of generative UI: static/controlled (AG-UI), declarative (A2UI, Open-JSON-UI) and open-ended (MCP Apps, HTML in iframes), which can be combined. _Taken:_ our `spec` is the declarative tier and `custom` the open-ended one, as one concept with one data model.
- **Pi** (`@earendil-works/pi-*`). Handoff uses `pi-ai` for model providers and sign-in. Pi's own UI packages (`pi-tui`, `pi-web-ui`) render chats and terminals, not stored business apps, so there was nothing to reuse here. Pi has no integration layer either, so integrations stay where they are: Handoff's MCP integrations, read live by an `integration` source (or synced into a collection by the agent). No new connector layer was built.

## Files

- Backend:
  - `packages/backend/convex/appModel.ts`: schema, checks, patches, `formToApp`;
  - `appFiles.ts`: a custom app's files: limits, paths, resolution, file edits;
  - `appData.ts`: sources, expressions, formatting, computer rows;
  - `appContent.ts`: versions ↔ definitions;
  - `appTemplates.ts`, `appStartRecords.ts` and `appGallery.ts`: templates, starting records and "Start from a template";
  - `apps.ts`: records, actions, computer, `update_app`, `write_app_records`;
  - `appIntegrations.ts` (live integration reads) and `appIntegrationChecks.ts` (connection lookup, read-only checks);
  - `integrationEndpoints.ts`: provider server URLs and `HANDOFF_INTEGRATION_URLS`;
  - `databases.ts` and `databaseModel.ts`: local databases (Connect, reads, agent tools);
  - `artifacts.ts`: create, records and links;
  - `migrations.ts`.
- Agent tools: `artifactToolKit.ts`, `artifactCalls.ts`, `artifactTools.ts`, `handoffTools/worker.ts`.
- Runtime: `packages/runtime/src/local/computer-metrics.ts`; `src/local/databases/` (SQL guard, drivers, encrypted store, service, routes).
- Web:
  - `apps/web/src/components/apps/`: `app-view.tsx` (shell, pages, actions), `app-blocks.tsx`, `app-data-views.tsx`, `app-chart.tsx`, `app-icon.tsx`, `app-integration.tsx` (Connect banner and gates), `app-database.tsx` (database Connect card and status), `custom-app-frame.tsx`;
  - `app-empty-state.tsx`, `ask-agent-dialog.tsx`, `app-template-gallery.tsx`, `app-sample-records.tsx`;
  - `apps/web/src/lib/apps.ts`, `lib/app-databases.ts`, `lib/app-empty.ts`, `lib/custom-app.ts` and `lib/custom-app-files.ts` (multi-file pages).
- Tests:
  - `packages/backend/tests/apps.test.ts`, `app-files.test.ts`, `app-templates.test.ts` and `app-integrations.test.ts`;
  - `apps/web/tests/apps.test.tsx`, `app-empty.test.tsx`, `app-templates.test.tsx` and `app-integrations.test.tsx`;
  - `packages/runtime/test/computer-metrics.test.ts`;
  - `apps/desktop/e2e/apps.ts`, `app-templates.ts` (copy a template, add a row, clear the samples), and `apps-integrations.ts` with a fake Stripe (`e2e/lib/fake-integration.ts`). The example apps are in `packages/backend/tests/fixtures/apps.ts` (including the multi-file `studioApp`) and `integration-apps.ts`.
