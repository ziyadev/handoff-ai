import { describe, expect, test } from "bun:test";
import type { UpdateReply } from "../src/lib/desktop-updates.ts";
import {
  AUTO_INSTALL_IDLE_MS,
  agoLabel,
  compareVersions,
  describeUpdate,
  releaseBullets,
  restartPlan,
  shouldAutoInstall,
  sidebarUpdate,
  statusLine,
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
      version: "0.1.53",
      note: "Updates install by themselves",
      notes: ["Updates install by themselves", "Faster chat"],
    });
  });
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
  const idle = {
    enabled: true,
    idleMs: AUTO_INSTALL_IDLE_MS,
    pendingSends: 0,
    ready: true,
    workingAgents: 0,
  };

  test("an idle app with no agent working restarts into the update", () => {
    expect(shouldAutoInstall(idle)).toBe(true);
  });

  test("never while an agent works, before 10 idle minutes, with the setting off, or with unsent messages", () => {
    expect(shouldAutoInstall({ ...idle, workingAgents: 2 })).toBe(false);
    expect(shouldAutoInstall({ ...idle, workingAgents: undefined })).toBe(
      false
    );
    expect(
      shouldAutoInstall({ ...idle, idleMs: AUTO_INSTALL_IDLE_MS - 1 })
    ).toBe(false);
    expect(shouldAutoInstall({ ...idle, enabled: false })).toBe(false);
    expect(shouldAutoInstall({ ...idle, pendingSends: 1 })).toBe(false);
    expect(shouldAutoInstall({ ...idle, ready: false })).toBe(false);
  });

  test("Restart to update asks only when agents are working", () => {
    expect(restartPlan(0)).toBe("now");
    expect(restartPlan(undefined)).toBe("now");
    expect(restartPlan(2)).toBe("ask");
    expect(workingLabel(2)).toBe("2 agents are working");
    expect(workingLabel(1)).toBe("1 agent is working");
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
