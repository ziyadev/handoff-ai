import { z } from "zod";
import { internal } from "../_generated/api";
import type { FileActor } from "../agentFiles";
import {
  FILE_TOOL_DESCRIPTIONS,
  fileToolSchemas,
  findSkillsText,
  installSkill,
  MEMORY_TOOL_DESCRIPTIONS,
  memoryToolSchemas,
} from "../agentFileToolKit";
import {
  reportSaysFields,
  SERVICE_MAX,
  SETUP_ACCOUNTS,
  saysProblem,
  toSays,
} from "../agentSays";
import { approvalAskFields } from "../approvalAsk";
import type { ArtifactToolName } from "../artifactCalls";
import { artifactCalls } from "../artifactCalls";
import {
  ARTIFACT_TOOL_DESCRIPTIONS,
  artifactToolSchemas,
} from "../artifactToolKit";
import { NOTIFY_BODY_MAX, NOTIFY_TITLE_MAX } from "../desktopNotifyModel";
import { workerFeedbackText } from "../prFeedback";
import {
  FINDING_DETAIL_MAX,
  FINDING_REF_MAX,
  FINDING_TITLE_MAX,
  PROGRESS_TEXT_MAX,
  QUESTION_MAX,
  REPORT_FACT_LABEL_MAX,
  REPORT_FACT_VALUE_MAX,
  REPORT_FACTS_MAX,
  REPORT_FINDINGS_MAX,
  REPORT_SUMMARY_MAX,
} from "../workerReportModel";
import { parseToolInput } from "./define";
import type { AnyHandoffTool, ToolInput } from "./types";

// Worker-only tools (docs/handoff-mcp-design.md section 5): a harness run
// reaches them through the "handoff" MCP server workerMcp.ts adds to every
// run, with a session token (apiTokens.ts) that only works for its own live
// session. They're not workspace changes: no preview, approval or team
// write limit, and they don't appear in the orchestrator's or a member's
// tool list (surface "worker" only). Kept out of HANDOFF_TOOLS (the design
// doc's table); `toolByName` still resolves them.

const reportInput = z.object({
  status: z
    .enum(["done", "blocked", "needs_input"])
    .describe(
      "done = finished the task; blocked = can't finish (say why); needs_input = waiting on an answer."
    ),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(
      REPORT_SUMMARY_MAX,
      `summary must be at most ${REPORT_SUMMARY_MAX} characters: rewrite it as one or two shorter sentences that lead with the result, then call report_result again.`
    )
    .describe(
      `<= ${REPORT_SUMMARY_MAX} chars, plain text, leads with the result (what you found, fixed or concluded), then anything left. Code identifiers in backticks.`
    ),
  facts: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(REPORT_FACT_LABEL_MAX),
        value: z.string().trim().min(1).max(REPORT_FACT_VALUE_MAX),
      })
    )
    .max(REPORT_FACTS_MAX)
    .optional()
    .describe('A few key facts, e.g. {label: "Root cause", value: "..."}.'),
  findings: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(FINDING_TITLE_MAX),
        severity: z.enum(["critical", "high", "medium", "low", "info"]),
        detail: z.string().max(FINDING_DETAIL_MAX).optional(),
        ref: z
          .string()
          .max(FINDING_REF_MAX)
          .optional()
          .describe('File:line, URL or check name, e.g. "src/api.ts:42".'),
      })
    )
    .max(REPORT_FINDINGS_MAX)
    .optional()
    .describe("Concrete findings (reviews, investigations); omit otherwise."),
  ...reportSaysFields,
});

const progressInput = z.object({
  text: z
    .string()
    .trim()
    .min(1)
    .max(PROGRESS_TEXT_MAX * 2)
    .describe(
      `What you're doing now, <= ${PROGRESS_TEXT_MAX} chars ("Running the test suite").`
    ),
});

const askInput = z.object({
  question: z
    .string()
    .trim()
    .min(1)
    .max(QUESTION_MAX)
    .describe("One clear question the orchestrator can answer."),
  kind: z
    .enum(["question", "setup-problem"])
    .describe(
      "setup-problem = a sign-in, an account or a missing tool blocks you; question = anything else."
    ),
  service: z
    .string()
    .trim()
    .min(1)
    .max(SERVICE_MAX)
    .optional()
    .describe('setup-problem only: the service, e.g. "Google", "ffmpeg".'),
  account: z
    .enum(SETUP_ACCOUNTS)
    .optional()
    .describe(
      "setup-problem only: handoff-ai-login (your own AI sign-in), third-party (the person's account on another service) or tool (a missing tool or a limit)."
    ),
});

export const notifyInput = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(NOTIFY_TITLE_MAX)
    .describe('Short headline, e.g. "Long test run finished".'),
  body: z
    .string()
    .trim()
    .min(1)
    .max(NOTIFY_BODY_MAX)
    .describe("One or two sentences: what happened and what you need."),
});

const REVIEW_COMMENTS_MAX = 20;

const submitReviewInput = z.object({
  summary: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .describe("The review's overall verdict and main points."),
  comments: z
    .array(
      z.object({
        path: z.string().trim().min(1).max(500),
        line: z.number().int().min(1),
        body: z.string().trim().min(1).max(2000),
      })
    )
    .max(REVIEW_COMMENTS_MAX)
    .optional()
    .describe(
      `Inline comments on the PR's diff (file path and line on the new side), at most ${REVIEW_COMMENTS_MAX}.`
    ),
});

const noInput = z.object({});

const workerTool = <I extends ToolInput>(spec: {
  description: string;
  handler: AnyHandoffTool["handler"];
  input: I;
  kind?: "read" | "write";
  name: string;
  title: string;
}): AnyHandoffTool => ({
  name: spec.name,
  area: "worker",
  title: spec.title,
  description: spec.description,
  input: spec.input,
  kind: spec.kind ?? "write",
  annotations: {
    readOnlyHint: spec.kind === "read",
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  surfaces: ["worker"],
  capability: "member",
  approval: "none",
  backs: [],
  impl: {},
  handler: spec.handler,
});

export const reportResult: AnyHandoffTool = workerTool({
  name: "report_result",
  title: "Report the turn's result",
  description:
    "Call once at the end of every turn: status, a one-sentence summary that leads with the result, a few facts. Then end your turn.",
  input: reportInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(reportResult, raw) as z.output<
      typeof reportInput
    >;
    const problem = saysProblem(input);
    if (problem) {
      throw new Error(`report_result: ${problem}`);
    }
    return await ctx.runMutation(internal.workerReports.recordReport, {
      actor,
      status: input.status,
      summary: input.summary,
      facts: input.facts ?? [],
      findings: input.findings ?? [],
      says: toSays(input),
    });
  },
});

export const postProgress: AnyHandoffTool = workerTool({
  name: "post_progress",
  title: "Show what you're doing",
  description:
    "Update your one-line live status for the team during a long task (at most once every 10 s). Not a summary.",
  input: progressInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(postProgress, raw) as z.output<
      typeof progressInput
    >;
    return await ctx.runMutation(internal.workerReports.postProgress, {
      actor,
      text: input.text,
    });
  },
});

export const askOrchestrator: AnyHandoffTool = workerTool({
  name: "ask_orchestrator",
  title: "Ask the orchestrator",
  description:
    "Ask the orchestrator that gave you this task a question you can't answer from the code. Then end your turn with report_result needs_input.",
  input: askInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(askOrchestrator, raw) as z.output<
      typeof askInput
    >;
    const problem = saysProblem({ ...input, forPerson: input.question });
    if (problem) {
      throw new Error(`ask_orchestrator: ${problem}`);
    }
    return await ctx.runMutation(internal.workerReports.askOrchestrator, {
      actor,
      question: input.question,
      ...(input.kind === "setup-problem"
        ? { says: toSays({ ...input, forPerson: input.question }) }
        : {}),
    });
  },
});

const stepInput = z.object(approvalAskFields);

export const requestStepApproval: AnyHandoffTool = workerTool({
  name: "request_approval",
  title: "Ask a person before a step",
  description:
    "Before anything on your Ask me first list, say what you're about to do. A person answers; their answer is your next message. Then end your turn with report_result needs_input.",
  input: stepInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(requestStepApproval, raw) as z.output<
      typeof stepInput
    >;
    return await ctx.runMutation(internal.workerReports.requestStepApproval, {
      actor,
      aboutTo: input.about_to,
      changes: input.changes ?? "",
      canUndo: input.can_undo,
      ...(input.ask_first ? { askFirst: input.ask_first } : {}),
    });
  },
});

export const notifyUser: AnyHandoffTool = workerTool({
  name: "notify_user",
  title: "Notify the person on this computer",
  description:
    "Send the people on this thread a desktop notification (Windows, macOS, Linux) that opens the thread when clicked. Shown only while Handoff is in the background, at most one per thread per minute. Use it only when a person's attention is really needed now or a long job they are waiting on finished. Never for routine progress, a plain answer or anything FYI; for a question use ask_orchestrator.",
  input: notifyInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(notifyUser, raw) as z.output<
      typeof notifyInput
    >;
    if (actor.kind !== "worker") {
      throw new Error("Only a worker session can do that.");
    }
    const result = await ctx.runMutation(
      internal.desktopNotify.notifyFromAgent,
      { threadId: actor.threadId, title: input.title, body: input.body }
    );
    if (!result.ok) {
      throw new Error(result.message);
    }
    return result.message;
  },
});

const NO_CI_FAILURES = "No CI failure detail recorded yet.";

const workerActorOf = (actor: Parameters<AnyHandoffTool["handler"]>[1]) => {
  if (actor.kind !== "worker") {
    throw new Error("Only a worker session can do that.");
  }
  return actor;
};

export const getPrFeedback: AnyHandoffTool = workerTool({
  name: "get_pr_feedback",
  title: "Read PR review feedback",
  description:
    "Read the review comments people left on your pull request (or the one you review), with full text. Call it when told review feedback arrived, then address every point.",
  input: noInput,
  kind: "read",
  handler: async (ctx, actor) => {
    const result = await ctx.runQuery(internal.prFeedback.sessionFeedback, {
      actor,
    });
    return workerFeedbackText(result);
  },
});

export const getCiFailures: AnyHandoffTool = workerTool({
  name: "get_ci_failures",
  title: "Read CI failure details",
  description:
    "Read why CI failed on your branch: failed check summaries and log tails. Call it before fixing a red check.",
  input: noInput,
  kind: "read",
  handler: async (ctx, actor) => {
    const failures = await ctx.runAction(
      internal.githubChecks.failuresForSession,
      { sessionId: workerActorOf(actor).sessionId }
    );
    return failures.length === 0 ? NO_CI_FAILURES : failures;
  },
});

export const submitReview: AnyHandoffTool = workerTool({
  name: "submit_review",
  title: "Post a review on the PR",
  description:
    "Post your review of the pull request on GitHub: a summary and inline comments (as a comment review; it can't approve or request changes). Call it once, then report_result.",
  input: submitReviewInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(submitReview, raw) as z.output<
      typeof submitReviewInput
    >;
    return await ctx.runMutation(internal.prFeedback.submitReview, {
      actor,
      summary: input.summary,
      comments: input.comments ?? [],
    });
  },
});

// ---- The worker's own files (agentFiles.ts) -------------------------------------------

const fileActorOf = (
  actor: Parameters<AnyHandoffTool["handler"]>[1]
): FileActor => {
  const worker = workerActorOf(actor);
  return {
    kind: "worker",
    threadId: worker.threadId,
    sessionId: worker.sessionId,
    agentKey: worker.agentKey,
  };
};

const OWN_ONLY =
  " Your files are stored in Handoff, not on disk: never write notes, playbooks or memory into the project folder.";

const readFileInput = fileToolSchemas.read_agent_file.omit({ agent: true });
const writeFileInput = fileToolSchemas.write_agent_file.omit({ agent: true });
const editFileInput = fileToolSchemas.edit_agent_file.omit({ agent: true });
const deleteFileInput = fileToolSchemas.delete_agent_file.omit({ agent: true });
const installInput = fileToolSchemas.install_skill.omit({ agent: true });
const findInput = fileToolSchemas.find_skills;

const changed = (result: { note: string }): string => result.note;

export const readAgentFile: AnyHandoffTool = workerTool({
  name: "read_agent_file",
  title: "Read one of your own files",
  description: FILE_TOOL_DESCRIPTIONS.read_agent_file,
  input: readFileInput,
  kind: "read",
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(readAgentFile, raw) as z.output<
      typeof readFileInput
    >;
    return await ctx.runQuery(internal.agentFiles.readForAgent, {
      actor: fileActorOf(actor),
      ...(input.path ? { path: input.path } : {}),
    });
  },
});

export const writeAgentFile: AnyHandoffTool = workerTool({
  name: "write_agent_file",
  title: "Write one of your own files",
  description: FILE_TOOL_DESCRIPTIONS.write_agent_file + OWN_ONLY,
  input: writeFileInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(writeAgentFile, raw) as z.output<
      typeof writeFileInput
    >;
    return changed(
      await ctx.runMutation(internal.agentFiles.writeForAgent, {
        actor: fileActorOf(actor),
        path: input.path,
        content: input.content,
        reason: input.reason,
      })
    );
  },
});

export const editAgentFile: AnyHandoffTool = workerTool({
  name: "edit_agent_file",
  title: "Edit one of your own files",
  description: FILE_TOOL_DESCRIPTIONS.edit_agent_file,
  input: editFileInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(editAgentFile, raw) as z.output<
      typeof editFileInput
    >;
    return changed(
      await ctx.runMutation(internal.agentFiles.editForAgent, {
        actor: fileActorOf(actor),
        path: input.path,
        find: input.find,
        replace: input.replace,
        reason: input.reason,
      })
    );
  },
});

export const deleteAgentFile: AnyHandoffTool = workerTool({
  name: "delete_agent_file",
  title: "Delete one of your own files",
  description: FILE_TOOL_DESCRIPTIONS.delete_agent_file,
  input: deleteFileInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(deleteAgentFile, raw) as z.output<
      typeof deleteFileInput
    >;
    return changed(
      await ctx.runMutation(internal.agentFiles.deleteForAgent, {
        actor: fileActorOf(actor),
        path: input.path,
        reason: input.reason,
      })
    );
  },
});

export const findSkills: AnyHandoffTool = workerTool({
  name: "find_skills",
  title: "Find skills",
  description: FILE_TOOL_DESCRIPTIONS.find_skills,
  input: findInput,
  kind: "read",
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(findSkills, raw) as z.output<typeof findInput>;
    return await findSkillsText(ctx, fileActorOf(actor), input.query);
  },
});

export const installSkillTool: AnyHandoffTool = workerTool({
  name: "install_skill",
  title: "Install a skill on yourself",
  description: FILE_TOOL_DESCRIPTIONS.install_skill,
  input: installInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(installSkillTool, raw) as z.output<
      typeof installInput
    >;
    return changed(
      await installSkill(ctx, {
        actor: fileActorOf(actor),
        skill: input.skill,
        reason: input.reason,
      })
    );
  },
});

// ---- What the worker remembers (agentMemories.ts) --------------------------------------

const rememberInput = memoryToolSchemas.remember;
const forgetInput = memoryToolSchemas.forget;

export const rememberTool: AnyHandoffTool = workerTool({
  name: "remember",
  title: "Remember a fact or preference",
  description: MEMORY_TOOL_DESCRIPTIONS.remember,
  input: rememberInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(rememberTool, raw) as z.output<
      typeof rememberInput
    >;
    return changed(
      await ctx.runMutation(internal.agentMemories.rememberForAgent, {
        actor: fileActorOf(actor),
        text: input.text,
        ...(input.shared === undefined ? {} : { shared: input.shared }),
        ...(input.replaces ? { replaces: input.replaces } : {}),
      })
    );
  },
});

export const forgetTool: AnyHandoffTool = workerTool({
  name: "forget",
  title: "Forget something you remember",
  description: MEMORY_TOOL_DESCRIPTIONS.forget,
  input: forgetInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(forgetTool, raw) as z.output<
      typeof forgetInput
    >;
    return changed(
      await ctx.runMutation(internal.agentMemories.forgetForAgent, {
        actor: fileActorOf(actor),
        memory: input.memory,
      })
    );
  },
});

// ---- Artifacts and UI blocks (artifactTools.ts) -------------------------------------

const artifactActorOf = (actor: Parameters<AnyHandoffTool["handler"]>[1]) => {
  const worker = workerActorOf(actor);
  return { threadId: worker.threadId, authorKey: worker.agentKey };
};

const artifactTool = <Name extends ArtifactToolName>(
  name: Name,
  title: string,
  kind: "read" | "write"
): AnyHandoffTool => {
  const self: AnyHandoffTool = workerTool({
    name,
    title,
    description: ARTIFACT_TOOL_DESCRIPTIONS[name],
    input: artifactToolSchemas[name],
    kind,
    handler: async (ctx, actor, raw) => {
      const input = parseToolInput(self, raw);
      const calls = artifactCalls(ctx, artifactActorOf(actor));
      return await (calls[name] as (value: unknown) => Promise<unknown>)(input);
    },
  });
  return self;
};

export const createArtifactTool = artifactTool(
  "create_artifact",
  "Make a document, table, images, page, file or form",
  "write"
);
export const updateArtifactTool = artifactTool(
  "update_artifact",
  "Change an artifact (a new version)",
  "write"
);
export const readArtifactTool = artifactTool(
  "read_artifact",
  "Read an artifact",
  "read"
);
export const queryArtifactRowsTool = artifactTool(
  "query_artifact_rows",
  "Read a form's entries",
  "read"
);
export const createAppTool = artifactTool(
  "create_app",
  "Build an app (records, pages, forms, charts)",
  "write"
);
export const listAppTemplatesTool = artifactTool(
  "list_app_templates",
  "List app templates to start from",
  "read"
);
export const updateAppTool = artifactTool(
  "update_app",
  "Change or redesign an app (a new version)",
  "write"
);
export const writeAppRecordsTool = artifactTool(
  "write_app_records",
  "Add, change or remove an app's records",
  "write"
);
export const showUiTool = artifactTool(
  "show_ui",
  "Show buttons or a summary under your update",
  "write"
);
export const listDatabasesTool = artifactTool(
  "list_databases",
  "List the databases connected for apps",
  "read"
);
export const readDatabaseSchemaTool = artifactTool(
  "read_database_schema",
  "Read a connected database's tables",
  "read"
);
export const queryDatabaseTool = artifactTool(
  "query_database",
  "Try a read-only query on a connected database",
  "read"
);

export const WORKER_TOOLS: readonly AnyHandoffTool[] = [
  reportResult,
  postProgress,
  askOrchestrator,
  requestStepApproval,
  getPrFeedback,
  getCiFailures,
  submitReview,
  notifyUser,
  readAgentFile,
  writeAgentFile,
  editAgentFile,
  deleteAgentFile,
  findSkills,
  installSkillTool,
  rememberTool,
  forgetTool,
  createArtifactTool,
  updateArtifactTool,
  readArtifactTool,
  queryArtifactRowsTool,
  createAppTool,
  listAppTemplatesTool,
  updateAppTool,
  writeAppRecordsTool,
  showUiTool,
  listDatabasesTool,
  readDatabaseSchemaTool,
  queryDatabaseTool,
];

export const WORKER_TOOL_NAMES = WORKER_TOOLS.map((tool) => tool.name);
