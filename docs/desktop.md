# Apps on the computer

On the desktop app, a person can let an agent use the apps on their computer: Excel, WhatsApp desktop, an accounting app, anything with a window. It is **off for every agent** until they turn it on, per agent, under the agent's profile > How it runs > **Can use apps on this computer**.

## How it works

- **The tools.** The local runtime serves an MCP server named `desktop` at `/desktop/mcp` (`packages/runtime/src/local/desktop.ts`). An agent's turn gets it only when its role has `desktopApps` on (`threadRuns.ts`, `desktopModel.ts`). The tools are:
  - Looking: `desktop_apps`, `desktop_snapshot` and `desktop_screenshot`.
  - Acting: `desktop_open_app`, `desktop_click`, `desktop_type` and `desktop_press_key`.
- **Reading apps.** Apps are read through each OS's own accessibility API, so text and refs come from the app rather than from pixels. A screenshot is the fallback for what the tree doesn't show. The helpers are small scripts the runtime writes to `<data>/desktop/` and runs one command at a time (`local/desktop/*-driver.ts`):
  - **Windows:** UI Automation, through Windows PowerShell.
  - **macOS:** the Accessibility API (System Events, through `osascript` JXA), with `screencapture` for screenshots.
  - **Linux:** AT-SPI through `python3-gi`, with `xdotool` as the input fallback.
- **Refs.** A ref is the element's path in the snapshot. Each action checks the element's role and name again; if the app changed, the agent is told to look again.

## Safety, enforced in the runtime

These rules apply whatever the agent's CLI was told (`desktop-guard.ts`):

- **Declared effects.** Every acting call names its `app` and declares an `effect`, either `look` or `change`. A change also gives a `summary` and `ask_first`.
- **Ask me first.** A change is refused, with the same request-approval flow as the browser, unless `ask_first` is `"none"` or a person approved that step. Leaving `ask_first` out counts as asking.
- **Read-only and plan turns** get a token that only lists and allows the looking tools.
- **The person comes first.** Before each acting call the runtime checks how long the computer has been idle. If the person typed or moved the mouse in the last 1.5 s, the call waits (Paused) and goes on once they stop. After 60 s it gives up and does nothing.
- **Stop.** While an agent works, the shell shows an always-on-top bar, "Agent is using <app>", that never takes focus (`src-tauri/src/desktop.rs`, page `local/desktop/overlay-page.ts`).
  - Its Stop button, or **Ctrl+Alt+Esc**, refuses every acting call until a person turns it back on.
  - Stop also aborts the action in progress.
- **Who turns it on.** Only a signed-in manager can turn it on (`agentRoles.setDesktopApps`). It is not part of a role patch, so agents can't turn it on for themselves or for another agent.

## What the computer asks for

| OS      | Permission                                                                                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS   | Accessibility (read and click in apps) and Screen Recording (screenshots), in System Settings > Privacy & Security. The profile has buttons that open both. |
| Windows | None. Apps running as administrator stay out of reach.                                                                                                      |
| Linux   | The desktop's accessibility support (`toolkit-accessibility`), turned on by the settings route. Needs `python3-gi`, `gir1.2-atspi-2.0` and `xdotool`.       |

## Tests

| Test                                          | What it covers                                                                                                                                            |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/runtime/test/desktop-guard.test.ts` | The gate rules, the person-activity check, the snapshot format.                                                                                           |
| `packages/runtime/test/desktop.test.ts`       | The MCP server with a fake helper: tokens, Ask me first, pause and resume, Stop, the overlay nonce.                                                       |
| `packages/backend/tests/desktop-apps.test.ts` | Off by default; no role patch can turn it on.                                                                                                             |
| `apps/desktop/e2e/desktop-apps.ts`            | The helper with a real app (Mousepad on Linux, Notepad on Windows): open, read, type, wait for the person, Save asked first, Stop.                        |
| `apps/desktop/e2e/desktop-real.ts`            | The whole stack under Xvfb: off by default, turned on from the profile, an agent types in Mousepad, the result is checked over AT-SPI, the bar, and Stop. |

CI runs both e2e tests (`.github/workflows/desktop-e2e.yml`).
