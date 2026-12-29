import { describe, expect, test } from "bun:test";
import type { UpdateReply } from "../src/lib/desktop-updates.ts";
import {
  AUTO_INSTALL_AWAY_MS,
  agoLabel,
  compareVersions,
  describeUpdate,
  RESTART_NO_EXIT,
  releaseBullets,
  restartNotice,
  restartPlan,
  restartToUpdate,
  shouldAutoInstall,
  shouldFinishWaitingUpdate,
  sidebarUpdate,
  statusLine,
  WAITING_QUIET_MS,
  whatsNew,
  workingLabel,
} from "../src/lib/desktop-updates.ts";

// The desktop app's update rules (apps/web/src/lib/desktop-updates.ts): what
// the sidebar and Settings show, when a restart is safe, and when an idle
// app may restart into a downloaded update on its own.

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

const reply = (patch: Partial<UpdateReply>): UpdateReply => ({
  currentVersion: "0.1.52",
  status: { state: "idle" },
  ...patch,
});

describe("compareVersions", () => {
  test("compares numbers, not text", () => {
    expect(compareVersions("0.1.100", "0.1.99")).toBeGreaterThan(0);
    expect(compareVersions("0.1.52", "0.1.53")).toBeLessThan(0);
    expect(compareVersions("0.2.0", "0.1.999")).toBeGreaterThan(0);
    expect(compareVersions("v0.1.53", "0.1.53")).toBe(0);
  });

  test("a prerelease comes before its release; junk compares equal", () => {
    expect(compareVersions("0.2.0-beta.1", "0.2.0")).toBeLessThan(0);
    expect(compareVersions("0.2.0", "0.2.0-beta.1")).toBeGreaterThan(0);
    expect(compareVersions("0.2.0-beta.1", "0.2.0-beta.2")).toBeLessThan(0);
    expect(compareVersions("nope", "0.1.0")).toBe(0);
  });
});

describe("releaseBullets", () => {
  test("takes up to three plain lines from bullet notes", () => {
    expect(
      releaseBullets(
        "- Faster chat\n* Fix the sidebar\n• New Apps page\n- A fourth one"
      )
    ).toEqual(["Faster chat", "Fix the sidebar", "New Apps page"]);
  });

  test("the old placeholder and empty notes are no notes", () => {
    expect(releaseBullets("See the release on GitHub.")).toEqual([]);
    expect(releaseBullets(null)).toEqual([]);
    expect(releaseBullets("  \n ")).toEqual([]);
  });

  test("plain lines and headings", () => {
    expect(releaseBullets("## What's new\nOne thing\n\nAnother")).toEqual([
      "One thing",
      "Another",
    ]);
  });
});

describe("sidebarUpdate", () => {
  test("nothing while idle, checking, up to date or failing", () => {
    for (const status of [
      { state: "idle" },
      { state: "checking" },
      { state: "upToDate" },
      { state: "error", message: "offline" },
    ] as const) {
      expect(sidebarUpdate(reply({ status })).kind).toBe("none");
    }
    expect(sidebarUpdate(null).kind).toBe("none");
  });

  test("a download shows its progress", () => {
    expect(
      sidebarUpdate(
        reply({
          status: {
            state: "downloading",
            version: "0.1.53",
            downloaded: 25,
            total: 100,
          },
        })
      )
    ).toEqual({ kind: "downloading", percent: 25, version: "0.1.53" });
  });

  test("a ready update carries its first note", () => {
    const update = sidebarUpdate(
      reply({
        status: {
          state: "ready",
          version: "0.1.53",
          notes: "- Updates install by themselves\n- Faster chat",
        },
      })
    );
    expect(update).toEqual({
      kind: "ready",
      needsPermission: false,
      version: "0.1.53",
      note: "Updates install by themselves",
      notes: ["Updates install by themselves", "Faster chat"],
    });
  });
});

test("sidebarUpdate: an update that needs permission says so", () => {
  const update = sidebarUpdate(
    reply({
      status: {
        state: "ready",
        version: "0.1.53",
        notes: null,
        needsPermission: true,
      },
    })
  );
  expect(update.kind === "ready" && update.needsPermission).toBe(true);
});

describe("statusLine", () => {
  test("up to date says when it last checked", () => {
    expect(
      statusLine(
        reply({ status: { state: "upToDate" }, checkedAt: NOW - 2 * MINUTE }),
        NOW
      )
    ).toEqual({ text: "Up to date · checked 2 min ago", tone: "success" });
    expect(agoLabel(NOW - 10_000, NOW)).toBe("just now");
    expect(agoLabel(NOW - 3 * 60 * MINUTE, NOW)).toBe("3 h ago");
  });

  test("a failed check says when it tries again", () => {
    expect(
      statusLine(
        reply({
          status: { state: "error", message: "offline" },
          retryAt: NOW + 4 * MINUTE,
        }),
        NOW
      ).text
    ).toBe("Couldn't check · trying again in 4 min");
  });

  test("downloading and ready", () => {
    expect(
      statusLine(
        reply({
          status: {
            state: "downloading",
            version: "0.1.53",
            downloaded: 1,
            total: null,
          },
        }),
        NOW
      ).text
    ).toBe("Downloading v0.1.53…");
    expect(
      statusLine(
        reply({ status: { state: "ready", version: "0.1.53", notes: null } }),
        NOW
      ).text
    ).toBe("Update ready · v0.1.53");
  });
});

test("a Linux package install says where new versions come from", () => {
  const line = statusLine(reply({ status: { state: "unsupported" } }), NOW);
  expect(line.text).toContain("download page");
  expect(
    describeUpdate(reply({ status: { state: "unsupported" } }), NOW).canCheck
  ).toBe(false);
});

describe("whatsNew", () => {
  test("the installed version's notes when up to date", () => {
    expect(
      whatsNew(
        reply({
          status: { state: "upToDate" },
          latest: { version: "0.1.52", notes: "- Faster chat" },
        })
      )
    ).toEqual({ version: "0.1.52", bullets: ["Faster chat"] });
  });

  test("the downloaded version's notes when one is ready", () => {
    expect(
      whatsNew(
        reply({
          status: { state: "ready", version: "0.1.53", notes: "- New card" },
          latest: { version: "0.1.53", notes: "- New card" },
        })
      )
    ).toEqual({ version: "0.1.53", bullets: ["New card"] });
  });

  test("nothing known yet", () => {
    expect(whatsNew(reply({}))).toEqual({ version: "0.1.52", bullets: [] });
  });
});

describe("safe restarts", () => {
  const away = {
    enabled: true,
    needsPermission: false,
    pendingSends: 0,
    presence: { userIdleMs: AUTO_INSTALL_AWAY_MS, fullscreen: false },
    ready: true,
    workingAgents: 0,
  };

  test("away from the computer, nothing in front, no agent working: installs", () => {
    expect(shouldAutoInstall(away)).toBe(true);
    expect(
      shouldAutoInstall({
        ...away,
        presence: { userIdleMs: 3 * 60 * MINUTE, fullscreen: false },
      })
    ).toBe(true);
  });

  test("never while the person uses the computer (in any app)", () => {
    // Playing a game or typing elsewhere: Handoff's own window saw nothing
    // for an hour, but the computer had input a moment ago.
    expect(
      shouldAutoInstall({
        ...away,
        presence: { userIdleMs: 2000, fullscreen: false },
      })
    ).toBe(false);
    expect(
      shouldAutoInstall({
        ...away,
        presence: { userIdleMs: AUTO_INSTALL_AWAY_MS - 1, fullscreen: false },
      })
    ).toBe(false);
  });

  test("goes by the shell's time away when it sends one", () => {
    const testBuild = { awayMs: 20_000, fullscreen: false };
    expect(
      shouldAutoInstall({
        ...away,
        presence: { ...testBuild, userIdleMs: 20_000 },
      })
    ).toBe(true);
    expect(
      shouldAutoInstall({
        ...away,
        presence: { ...testBuild, userIdleMs: 19_999 },
      })
    ).toBe(false);
  });

  test("never with a game, video or presentation in front, even with no input", () => {
    // A gamepad or a film: no keyboard or mouse for an hour.
    expect(
      shouldAutoInstall({
        ...away,
        presence: { userIdleMs: 60 * MINUTE, fullscreen: true },
      })
    ).toBe(false);
  });

  test("never when the computer can't tell whether anyone is there", () => {
    expect(shouldAutoInstall({ ...away, presence: null })).toBe(false);
    expect(
      shouldAutoInstall({
        ...away,
        presence: { userIdleMs: null, fullscreen: false },
      })
    ).toBe(false);
    // Fullscreen unknown: goes by the idle time alone.
    expect(
      shouldAutoInstall({
        ...away,
        presence: { userIdleMs: AUTO_INSTALL_AWAY_MS, fullscreen: null },
      })
    ).toBe(true);
  });

  test("never while an agent works, with the setting off, with unsent messages, or when it would ask for permission", () => {
    expect(shouldAutoInstall({ ...away, workingAgents: 2 })).toBe(false);
    expect(shouldAutoInstall({ ...away, workingAgents: undefined })).toBe(
      false
    );
    expect(shouldAutoInstall({ ...away, enabled: false })).toBe(false);
    expect(shouldAutoInstall({ ...away, pendingSends: 1 })).toBe(false);
    expect(shouldAutoInstall({ ...away, ready: false })).toBe(false);
    expect(shouldAutoInstall({ ...away, needsPermission: true })).toBe(false);
  });

  test("Update when they finish: waits for the agents, then for a quiet moment", () => {
    const quiet = {
      needsPermission: false,
      presence: { userIdleMs: WAITING_QUIET_MS, fullscreen: false },
      ready: true,
      waiting: true,
      workingAgents: 0,
    };
    expect(shouldFinishWaitingUpdate(quiet)).toBe(true);
    // Agents still working, or not known yet.
    expect(shouldFinishWaitingUpdate({ ...quiet, workingAgents: 1 })).toBe(
      false
    );
    expect(
      shouldFinishWaitingUpdate({ ...quiet, workingAgents: undefined })
    ).toBe(false);
    // Agents done, but the person is now in a game (gamepad: no input).
    expect(
      shouldFinishWaitingUpdate({
        ...quiet,
        presence: { userIdleMs: 60 * MINUTE, fullscreen: true },
      })
    ).toBe(false);
    // Agents done, the person is typing (in Handoff or anywhere else).
    expect(
      shouldFinishWaitingUpdate({
        ...quiet,
        presence: { userIdleMs: WAITING_QUIET_MS - 1, fullscreen: false },
      })
    ).toBe(false);
    expect(shouldFinishWaitingUpdate({ ...quiet, needsPermission: true })).toBe(
      false
    );
    expect(shouldFinishWaitingUpdate({ ...quiet, waiting: false })).toBe(false);
    expect(shouldFinishWaitingUpdate({ ...quiet, ready: false })).toBe(false);
    // The computer can't say: they asked, so it goes ahead.
    expect(shouldFinishWaitingUpdate({ ...quiet, presence: null })).toBe(true);
    expect(
      shouldFinishWaitingUpdate({
        ...quiet,
        presence: { userIdleMs: null, fullscreen: null },
      })
    ).toBe(true);
  });

  test("Restart to update asks only when agents are working", () => {
    expect(restartPlan(0)).toBe("now");
    expect(restartPlan(undefined)).toBe("wait");
    expect(restartPlan(2)).toBe("ask");
    expect(workingLabel(2)).toBe("2 agents are working");
    expect(workingLabel(1)).toBe("1 agent is working");
  });

  test("Restart to update always says why it waits or didn't restart", () => {
    expect(restartNotice({ kind: "checking" })).toBe(
      "Checking whether an agent is working…"
    );
    expect(restartNotice({ kind: "sending", count: 1 })).toBe(
      "Sending your last change to Handoff first…"
    );
    expect(restartNotice({ kind: "sending", count: 3 })).toBe(
      "Sending your last 3 changes to Handoff first…"
    );
    expect(restartNotice({ kind: "kept", count: 2 })).toBe(
      "Not restarted: 2 changes you made haven't reached Handoff yet."
    );
    expect(
      restartNotice({
        kind: "refused",
        message: "No downloaded update to install.",
      })
    ).toBe("Couldn't restart: No downloaded update to install.");
  });

  test("Restart to update never waits for ever on the app", async () => {
    const never = () => new Promise<unknown>(() => undefined);
    expect(await restartToUpdate(20, never)).toBe(RESTART_NO_EXIT);
    // Accepted, yet still running past the deadline: it didn't restart.
    expect(await restartToUpdate(20, () => Promise.resolve())).toBe(
      RESTART_NO_EXIT
    );
    const refuse = () =>
      Promise.reject(new Error("No downloaded update to install."));
    expect(await restartToUpdate(60_000, refuse)).toBe(
      "No downloaded update to install."
    );
  });
});

describe("describeUpdate (Settings)", () => {
  test("a ready update offers the restart with its notes", () => {
    const view = describeUpdate(
      reply({
        status: { state: "ready", version: "0.1.53", notes: "- Faster" },
      }),
      NOW
    );
    expect(view.canRestart).toBe(true);
    expect(view.notes).toEqual(["Faster"]);
    expect(view.percent).toBe(100);
  });

  test("an update that needs permission never promises to install on its own", () => {
    const view = describeUpdate(
      reply({
        status: {
          state: "ready",
          version: "0.1.53",
          notes: null,
          needsPermission: true,
        },
      }),
      NOW
    );
    expect(view.canRestart).toBe(true);
    expect(view.summary).toContain("never installs on its own");
    expect(view.summary).toContain("next time you open Handoff");
  });

  test("a download blocks another check", () => {
    const view = describeUpdate(
      reply({
        status: {
          state: "downloading",
          version: "0.1.53",
          downloaded: 42,
          total: 84,
        },
      }),
      NOW
    );
    expect(view.busy).toBe(true);
    expect(view.canCheck).toBe(false);
    expect(view.percent).toBe(50);
  });

  test("an error says when it tries again", () => {
    const view = describeUpdate(
      reply({
        status: { state: "error", message: "Couldn't check for updates." },
        retryAt: NOW + 2 * MINUTE,
      }),
      NOW
    );
    expect(view.tone).toBe("error");
    expect(view.summary).toBe(
      "Couldn't check for updates. Trying again in 2 min."
    );
  });
});
