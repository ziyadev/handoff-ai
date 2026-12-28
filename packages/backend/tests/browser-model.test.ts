import { describe, expect, test } from "bun:test";
import {
  browserEventText,
  browserPromptLine,
  browserToolOf,
  openedSite,
} from "../convex/browserModel";
import { wantsBrowser } from "../convex/teamDraftModel";
import { TEAM_TEMPLATES } from "../convex/teamTemplateModel";

// The web browser capability (browserModel.ts): which roles get it by
// default, the prompt line, and the thread line's site.

describe("who gets the browser by default", () => {
  test("research and marketing starter teams browse; the others don't", () => {
    for (const role of TEAM_TEMPLATES.research.roles) {
      expect(role.browser).toBe(true);
    }
    for (const role of TEAM_TEMPLATES.marketing.roles) {
      expect(role.browser).toBe(true);
    }
    for (const id of ["support", "finance", "operations", "video"] as const) {
      for (const role of TEAM_TEMPLATES[id].roles) {
        expect(role.browser).toBeUndefined();
      }
    }
  });

  test("a described agent browses when its work is on the web", () => {
    expect(wantsBrowser("Checks our Instagram and drafts posts")).toBe(true);
    expect(wantsBrowser("Researches competitors' pricing")).toBe(true);
    expect(wantsBrowser("Looks up suppliers online")).toBe(true);
    expect(wantsBrowser("Categorizes expenses in the spreadsheet")).toBe(false);
    expect(wantsBrowser("Edits the video and adds captions")).toBe(false);
  });
});

describe("prompt and thread line", () => {
  test("the prompt says stop and ask before sending, paying or publishing", () => {
    const line = browserPromptLine(true);
    expect(line).toContain("browser_navigate");
    expect(line).toContain("call request_approval first");
    expect(line).toContain("Publish");
    expect(line).toContain("log in");
    // Never ask mode: no ask, but still only when the task asks for it.
    const never = browserPromptLine(false);
    expect(never).not.toContain("call request_approval first");
    expect(never).toContain("clearly asks for it");
  });

  test("the site comes from navigate calls of any CLI", () => {
    expect(
      openedSite(
        "mcp__browser__browser_navigate",
        "https://www.instagram.com/x"
      )
    ).toBe("instagram.com");
    expect(
      openedSite("browser.browser_navigate", '{"url":"shop.example"}')
    ).toBe("shop.example");
    expect(openedSite("mcp__browser__browser_snapshot", "{}")).toBeUndefined();
    expect(browserToolOf("mcp__claude-in-chrome__navigate")).toBe(
      "browser_navigate"
    );
    expect(browserEventText("instagram.com")).toBe(
      "used the browser · opened instagram.com"
    );
  });
});
