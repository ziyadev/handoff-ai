import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  UpdateCard,
  UpdateProgressLine,
  VersionPanel,
} from "../src/components/sidebar/update-card.tsx";

// The desktop sidebar's update pieces (components/sidebar/update-card.tsx):
// the "Update ready" card in its states, the download line and the
// version panel.

const noop = () => undefined;

const card = (patch: Partial<Parameters<typeof UpdateCard>[0]> = {}): string =>
  renderToStaticMarkup(
    <UpdateCard
      note="Updates install by themselves"
      onCancelWait={noop}
      onRestart={noop}
      restarting={false}
      version="0.1.53"
      waitingFor={null}
      {...patch}
    />
  );

describe("UpdateCard", () => {
  test("ready: the version, one line of what's new and Restart to update", () => {
    const html = card();
    expect(html).toContain("Update ready");
    expect(html).toContain("v0.1.53");
    expect(html).toContain("Updates install by themselves");
    expect(html).toContain("Restart to update");
    expect(html).not.toContain('disabled=""');
  });

  test("no notes: no empty line", () => {
    expect(card({ note: null })).not.toContain("line-clamp-2");
  });

  test("restarting: the button says so and can't be pressed twice", () => {
    const html = card({ restarting: true });
    expect(html).toContain("Restarting…");
    expect(html).toContain('disabled=""');
  });

  test("waiting for agents: says for how many, with Cancel instead of the button", () => {
    const html = card({ waitingFor: 2 });
    expect(html).toContain("Updates when 2 agents finish");
    expect(html).toContain("Cancel");
    expect(html).not.toContain("Restart to update");
    expect(card({ waitingFor: 1 })).toContain(
      "Updates when the agent finishes"
    );
  });

  test("agents done: still waits, for a moment the person steps away", () => {
    const html = card({ waitingFor: 0 });
    expect(html).toContain("Updates when you step away");
    expect(html).toContain("Cancel");
    expect(html).not.toContain("Restart to update");
  });

  test("not waiting: the button", () => {
    expect(card({ waitingFor: null })).toContain("Restart to update");
  });

  test("needs permission: says it waits for the next launch", () => {
    expect(card({ needsPermission: true })).toContain(
      "Needs your permission to install"
    );
    expect(card()).not.toContain("Needs your permission");
  });
});

describe("UpdateProgressLine", () => {
  test("a thin progress bar with its percent", () => {
    const html = renderToStaticMarkup(
      <UpdateProgressLine percent={45} version="0.1.53" />
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="45"');
    expect(html).toContain("Downloading Handoff v0.1.53 · 45%");
  });

  test("unknown size: no value, still labelled", () => {
    const html = renderToStaticMarkup(
      <UpdateProgressLine percent={null} version="0.1.53" />
    );
    expect(html).not.toContain("aria-valuenow");
    expect(html).toContain("animate-pulse");
  });
});

describe("VersionPanel", () => {
  const panel = (
    patch: Partial<Parameters<typeof VersionPanel>[0]> = {}
  ): string =>
    renderToStaticMarkup(
      <VersionPanel
        bullets={["Faster chat", "New Apps page"]}
        checking={false}
        currentVersion="0.1.52"
        notesVersion="0.1.52"
        onCheck={noop}
        onToggleNotes={noop}
        showNotes={false}
        status={{ text: "Up to date · checked 2 min ago", tone: "success" }}
        {...patch}
      />
    );

  test("the version, its status, Check now and What's new", () => {
    const html = panel();
    expect(html).toContain("Handoff v0.1.52");
    expect(html).toContain("Up to date · checked 2 min ago");
    expect(html).toContain("Check now");
    expect(html).toContain("What&#x27;s new");
    expect(html).not.toContain("Faster chat");
  });

  test("What's new lists the notes", () => {
    const html = panel({ showNotes: true });
    expect(html).toContain("What&#x27;s new in v0.1.52");
    expect(html).toContain("<li>Faster chat</li>");
    expect(html).toContain("<li>New Apps page</li>");
  });

  test("no notes says so", () => {
    expect(panel({ showNotes: true, bullets: [] })).toContain(
      "No notes for this version."
    );
  });

  test("Check now waits while checking", () => {
    expect(panel({ checking: true })).toContain('disabled=""');
  });
});
