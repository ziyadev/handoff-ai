import { describe, expect, test } from "bun:test";
import { RUN_SYSTEM_PROMPT } from "../../runtime/src/run-stream";
import {
  SELF_UPDATE_RULE,
  WORKER_SELF_UPDATE_RULE,
} from "../convex/agentFileModel";
import { FILE_TOOL_DESCRIPTIONS } from "../convex/agentFileToolKit";
import { buildFileTools } from "../convex/agentFileTools";
import { buildArtifactTools } from "../convex/artifactTools";
import { DEFAULT_ASK_FIRST } from "../convex/askFirst";
import { WORKER_TOOL_NAMES } from "../convex/handoffTools/worker";
import { buildCiTools } from "../convex/orchestratorCiTools";
import {
  ADD_FOLDER_TOOL_DESCRIPTION,
  buildFolderTools,
  FIND_FOLDER_TOOL_DESCRIPTION,
} from "../convex/orchestratorFolders";
import { buildGitTools } from "../convex/orchestratorGitTools";
import { buildInspectTools } from "../convex/orchestratorInspectTools";
import { buildMergeTools } from "../convex/orchestratorMerge";
import {
  baseInstructions,
  CODE_WORK_GUIDANCE,
  DESKTOP_GUIDANCE,
  LOCAL_REPOSITORIES_GUIDANCE,
  PLAIN_FOLDERS_GUIDANCE,
  SPECIALIST_CODE_GUIDANCE,
} from "../convex/orchestratorPrompt";
import { buildReviewTools } from "../convex/orchestratorReviewTools";
import {
  orchestratorToolDescriptions,
  toolNamesFor,
} from "../convex/orchestratorTools";
import {
  reconnectMessage,
  SIGN_IN_WAKE_NOTE,
  withoutSignInLinks,
} from "../convex/runAs";
import {
  DEFAULT_TEAM,
  defaultRoleTextPatch,
  desktopTextPatch,
  seedRoles,
} from "../convex/teamSeed";
import {
  askFirstRule,
  buildHarnessPrompt,
  buildScratchHarnessPrompt,
} from "../convex/threadModel";

const CODING_WORDS = /root cause|regression|\bPRs?\b/u;
const PR_WORDS = /pull request|\bPRs?\b|submit_review|GitHub|Sentry/u;

// The standing rules the orchestrator and worker prompts must carry
// (scope, verify before claiming, git, CI, review, merging, waiting), and
// that the prompts only name tools that exist.

/** `baseInstructions(false, false).length` at commit 990c7c6. */
const LEAD_LENGTH_BEFORE = 13_849;
const LEAD_GROWTH_MAX = 3000;
/** The worker's ask-first rule, without its items. */
const ASK_FIRST_RULE_MAX = 300;

const SNAKE_WORD = /\b[a-z]+(?:_[a-z]+)+\b/gu;
const SENTENCE_END = /(?<=[.:;])\s+/u;
const NEVER = /\bnever\b/iu;

/** The tool builders only read `agentKey` when they build (lead = none). */
const ctx = {} as never;
const leadBridge = {} as never;
const specialistBridge = { agentKey: "qa" } as never;

const builtNames = (bridge: never): string[] =>
  [
    buildMergeTools(ctx, bridge, { github: true, local: true }),
    buildCiTools(ctx, bridge),
    buildReviewTools(ctx, bridge),
    buildGitTools(ctx, bridge),
    buildInspectTools(ctx, bridge),
    buildFileTools(ctx, bridge),
    buildArtifactTools(ctx, { ...(bridge as object), turn: {} } as never),
  ].flatMap((tools) => Object.keys(tools));

const LEAD_TOOLS = new Set<string>([
  ...toolNamesFor(false),
  ...builtNames(leadBridge),
]);
const SPECIALIST_TOOLS = new Set<string>([
  ...toolNamesFor(true),
  ...builtNames(specialistBridge),
]);

/** snake_case words in the prompts that are not orchestrator tools. */
const NOT_ORCHESTRATOR_TOOLS = new Set<string>([
  // Worker tools the lead tells workers to call.
  ...WORKER_TOOL_NAMES,
  // Workspace tools reached through handoff_call.
  "threads_create",
  "roles_update",
  // Parameters, enum values and decision keys.
  "continue_branch",
  "ci_scope",
  "open_pr",
  "mark_ready",
  "mcp_write",
  "pr_review",
  "in_progress",
  "needs_connection",
  "needs_reconnect",
  "usage_limit",
]);

const snakeWords = (text: string): string[] => [
  ...new Set(text.match(SNAKE_WORD) ?? []),
];

/** The general rules (any kind of work). */
const GENERAL_LEAD_VARIANTS = [
  baseInstructions(false, false),
  baseInstructions(false, true),
];
const GENERAL_SPECIALIST_VARIANTS = [
  baseInstructions(true, false),
  baseInstructions(true, true),
];
/** Code work: the general rules plus the git / PR / CI block. */
const LEAD_VARIANTS = GENERAL_LEAD_VARIANTS.map(
  (text) => `${text}\n\n---\n${CODE_WORK_GUIDANCE}`
);
const SPECIALIST_VARIANTS = GENERAL_SPECIALIST_VARIANTS.map(
  (text) => `${text}\n\n---\n${SPECIALIST_CODE_GUIDANCE}`
);
const DEV_WORDS =
  /pull request|\bPRs?\b|\bCI\b|merge|branch|rebase|lockfile|GitHub|\bgit\b/iu;

const workerPrompt = buildHarnessPrompt({
  branch: "handoff/hnd-7-fixer",
  instructions: "Keep the diff small.",
  key: "fixer",
  repoFullName: "acme/shop",
  task: "Guard the null cart id.",
  threadKey: "HND-7",
  threadTitle: "Checkout crash",
});

const sentencesWith = (text: string, word: string): string[] =>
  text
    .split(SENTENCE_END)
    .filter((sentence) => sentence.toLowerCase().includes(word));

describe("lead prompt rules", () => {
  test("names the tool for each new rule", () => {
    for (const text of LEAD_VARIANTS) {
      for (const name of [
        "update_branch",
        "read_worker_report",
        "read_diff",
        "read_ci_failures",
        "read_pr_feedback",
        "get_ci_failures",
        "get_pr_feedback",
        "continue_branch",
        "request_approval",
        "request_human",
      ]) {
        expect(text).toContain(name);
      }
    }
  });

  test("carries the scope, clarify, verify, git, CI, review, merge and wait rules", () => {
    for (const text of LEAD_VARIANTS) {
      for (const phrase of [
        "- Scope: do only what the people asked.",
        "dependencies, lockfiles, CI workflows, root config files or database migrations",
        "before any role edits code ask the person one concrete question with request_human",
        "never add a requirement the people didn't write and never drop one",
        'delegate with base set to that worker (base: "writer")',
        "continue_branch: true (only while the first worker is idle)",
        "Never run two workers that change the same files at once",
        "a worker's summary is a claim, not a fact",
        'say "no CI" only when the state says none is configured',
        "Never tell a worker to rebase, amend, force-push, push or run gh",
        "After worker-push-failed the commits are not on GitHub",
        "after two fix attempts on the same check, stop and use request_human",
        "don't diagnose it, don't delegate a fix and don't retry the merge",
        "never merge while changes are requested",
        "never call merge_pull_request in the same turn as mark_pr_ready",
        'request_approval with purpose {kind: "merge", agent}',
        "Never ask mode included",
        "If a tool refused twice, stop calling it",
        "Handoff restarts the run itself when the limit resets",
        "Nothing wakes you for a sandbox rebuild or another thread",
        "Nothing wakes you for the base branch's CI",
        "stall-check, wait-timeout, turn-interrupted, worker-timeout)",
        "Handle a ci-timeout event like the other problem events.",
      ]) {
        expect(text).toContain(phrase);
      }
    }
  });

  test("no longer carries the rules the new behaviour replaced", () => {
    for (const text of [...LEAD_VARIANTS, ...SPECIALIST_VARIANTS]) {
      for (const gone of [
        "Never delegate a fix for the same failing check twice",
        "send a message to retry",
        "Rebase",
        "push manually",
        "couldn't fix after one attempt",
        "Ask a person only when the thread's permission mode requires an approval",
        "compare with main's checks",
      ]) {
        expect(text).not.toContain(gone);
      }
    }
  });

  test("every tool it names exists", () => {
    for (const text of LEAD_VARIANTS) {
      for (const word of snakeWords(text)) {
        expect([
          word,
          LEAD_TOOLS.has(word) || NOT_ORCHESTRATOR_TOOLS.has(word),
        ]).toEqual([word, true]);
      }
    }
  });

  test("stays within its size budget, code rules included", () => {
    const [codeWork] = LEAD_VARIANTS;
    expect((codeWork?.length ?? 0) - LEAD_LENGTH_BEFORE).toBeLessThan(
      LEAD_GROWTH_MAX
    );
    // Work without a git repository carries less than it used to.
    expect(baseInstructions(false, false).length).toBeLessThan(
      LEAD_LENGTH_BEFORE
    );
  });

  test("the general rules carry no software-development rules", () => {
    for (const text of [
      ...GENERAL_LEAD_VARIANTS,
      ...GENERAL_SPECIALIST_VARIANTS,
      PLAIN_FOLDERS_GUIDANCE,
    ]) {
      expect(text).not.toMatch(DEV_WORDS);
    }
    for (const text of GENERAL_LEAD_VARIANTS) {
      for (const phrase of [
        "- Scope: do only what the people asked.",
        "before any role changes, sends or publishes anything ask the person one concrete question with request_human",
        "never add a requirement the people didn't write and never drop one",
        "a worker's summary is a claim, not a fact",
        "If a tool refused twice, stop calling it",
        "Handoff restarts the run itself when the limit resets",
      ]) {
        expect(text).toContain(phrase);
      }
    }
  });

  test("the plain-folder and code blocks name only tools that exist", () => {
    for (const text of [PLAIN_FOLDERS_GUIDANCE, CODE_WORK_GUIDANCE]) {
      for (const word of snakeWords(text)) {
        expect([
          word,
          LEAD_TOOLS.has(word) || NOT_ORCHESTRATOR_TOOLS.has(word),
        ]).toEqual([word, true]);
      }
    }
  });
});

describe("specialist prompt rules", () => {
  test("carries the scope, verify, git and wait rules in its own words", () => {
    for (const text of SPECIALIST_VARIANTS) {
      for (const phrase of [
        "is not yours to fix: put it in your findings",
        "Check a worker's change with read_worker_report and read_diff before you report",
        "never tell a worker to rebase, amend, force-push, push or run gh",
        "don't wait on the same thing again: report blocked",
      ]) {
        expect(text).toContain(phrase);
      }
    }
  });

  test("names only tools a specialist has", () => {
    for (const text of SPECIALIST_VARIANTS) {
      for (const word of snakeWords(text)) {
        expect([
          word,
          SPECIALIST_TOOLS.has(word) || NOT_ORCHESTRATOR_TOOLS.has(word),
        ]).toEqual([word, true]);
      }
    }
  });
});

describe("orchestrator tool descriptions", () => {
  test("name only tools that exist", () => {
    for (const text of Object.values(orchestratorToolDescriptions)) {
      for (const word of snakeWords(text)) {
        expect([
          word,
          LEAD_TOOLS.has(word) || NOT_ORCHESTRATOR_TOOLS.has(word),
        ]).toEqual([word, true]);
      }
    }
  });

  test("describe the new parameters and gates", () => {
    const text = orchestratorToolDescriptions;
    expect(text.delegate).toContain("Set base to another worker's handle");
    expect(text.delegate).toContain("continue_branch: true");
    expect(text.delegate).not.toContain("Not available yet");
    expect(text.mark_pr_ready).toContain("Don't merge in the same turn");
    expect(text.note_decision).toContain(
      "by itself it never lets you merge on red CI"
    );
    expect(text.update_todos).toContain("read_worker_report and read_diff");
    expect(text.request_human).not.toContain("after one attempt");
    expect(text.wait).toContain("Nothing wakes you for a sandbox rebuild");
  });
});

describe("worker prompts", () => {
  test("the harness prompt and the runtime system prompt agree on git", () => {
    for (const text of [workerPrompt, RUN_SYSTEM_PROMPT]) {
      expect(text).toContain("git merge origin/");
      const rebase = sentencesWith(text, "rebase");
      expect(rebase.length).toBeGreaterThan(0);
      for (const sentence of rebase) {
        expect(sentence).toMatch(NEVER);
      }
      expect(text).toContain("`git commit --amend` on existing commits");
      expect(text).toContain(
        "dependencies, lockfiles, CI workflows, root config or database migrations unless your task names that change"
      );
      expect(text).toContain("`<untrusted ...>` blocks");
      expect(text).toContain("call ask_orchestrator instead of guessing");
      expect(text).toContain(
        "When you say tests pass, name the command you ran"
      );
    }
  });

  test("the harness prompt says what is fetched and names real worker tools", () => {
    expect(workerPrompt).toContain("`origin/handoff/hnd-<n>-*`");
    expect(workerPrompt).toContain("`origin/pr/<n>`");
    expect(workerPrompt).toContain("You cannot fetch yourself.");
    for (const word of snakeWords(workerPrompt)) {
      expect([word, WORKER_TOOL_NAMES.includes(word)]).toEqual([word, true]);
    }
    for (const name of [
      "get_pr_feedback",
      "get_ci_failures",
      "submit_review",
    ]) {
      expect(workerPrompt).toContain(name);
    }
  });
});

describe("seeded roles", () => {
  const instructionsOf = (slug: string): string =>
    DEFAULT_TEAM.roles.find((role) => role.slug === slug)?.instructions ?? "";

  test("the reviewer reviews against the request and posts with submit_review", () => {
    const reviewer = instructionsOf("reviewer");
    expect(reviewer).toContain("against the original request");
    expect(reviewer).toContain("`path:line`");
    expect(reviewer).toContain("submit_review");
    expect(reviewer).toContain("you can't approve on GitHub");
    expect(reviewer).not.toContain("approve only when CI is green");
  });

  test("the builder says which test and command", () => {
    expect(instructionsOf("fixer")).toContain(
      "which test you wrote first and the command you ran"
    );
  });
});

describe("read-only worker prompt", () => {
  const input = {
    branch: "handoff/hnd-7-reviewer",
    instructions: "Review the change.",
    key: "reviewer",
    repoFullName: "acme/shop",
    task: "Review the cart fix.",
    threadKey: "HND-7",
    threadTitle: "Checkout crash",
  };

  test("a read-only role is told it cannot commit or push and to report instead", () => {
    const prompt = buildHarnessPrompt({ ...input, permission: "read-only" });
    expect(prompt).toContain("cannot commit or push");
    expect(prompt).toContain("report_result");
    expect(prompt).toContain("submit_review");
    expect(prompt).not.toContain("commit your work on the work branch");
  });

  test("a writing role keeps the commit rules and never makes empty commits", () => {
    const prompt = buildHarnessPrompt({ ...input, permission: "edit-code" });
    expect(prompt).toContain("commit your work on the work branch");
    expect(prompt).toContain("never create empty commits");
    expect(prompt).not.toContain("cannot commit or push");
  });
});

describe("local folder repositories", () => {
  const input = {
    branch: "handoff/hnd-7-fixer",
    instructions: "Keep the diff small.",
    key: "fixer",
    repoFullName: "local/shop",
    task: "Guard the null cart id.",
    threadKey: "HND-7",
    threadTitle: "Checkout crash",
  };

  test("the worker prompt has no pull requests or CI, and names real tools", () => {
    const prompt = buildHarnessPrompt({ ...input, local: true });
    expect(prompt).toContain("no pull requests and no CI");
    expect(prompt).not.toContain("`origin/pr/<n>`");
    expect(prompt).not.toContain("get_pr_feedback");
    expect(prompt).not.toContain("get_ci_failures");
    expect(prompt).toContain("never create empty commits");
    for (const word of snakeWords(prompt)) {
      expect([word, WORKER_TOOL_NAMES.includes(word)]).toEqual([word, true]);
    }
  });

  test("a plain folder: worked on in place, no git rules", () => {
    const prompt = buildHarnessPrompt({ ...input, local: true, direct: true });
    expect(prompt).toContain("You work directly in the person's folder");
    expect(prompt).toContain("never run `git init`");
    expect(prompt).not.toContain("work branch");
    expect(prompt).not.toContain("get_pr_feedback");
    for (const word of snakeWords(prompt)) {
      expect([word, WORKER_TOOL_NAMES.includes(word)]).toEqual([word, true]);
    }
  });

  test("a role's ask-first list reaches the worker, in its own words", () => {
    const prompt = buildHarnessPrompt({
      ...input,
      local: true,
      askFirst: ["spending money", "  publishing\nthe video "],
    });
    expect(prompt).toContain(
      "Ask me first: before any of these, call request_approval and end your turn"
    );
    expect(prompt).toContain(": spending money; publishing the video.");
    for (const word of snakeWords(prompt)) {
      expect([word, WORKER_TOOL_NAMES.includes(word)]).toEqual([word, true]);
    }
    expect(buildHarnessPrompt({ ...input, askFirst: [] })).not.toContain(
      "Ask me first"
    );
    expect(buildHarnessPrompt({ ...input, askFirst: [" "] })).not.toContain(
      "Ask me first"
    );
    expect(
      buildScratchHarnessPrompt({ ...input, askFirst: ["buying anything"] })
    ).toContain("end your turn: buying anything.");
  });

  test("the ask-first rule stays short", () => {
    expect(askFirstRule(["x"]).length).toBeLessThan(ASK_FIRST_RULE_MAX);
  });

  test("the desktop seed has no PRs or GitHub tool, and asks first about general things", () => {
    for (const role of seedRoles(true)) {
      const text = `${role.purpose} ${role.instructions}`;
      expect([role.slug, text]).not.toEqual([
        role.slug,
        expect.stringMatching(PR_WORDS),
      ]);
      expect(role.permission).not.toBe("open-prs");
      expect(role.integrationIds).not.toContain("github");
      expect(role.askFirst).toEqual([...DEFAULT_ASK_FIRST]);
    }
    expect(seedRoles(false)).toBe(DEFAULT_TEAM.roles);
  });

  test("merge tools follow the repository kinds", () => {
    const names = (kinds: { github: boolean; local: boolean }) =>
      Object.keys(buildMergeTools(ctx, leadBridge, kinds));
    expect(names({ github: true, local: false })).toContain(
      "merge_pull_request"
    );
    expect(names({ github: true, local: false })).not.toContain(
      "merge_local_branch"
    );
    expect(names({ github: false, local: true })).toEqual([
      "merge_local_branch",
    ]);
  });

  test("the orchestrator guidance names only tools that exist", () => {
    for (const word of snakeWords(LOCAL_REPOSITORIES_GUIDANCE)) {
      expect([
        word,
        LEAD_TOOLS.has(word) || NOT_ORCHESTRATOR_TOOLS.has(word),
      ]).toEqual([word, true]);
    }
  });
});

describe("desktop app", () => {
  /** The lead's add_folder tool exists only when HANDOFF_DESKTOP is on. */
  const desktopToolNames = (bridge: never): string[] => {
    const before = process.env.HANDOFF_DESKTOP;
    process.env.HANDOFF_DESKTOP = "1";
    try {
      return Object.keys(buildFolderTools(ctx, bridge));
    } finally {
      if (before === undefined) {
        delete process.env.HANDOFF_DESKTOP;
      } else {
        process.env.HANDOFF_DESKTOP = before;
      }
    }
  };

  test("the lead gets add_folder, a specialist and the cloud don't", () => {
    expect(desktopToolNames(leadBridge)).toEqual(["find_folder", "add_folder"]);
    expect(desktopToolNames(specialistBridge)).toEqual([]);
    const before = process.env.HANDOFF_DESKTOP;
    delete process.env.HANDOFF_DESKTOP;
    expect(Object.keys(buildFolderTools(ctx, leadBridge))).toEqual([]);
    if (before !== undefined) {
      process.env.HANDOFF_DESKTOP = before;
    }
  });

  test("the guidance and add_folder name only tools that exist", () => {
    const desktopLead = new Set([
      ...LEAD_TOOLS,
      ...desktopToolNames(leadBridge),
    ]);
    for (const text of [
      DESKTOP_GUIDANCE,
      ADD_FOLDER_TOOL_DESCRIPTION,
      FIND_FOLDER_TOOL_DESCRIPTION,
    ]) {
      for (const word of snakeWords(text)) {
        expect([
          word,
          desktopLead.has(word) || NOT_ORCHESTRATOR_TOOLS.has(word),
        ]).toEqual([word, true]);
      }
    }
  });

  test("no GitHub, folders with add_folder, small talk gets closed", () => {
    expect(DESKTOP_GUIDANCE).toContain("never tell anyone to connect GitHub");
    expect(DESKTOP_GUIDANCE).toContain("call add_folder");
    expect(DESKTOP_GUIDANCE).toContain("set_status done (no note)");
    expect(DESKTOP_GUIDANCE).toContain("not in a cloud sandbox");
  });

  test("folders are found, never asked for as a path or git", () => {
    expect(DESKTOP_GUIDANCE).toContain("call find_folder");
    expect(DESKTOP_GUIDANCE).toContain("Never ask the person to type a path");
    expect(ADD_FOLDER_TOOL_DESCRIPTION).not.toContain("initGit");
  });
});

describe("desktop role text refresh", () => {
  test("rewords only fields that still equal the cloud default", () => {
    const fixer = DEFAULT_TEAM.roles.find((role) => role.slug === "fixer");
    const desktopFixer = seedRoles(true).find((role) => role.slug === "fixer");
    if (!(fixer && desktopFixer)) {
      throw new Error("the seed has no fixer");
    }
    expect(desktopTextPatch(fixer)).toEqual({
      instructions: desktopFixer.instructions,
    });
    expect(
      desktopTextPatch({
        ...fixer,
        instructions: `${fixer.instructions} Mine.`,
      })
    ).toBeUndefined();
    expect(desktopTextPatch(desktopFixer)).toBeUndefined();
    expect(desktopTextPatch({ ...fixer, slug: "custom" })).toBeUndefined();
  });
});

describe("default roles for a business", () => {
  const OLD_FIXER = {
    slug: "fixer",
    name: "Fixer",
    purpose: "Turns a diagnosis into a minimal, tested fix in your folder.",
    instructions:
      "Keep the diff small and inside the task. Add a failing test first, then make it pass. Run the full test suite before you commit, and say in your report which test you wrote first and the command you ran. Handoff saves your branch in the folder; the orchestrator merges it once a person approves.",
  };

  test("the seed speaks to a business owner and names no coding job", () => {
    const names = DEFAULT_TEAM.roles.map((role) => role.name);
    expect(names).toEqual(["Researcher", "Builder", "Reviewer"]);
    expect(DEFAULT_TEAM.roles.map((role) => role.slug)).toEqual([
      "investigator",
      "fixer",
      "reviewer",
    ]);
    for (const role of DEFAULT_TEAM.roles) {
      expect(role.purpose).not.toMatch(CODING_WORDS);
      expect(role.firstJob?.length ?? 0).toBeGreaterThan(0);
      expect(role.firstJob?.length ?? 0).toBeLessThanOrEqual(60);
    }
  });

  test("an untouched old coding seed moves to the new wording", () => {
    const desktopBuilder = seedRoles(true).find(
      (role) => role.slug === "fixer"
    );
    expect(defaultRoleTextPatch(OLD_FIXER, true)).toEqual({
      name: "Builder",
      purpose: desktopBuilder?.purpose,
      instructions: desktopBuilder?.instructions,
      firstJob: desktopBuilder?.firstJob,
    });
  });

  test("a person's name, words and first job are theirs", () => {
    expect(
      defaultRoleTextPatch({ ...OLD_FIXER, name: "Max" }, true)
    ).not.toHaveProperty("name");
    expect(
      defaultRoleTextPatch({ ...OLD_FIXER, firstJob: "Mine" }, true)
    ).not.toHaveProperty("firstJob");
    expect(
      defaultRoleTextPatch(
        { ...OLD_FIXER, instructions: `${OLD_FIXER.instructions} Also X.` },
        true
      )
    ).toBeUndefined();
    const current = seedRoles(true).find((role) => role.slug === "fixer");
    if (!current) {
      throw new Error("no fixer");
    }
    expect(defaultRoleTextPatch(current, true)).toBeUndefined();
  });
});

describe("agent file rules", () => {
  test("name only tools that exist", () => {
    const texts = [
      SELF_UPDATE_RULE,
      WORKER_SELF_UPDATE_RULE,
      ...Object.values(FILE_TOOL_DESCRIPTIONS),
    ];
    for (const text of texts) {
      for (const word of snakeWords(text)) {
        expect([
          word,
          LEAD_TOOLS.has(word) || NOT_ORCHESTRATOR_TOOLS.has(word),
        ]).toEqual([word, true]);
      }
    }
  });
});

const ASKS_TO_PASTE_CODE =
  /\b(?:paste|send|share|give)\b[^.]{0,40}\b(?:sign-in |authori[sz]ation )?code\b(?![^.]{0,40}\bnever\b)/iu;

describe("sign-ins never go through the chat", () => {
  test("the desktop lead points to Reconnect and never asks for codes", () => {
    expect(DESKTOP_GUIDANCE).toContain("Reconnect button");
    expect(DESKTOP_GUIDANCE).toContain(
      "Never ask anyone to paste a sign-in or authorization code"
    );
    for (const line of DESKTOP_GUIDANCE.split("\n")) {
      if (line.includes("Never ask anyone to paste")) {
        continue;
      }
      expect(line).not.toMatch(ASKS_TO_PASTE_CODE);
    }
  });

  test("a blocked Google run says to reconnect, with no code to paste", () => {
    const message = reconnectMessage("antigravity");
    expect(message).toBe(
      "Google sign-in needed. Reconnect Google in Settings > AI accounts, then continue."
    );
    expect(message).not.toMatch(ASKS_TO_PASTE_CODE);
    expect(SIGN_IN_WAKE_NOTE).toContain("Reconnect button");
    expect(
      withoutSignInLinks(
        "visit https://accounts.google.com/o/oauth2/auth?x=1 then"
      )
    ).toBe("visit [sign-in link removed: reconnect in Handoff] then");
  });
});
