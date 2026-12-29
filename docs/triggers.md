# "When…": one trigger for anything

**Decision.** A routine has one "When should this run?" box. The person writes
any condition in their own words ("When I join the office Wi-Fi"). Handoff
works out how to tell when it happens, shows one plain sentence ("I'll start
when you join the Office Wi-Fi. Right now: Connected to Home-WiFi."), and
creating the routine approves it. There are no per-trigger forms.

**Why.** A feature per trigger never ends: folder, Wi-Fi, battery, USB, an app
opening, a web page changing… Each one needed its own picker, filters and
tests. People don't think in trigger types. They think "when X happens".

## How it works

1. **Common sentences need no AI.** Schedules ("Every weekday at 9am"),
   folders ("When a PDF lands in Downloads"), Handoff's own events ("When a
   task fails", "When my Receipts form gets a new entry"). They map onto the
   existing built-in detectors in code (`routineWhenModel.ts`).
2. **Anything else goes to the trigger builder** (`routineWhen.ts`). It's
   a model that must answer one JSON schema: pick a built-in, write a
   _check_, or say it's unsupported (with the closest thing it can do). The
   reply is validated in code. A check is test-run on the computer before
   the person sees it, and a failing one goes back once with the error.
3. **A check is a small read-only script.** It runs every N seconds and
   answers `{ fired, details, key }`. It only gets `ctx`: read files, a few
   read-only system tools, and probes that work the same on Windows, macOS
   and Linux (`wifi()`, `battery()`, `apps()`, `usb()`). It also gets a
   GET-only `fetch` when the check needs the internet.
4. **The desktop host runs checks in a sandbox** (`watcher-sandbox.ts`):
   - its own process, killed after 10 s, with a CPU cap;
   - no secrets in its environment;
   - no network unless the check needs it (Linux: a network namespace;
     macOS: `sandbox-exec`; everywhere: `fetch` removed);
   - code that reaches past `ctx` is refused before it runs;
   - commands outside the read-only list (`watcher-policy.ts`) are refused;
   - the read-only tools a check asks for (`ctx.run`, and the probes built on
     it) run in the host, outside the sandbox, after the same check again.
     Inside the network namespace `ip`, `iw` or `iwgetid` would only see an
     empty network, never the computer's Wi-Fi;
   - a check's errors read in plain words on the routine page ("A file the
     check reads isn't there any more: ~/report.txt").
5. **It starts on the edge, not the level** (`script-watch.ts`). The routine
   starts when the answer turns true. Staying true doesn't start it again.
   A new `key` while true counts as a new thing (each new email). The first
   answer is only a baseline. Other brakes: a cooldown after each start, the
   queue's per-minute cap, and the backend's hourly brake and event-key
   dedupe.
6. **Agents use the same path.** `create_routine` takes the plain-words
   `when`. The routine is saved paused, and the person turns it on from the
   Inbox ("Turn on routine …?").

## What others do (and what we took)

- **Home Assistant** template triggers fire when the condition goes from
  false to true, not while it stays true. We took the edge rule and the
  baseline. <https://www.home-assistant.io/docs/automation/trigger/#template-trigger>
- **Zapier** polling triggers dedupe by item id, so each new item fires
  once. We took `key`. <https://platform.zapier.com/build/dedupe>
- **Apple Shortcuts** has a fixed list of personal automations (Wi-Fi,
  battery, app opened…). Its list is what people actually ask for, so it
  became our probes. <https://support.apple.com/guide/shortcuts/intro-to-personal-automation-apd690170742/ios>
- **n8n**'s AI workflow builder turns plain words into a workflow the
  person reviews before it runs. We took plain words with one approval.
  <https://docs.n8n.io/advanced-ai/ai-workflow-builder/>
- **Windows Task Scheduler** can start on a network event
  (NetworkProfile event 10000). It's powerful but too hard for most people.
  Polling with `netsh` works without setup. <https://learn.microsoft.com/windows/win32/taskschd/event-trigger>
- **macOS** hides the Wi-Fi name unless the app has Location access. The
  Wi-Fi probe says so in plain words instead of failing quietly.
  <https://developer.apple.com/forums/thread/732431>

## Limits

- Checks run only while Handoff is open on that computer.
- They poll at most every 10 s. Polling costs a little battery but works
  the same on every OS without setup.
- On Linux the Wi-Fi name comes from `nmcli`, else `iwgetid`, else `iw dev`.
- On Linux a check without internet runs in its own network namespace:
  `unshare -rn` for a normal user, plain `unshare -n` when Handoff runs as
  root (a user namespace would cost root access to other users' files, so
  the check couldn't even load).
- A folder routine's `move_file` follows the workspace's Ask me first list:
  a move under one of its lines waits for a yes in the run's thread, and
  each yes allows one move.
- The sandbox is defense in depth, not a hard boundary. The person approves
  each check once, and can read it under Details.

## Tested for real

`apps/desktop/e2e/real-triggers.ts` drives the app like a person: a veth
link really coming up (the Wi-Fi), a real file landing in Downloads and
really moved (and, once "moving or deleting my files" is on the Ask me
first list, held until the person says yes in the thread), a fake battery
sysfs, a looping and a crashing check, a
"do this on my computer" button that really deletes files after a yes, and a
9am schedule firing under libfaketime. Only the model is scripted.
