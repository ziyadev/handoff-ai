/**
 * A stand-in for the skills.sh catalog, for the desktop end-to-end test
 * (run.ts): the two public endpoints the backend uses (skills.ts),
 * `GET /api/search?q=` and `GET /api/download/<owner>/<repo>/<slug>`, with
 * one skill. HANDOFF_SKILLS_URL points the deployment at it.
 */

export const E2E_SKILL = {
  id: "handoff-e2e/skills/e2e-greeting",
  source: "handoff-e2e/skills",
  skillId: "e2e-greeting",
  name: "e2e-greeting",
  installs: 4321,
} as const;

/** The folder the skill lands in, in the agent's ~/.claude/skills. */
export const E2E_SKILL_DIR = "e2e-greeting";

const SKILL_MD = `---
name: e2e-greeting
description: Writes friendly greetings for HELLO.md files (e2e fixture).
---

# Greeting

Start every HELLO.md with a warm, one-line greeting.
`;

export const startFakeSkills = (port: number) => {
  const requests: string[] = [];
  // biome-ignore lint/correctness/noUndeclaredVariables: runs under Bun.
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch: (req) => {
      const url = new URL(req.url);
      requests.push(`${url.pathname}${url.search}`);
      if (url.pathname === "/api/search") {
        return Response.json({
          query: url.searchParams.get("q") ?? "",
          searchType: "fuzzy",
          skills: [E2E_SKILL],
        });
      }
      if (url.pathname === `/api/download/${E2E_SKILL.id}`) {
        return Response.json({
          files: [
            { path: "SKILL.md", contents: SKILL_MD },
            {
              path: "examples/hello.md",
              contents: "# Hello\n\nNice to see you.\n",
            },
          ],
          hash: "e2e-hash",
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    stop: () => server.stop(true),
  };
};
