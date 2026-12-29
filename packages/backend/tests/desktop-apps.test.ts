import { describe, expect, test } from "bun:test";
import {
  DESKTOP_PROMPT_LINE,
  roleUsesDesktopApps,
} from "../convex/desktopModel";
import {
  agentRoleEditableFields,
  agentRolePatchValidator,
} from "../convex/teamModel";
import { TEAM_TEMPLATES } from "../convex/teamTemplateModel";

// Apps on the computer (desktopModel.ts, docs/desktop.md): off for every
// agent until a person turns it on, and never through a role patch (which
// agents' own tools can send).

describe("who may use apps on the computer", () => {
  test("off unless a person turned it on, and only on the desktop app", () => {
    expect(roleUsesDesktopApps({}, true)).toBe(false);
    expect(roleUsesDesktopApps({ desktopApps: false }, true)).toBe(false);
    expect(roleUsesDesktopApps({ desktopApps: true }, true)).toBe(true);
    expect(roleUsesDesktopApps({ desktopApps: true }, false)).toBe(false);
  });

  test("no role patch can turn it on: only agentRoles.setDesktopApps", () => {
    expect("desktopApps" in agentRoleEditableFields).toBe(false);
    expect("desktopApps" in agentRolePatchValidator.fields).toBe(false);
  });

  test("no starter agent comes with it on", () => {
    for (const template of Object.values(TEAM_TEMPLATES)) {
      for (const role of template.roles) {
        expect("desktopApps" in role).toBe(false);
      }
    }
  });

  test("the prompt line names the tools and honest effects", () => {
    expect(DESKTOP_PROMPT_LINE).toContain("desktop_snapshot");
    expect(DESKTOP_PROMPT_LINE).toContain("effect honestly");
  });
});
