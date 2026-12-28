import { describe, expect, test } from "bun:test";
import {
  BROWSER_PROMPT_LINE,
  browserEventText,
  browserToolOf,
  openedSite,
} from "../convex/browserModel";
import { TEAM_TEMPLATES } from "../convex/teamTemplateModel";

// The web browser capability (browserModel.ts): every agent has it, the
// prompt line, and the thread line's site.

describe("who gets the browser", () => {
  test("no starter team or agent carries a browser switch: every agent has it", () => {
    for (const template of Object.values(TEAM_TEMPLATES)) {
      for (const role of template.roles) {
        expect("browser" in role).toBe(false);
      }
    }
  });
});

describe("prompt and thread line", () => {
  test("the prompt is one short line: the tools, and logins are the person's", () => {
    expect(BROWSER_PROMPT_LINE).toContain("browser_");
    expect(BROWSER_PROMPT_LINE).toContain("password");
    expect(BROWSER_PROMPT_LINE).not.toContain("\n");
    expect(BROWSER_PROMPT_LINE.length).toBeLessThan(220);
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
