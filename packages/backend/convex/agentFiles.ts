import type { Infer } from "convex/values";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type {
  AgentPath,
  ChangeOp,
  ChangeUndo,
  FileView,
  NoteFile,
} from "./agentFileModel";
import {
  AGENT_FILE,
  CUSTOM_SKILL_OWNER,
  changeText,
  changeViewValidator,
  fileViewValidator,
  HISTORY_MAX,
  isCustomSkillId,
  lineText,
  MEMORY_FILE,
  NOTE_FILE_MAX,
  NOTE_FILES,
  ownerKindValidator,
  PATH_HELP,
  parseAgentPath,
  patchText,
  pathText,
  REASON_MAX,
  SKILL_FILE,
  SKILL_TEXT_MAX,
} from "./agentFileModel";
import type { PromptMemory } from "./agentMemoryModel";
import { promptMemories, undoMemoryChange } from "./agentMemoryStore";
import { updateRole } from "./agentRoles";
import { actingOrchestratorId } from "./orchestratorMemory";
import { updateOrchestrator } from "./orchestrators";
import {
  isSkillId,
  MAX_PACKAGES,
  MAX_SKILLS_PER_TARGET,
  parseSkillMeta,
  skillFileValidator,
} from "./skillModel";
import type { SkillDownloadFields } from "./skills";
import { downloadSkill, ensurePackage, packageOf } from "./skills";
import { deletePackage, installsOfTarget, packageFiles } from "./skillTables";
import type { TeamActor } from "./teamAccess";
import { requireTeamWriter, teamReader } from "./teamAccess";
import { activeRoles, requireOwned, teamError } from "./teamModel";
import { insertActivity } from "./threadCore";
import { isTerminalSession } from "./threadModel";

// An agent's brain as files (agentFileModel.ts). Agents change their own
// files through the orchestrator tools (agentFileTools.ts) and the worker
// MCP tools (handoffTools/worker.ts); people through the Brain tab. Each
// change is applied, stored with before/after and undo, and (for agents)
// folded into the turn's "updated AGENT.md · added skill x" thread line.
// Scope: an orchestrator edits its own files and its own team's agent
// roles'; an agent role (a worker, or a role a chat talks to) only its own.
// People need `agent:manage`.

const WORKER_LINE_REUSE_MS = 30 * 60_000;
const SEARCH_RESULTS_MAX = 10;
const DESCRIPTION_MAX = 1024;

// ---- Who and what ---------------------------------------------------------------------

export const fileActorValidator = v.union(
  v.object({
    kind: v.literal("orchestrator"),
    threadId: v.id("threads"),
    /** A specialist's key; absent = the thread's lead. */
    agentKey: v.optional(v.string()),
    /** The participant key the thread line is by. */
    actorKey: v.string(),
  }),
  v.object({
    kind: v.literal("worker"),
    threadId: v.id("threads"),
    sessionId: v.id("sessions"),
    agentKey: v.string(),
  })
);
export type FileActor = Infer<typeof fileActorValidator>;

export type Owner =
  | { doc: Doc<"orchestrators">; kind: "orchestrator" }
  | { doc: Doc<"agentRoles">; kind: "role" };

/** Who is changing files: an agent in a thread, or a person. */
export interface Editor {
  actorKey: string;
  actorName: string;
  /** An orchestrator: may edit its team's roles. A person: anyone. */
  canEditTeam: boolean;
  organizationId: string;
  /** The agent itself (absent for a person). */
  self?: Owner;
  sessionId?: Id<"sessions">;
  /** The team an agent belongs to (its own orchestrator or its role's). */
  team?: Doc<"orchestrators">;
  thread?: Doc<"threads">;
  /** The turn's thread line so far (orchestrators). */
  turnActivityId?: Id<"threadActivities">;
  /** `updatedBy` on rows it writes. */
  userId: string;
}

const resultValidator = v.object({
  note: v.string(),
  activityId: v.union(v.id("threadActivities"), v.null()),
});
type Result = Infer<typeof resultValidator>;

const refuse = (message: string): never => {
  throw teamError("invalid", message);
};

const requireTeamDoc = async (
  ctx: QueryCtx,
  id: Id<"orchestrators">,
  organizationId: string
): Promise<Doc<"orchestrators">> => {
  const doc = await ctx.db.get("orchestrators", id);
  if (!doc || doc.organizationId !== organizationId || doc.archivedAt) {
    throw teamError("not_found", "Your orchestrator is gone.");
  }
  return doc;
};

const roleEditor = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  role: Doc<"agentRoles">,
  actorKey: string,
  sessionId?: Id<"sessions">
): Promise<Editor> => ({
  actorKey,
  actorName: role.name,
  canEditTeam: false,
  organizationId: thread.organizationId,
  self: { kind: "role", doc: role },
  ...(sessionId ? { sessionId } : {}),
  team: await requireTeamDoc(ctx, role.orchestratorId, thread.organizationId),
  thread,
  userId: `agent:${actorKey}`,
});

const liveRole = async (
  ctx: QueryCtx,
  thread: Doc<"threads">,
  roleId: Id<"agentRoles">
): Promise<Doc<"agentRoles"> | null> => {
  const role = await ctx.db.get("agentRoles", roleId);
  return role &&
    !role.archivedAt &&
    role.organizationId === thread.organizationId
    ? role
    : null;
};

/** The agent taking a turn or running a session (refused when it's gone). */
export const agentEditor = async (
  ctx: QueryCtx,
  actor: FileActor,
  turnActivityId?: Id<"threadActivities">
): Promise<Editor> => {
  const thread = await ctx.db.get("threads", actor.threadId);
  if (!thread) {
    throw teamError("not_found", "Thread not found.");
  }
  if (actor.kind === "worker") {
    const session = await ctx.db.get("sessions", actor.sessionId);
    if (
      !session ||
      session.threadId !== actor.threadId ||
      session.agentKey !== actor.agentKey ||
      isTerminalSession(session.state)
    ) {
      throw teamError("not_found", "This session isn't running.");
    }
    const role = await liveRole(ctx, thread, session.roleId);
    if (!role) {
      throw teamError("not_found", "Your agent role is gone.");
    }
    return await roleEditor(ctx, thread, role, actor.agentKey, session._id);
  }
  // A chat talking to an agent role: the role is the one being told.
  const personaId =
    actor.agentKey === undefined && thread.kind === "chat"
      ? thread.chatRoleId
      : undefined;
  const persona = personaId ? await liveRole(ctx, thread, personaId) : null;
  if (persona) {
    return {
      ...(await roleEditor(ctx, thread, persona, actor.actorKey)),
      ...(turnActivityId ? { turnActivityId } : {}),
    };
  }
  const orchestratorId = await actingOrchestratorId(ctx, {
    kind: "orchestrator",
    threadId: actor.threadId,
    ...(actor.agentKey === undefined ? {} : { agentKey: actor.agentKey }),
  });
  if (!orchestratorId) {
    throw teamError("not_found", "No orchestrator on this thread.");
  }
  const team = await requireTeamDoc(ctx, orchestratorId, thread.organizationId);
  return {
    actorKey: actor.actorKey,
    actorName: team.name,
    canEditTeam: true,
    organizationId: thread.organizationId,
    self: { kind: "orchestrator", doc: team },
    team,
    thread,
    ...(turnActivityId ? { turnActivityId } : {}),
    userId: `agent:${actor.actorKey}`,
  };
};

const NAME_SPACES = /[\s_]+/gu;
const LEADING_AT = /^@+/u;
const looseName = (value: string): string =>
  value.trim().replace(LEADING_AT, "").toLowerCase().replace(NAME_SPACES, "-");

const sameOwner = (a: Owner | undefined, b: Owner): boolean =>
  a !== undefined && a.kind === b.kind && a.doc._id === b.doc._id;

/** The agent an agent names: itself (none given) or one of its team's roles. */
const ownerFor = async (
  ctx: QueryCtx,
  editor: Editor,
  agent: string | undefined
): Promise<Owner> => {
  const { self } = editor;
  if (!self) {
    throw teamError("invalid", "Name the agent.");
  }
  if (agent === undefined || agent.trim() === "") {
    return self;
  }
  const wanted = looseName(agent);
  if (
    wanted === looseName(self.doc.slug) ||
    wanted === looseName(self.doc.name) ||
    wanted === looseName(editor.actorKey)
  ) {
    return self;
  }
  if (!(editor.canEditTeam && editor.team)) {
    return refuse("You can only change your own files.");
  }
  const teamId = editor.team._id;
  const roles = (await activeRoles(ctx, editor.organizationId)).filter(
    (item) => item.orchestratorId === teamId
  );
  const role = roles.find(
    (item) => looseName(item.slug) === wanted || looseName(item.name) === wanted
  );
  if (!role) {
    const names = roles.map((item) => item.slug).join(", ") || "none";
    return refuse(
      `"${agent}" isn't on your team. You can change only your own agents: ${names}.`
    );
  }
  return { kind: "role", doc: role };
};

const teamIdOf = (owner: Owner): Id<"orchestrators"> =>
  owner.kind === "orchestrator" ? owner.doc._id : owner.doc.orchestratorId;

const teamActorOf = (editor: Editor): TeamActor => ({
  organizationId: editor.organizationId,
  userId: editor.userId,
});

const pathOf = (raw: string): AgentPath =>
  parseAgentPath(raw) ??
  refuse(`"${raw}" isn't one of your files. ${PATH_HELP}`);

// ---- Reading -------------------------------------------------------------------------

const noteRow = async (
  ctx: QueryCtx,
  owner: Owner,
  file: NoteFile
): Promise<Doc<"agentFiles"> | null> =>
  await ctx.db
    .query("agentFiles")
    .withIndex("by_ownerId_and_path", (q) =>
      q.eq("ownerId", owner.doc._id).eq("path", file)
    )
    .first();

const agentText = (owner: Owner): string =>
  owner.kind === "orchestrator" ? owner.doc.charter : owner.doc.instructions;

const skillTargetOf = (owner: Owner) =>
  owner.kind === "role"
    ? { kind: "role" as const, id: owner.doc._id }
    : { kind: "orchestrator" as const, id: owner.doc._id };

/** The owner's installed skills. */
const ownerSkills = async (
  ctx: QueryCtx,
  owner: Owner
): Promise<Doc<"skillPackages">[]> => {
  const installs = await installsOfTarget(ctx, skillTargetOf(owner));
  const packages = await Promise.all(
    installs.map((row) => ctx.db.get("skillPackages", row.packageId))
  );
  return packages
    .filter((pkg): pkg is Doc<"skillPackages"> => pkg !== null)
    .sort((a, b) => a.dirName.localeCompare(b.dirName));
};

const ownerSkill = async (
  ctx: QueryCtx,
  owner: Owner,
  skill: string
): Promise<Doc<"skillPackages"> | null> =>
  (await ownerSkills(ctx, owner)).find((pkg) => pkg.dirName === skill) ?? null;

/** Every file of an agent, with contents (the Brain tab, read_agent_file). */
export const filesOf = async (
  ctx: QueryCtx,
  owner: Owner
): Promise<FileView[]> => {
  const notes = await Promise.all(
    NOTE_FILES.map(async (file) => ({
      path: file,
      content: (await noteRow(ctx, owner, file))?.content ?? "",
      editable: true,
      source: null,
      description: null,
    }))
  );
  const skills = await ownerSkills(ctx, owner);
  const skillFiles = await Promise.all(
    skills.map(async (pkg) => {
      const custom = isCustomSkillId(pkg.skillId);
      const files = await packageFiles(ctx, pkg._id);
      return files.map((file) => ({
        path: `skills/${pkg.dirName}/${file.path}`,
        content: file.contents,
        editable: custom,
        source: custom ? null : pkg.skillId,
        description: file.path === SKILL_FILE ? pkg.description : null,
      }));
    })
  );
  return [
    {
      path: AGENT_FILE,
      content: agentText(owner),
      editable: true,
      source: null,
      description: null,
    },
    ...notes,
    ...skillFiles.flat(),
  ];
};

/** MEMORY.md and USER.md of an agent, for its prompt ("" when empty). */
export const noteFilesOf = async (
  ctx: QueryCtx,
  owner: Owner
): Promise<{ memory: string; user: string }> => {
  const [memory, user] = await Promise.all([
    noteRow(ctx, owner, "MEMORY.md"),
    noteRow(ctx, owner, "USER.md"),
  ]);
  return { memory: memory?.content ?? "", user: user?.content ?? "" };
};

/** The files a turn's prompt carries (orchestratorContext.load). */
export const brainOf = async (
  ctx: QueryCtx,
  owner: Owner
): Promise<{
  agent: string;
  memory: string;
  remembered: PromptMemory[];
  skills: { description: string; name: string }[];
  user: string;
}> => {
  const [notes, skills, remembered] = await Promise.all([
    noteFilesOf(ctx, owner),
    ownerSkills(ctx, owner),
    promptMemories(ctx, owner),
  ]);
  return {
    agent: agentText(owner),
    ...notes,
    remembered,
    skills: skills.map((pkg) => ({
      name: pkg.dirName,
      description: pkg.description,
    })),
  };
};

/** A role's MEMORY.md / USER.md and what it remembers (the worker prompt). */
export const roleNoteFiles = async (
  ctx: QueryCtx,
  role: Doc<"agentRoles">
): Promise<{ memory: string; remembered: PromptMemory[]; user: string }> => {
  const owner: Owner = { kind: "role", doc: role };
  const [notes, remembered] = await Promise.all([
    noteFilesOf(ctx, owner),
    promptMemories(ctx, owner),
  ]);
  return { ...notes, remembered };
};

/**
 * Appends one line to an orchestrator's MEMORY.md (the migration from
 * memory entries); false when it doesn't fit.
 */
export const appendMemoryLine = async (
  ctx: MutationCtx,
  orchestrator: Doc<"orchestrators">,
  line: string
): Promise<boolean> => {
  const owner: Owner = { kind: "orchestrator", doc: orchestrator };
  const current = (await noteRow(ctx, owner, MEMORY_FILE))?.content ?? "";
  const next = current.trim() ? `${current.trim()}\n${line}` : line;
  if (next.length > NOTE_FILE_MAX) {
    return false;
  }
  await writeNote(
    ctx,
    { organizationId: orchestrator.organizationId, userId: "migration" },
    owner,
    MEMORY_FILE,
    next
  );
  return true;
};

// ---- History and the thread line -------------------------------------------------

const activityRows = async (
  ctx: QueryCtx,
  activityId: Id<"threadActivities">
): Promise<Doc<"agentFileChanges">[]> =>
  await ctx.db
    .query("agentFileChanges")
    .withIndex("by_activityId", (q) => q.eq("activityId", activityId))
    .take(HISTORY_MAX);

/** Rewrites a thread line from its changes ("(undone)" once all are). */
const refreshLine = async (
  ctx: MutationCtx,
  activityId: Id<"threadActivities">
): Promise<void> => {
  const activity = await ctx.db.get("threadActivities", activityId);
  if (activity?.type !== "event") {
    return;
  }
  const rows = await activityRows(ctx, activityId);
  const live = rows.filter((row) => row.undoneAt === undefined);
  // A memory line ("Remembered: …") is its own change's label.
  const labelOf = (changes: typeof rows) =>
    activity.kind === "memory"
      ? changes.map((row) => row.label).join(" · ")
      : lineText(changes);
  const text = live.length > 0 ? labelOf(live) : `${labelOf(rows)} (undone)`;
  if (text !== activity.text) {
    await ctx.db.patch("threadActivities", activityId, { text });
  }
};

/** The line a change joins: the turn's, a worker's recent one, else a new one. */
const lineFor = async (
  ctx: MutationCtx,
  editor: Editor,
  thread: Doc<"threads">
): Promise<Id<"threadActivities">> => {
  if (editor.turnActivityId) {
    const existing = await ctx.db.get(
      "threadActivities",
      editor.turnActivityId
    );
    if (existing?.threadId === thread._id) {
      return editor.turnActivityId;
    }
  }
  if (editor.sessionId) {
    const { sessionId } = editor;
    const last = await ctx.db
      .query("agentFileChanges")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .order("desc")
      .first();
    if (
      last?.activityId &&
      Date.now() - last._creationTime < WORKER_LINE_REUSE_MS &&
      (await ctx.db.get("threadActivities", last.activityId))
    ) {
      return last.activityId;
    }
  }
  return await insertActivity(ctx, thread, {
    type: "event",
    authorKey: editor.actorKey,
    actorId: editor.actorKey,
    kind: "self-update",
    text: "updated itself",
  });
};

interface ChangeInput {
  after: string;
  before: string;
  label: string;
  op: ChangeOp;
  owner: Owner;
  path: string;
  reason: string;
  undo: ChangeUndo;
}

const record = async (
  ctx: MutationCtx,
  editor: Editor,
  input: ChangeInput
): Promise<Result> => {
  const { thread } = editor;
  const activityId = thread ? await lineFor(ctx, editor, thread) : null;
  const self = sameOwner(editor.self, input.owner);
  await ctx.db.insert("agentFileChanges", {
    organizationId: editor.organizationId,
    teamId: teamIdOf(input.owner),
    ownerKind: input.owner.kind,
    ownerId: input.owner.doc._id,
    ownerName: input.owner.doc.name,
    self,
    actorKey: editor.actorKey,
    actorName: editor.actorName,
    ...(thread ? { threadId: thread._id } : {}),
    ...(activityId ? { activityId } : {}),
    ...(editor.sessionId ? { sessionId: editor.sessionId } : {}),
    path: input.path,
    op: input.op,
    label: input.label,
    reason: input.reason.trim().slice(0, REASON_MAX),
    before: changeText(input.before),
    after: changeText(input.after),
    undo: input.undo,
  });
  if (activityId) {
    await refreshLine(ctx, activityId);
  }
  const who = self ? "Saved" : `Saved for ${input.owner.doc.name}`;
  return {
    note: `${who}: ${input.label}. People can undo it from the thread.`,
    activityId,
  };
};

// ---- Writing ---------------------------------------------------------------------------

/** AGENT.md through the team's own update path (checks, revision). */
const writeAgentText = async (
  ctx: MutationCtx,
  actor: TeamActor,
  owner: Owner,
  value: string
): Promise<void> => {
  if (owner.kind === "orchestrator") {
    await updateOrchestrator(ctx, actor, owner.doc, null, { charter: value });
    return;
  }
  await updateRole(ctx, actor, owner.doc, null, { instructions: value });
};

const writeNote = async (
  ctx: MutationCtx,
  editor: { organizationId: string; userId: string },
  owner: Owner,
  file: NoteFile,
  content: string
): Promise<void> => {
  const row = await noteRow(ctx, owner, file);
  if (!content.trim()) {
    if (row) {
      await ctx.db.delete("agentFiles", row._id);
    }
    return;
  }
  if (row) {
    await ctx.db.patch("agentFiles", row._id, {
      content,
      revision: row.revision + 1,
      updatedAt: Date.now(),
      updatedBy: editor.userId,
    });
    return;
  }
  await ctx.db.insert("agentFiles", {
    organizationId: editor.organizationId,
    ownerKind: owner.kind,
    ownerId: owner.doc._id,
    path: file,
    content,
    revision: 1,
    updatedAt: Date.now(),
    updatedBy: editor.userId,
  });
};

const filesRowOf = async (ctx: QueryCtx, packageId: Id<"skillPackages">) =>
  await ctx.db
    .query("skillFiles")
    .withIndex("by_packageId", (q) => q.eq("packageId", packageId))
    .first();

/** Sets (or, with null, removes) one file of a skill package. */
const putSkillFile = async (
  ctx: MutationCtx,
  pkg: Doc<"skillPackages">,
  path: string,
  contents: string | null
): Promise<void> => {
  const row = await filesRowOf(ctx, pkg._id);
  const others = (row?.files ?? []).filter((file) => file.path !== path);
  const files = contents === null ? others : [...others, { path, contents }];
  files.sort((a, b) => {
    if (a.path === SKILL_FILE) {
      return -1;
    }
    if (b.path === SKILL_FILE) {
      return 1;
    }
    return a.path.localeCompare(b.path);
  });
  if (row) {
    await ctx.db.patch("skillFiles", row._id, { files });
  } else {
    await ctx.db.insert("skillFiles", {
      organizationId: pkg.organizationId,
      packageId: pkg._id,
      files,
    });
  }
  const skillMd = files.find((file) => file.path === SKILL_FILE)?.contents;
  await ctx.db.patch("skillPackages", pkg._id, {
    ...(skillMd === undefined
      ? {}
      : { description: parseSkillMeta(skillMd).description }),
    paths: files.map((file) => file.path),
    totalBytes: files.reduce(
      (sum, file) => sum + file.contents.length + file.path.length,
      0
    ),
    fetchedAt: Date.now(),
  });
};

const checkSkillMd = (content: string): string => {
  const meta = parseSkillMeta(content);
  if (!meta.description) {
    return refuse(
      'SKILL.md must start with front matter that says when to use it, e.g. "---\\nname: fern-documentary\\ndescription: Use when making a documentary-style video\\n---", then the steps.'
    );
  }
  return meta.description.slice(0, DESCRIPTION_MAX);
};

/** Every agent that has the package is on the editor's team (people: any). */
const editableHere = async (
  ctx: QueryCtx,
  editor: Editor,
  packageId: Id<"skillPackages">
): Promise<boolean> => {
  if (!editor.team) {
    return true;
  }
  const teamId = editor.team._id;
  const installs = await ctx.db
    .query("skillInstalls")
    .withIndex("by_packageId", (q) => q.eq("packageId", packageId))
    .take(MAX_PACKAGES);
  for (const row of installs) {
    if (row.orchestratorId !== undefined) {
      if (row.orchestratorId !== teamId) {
        return false;
      }
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: a few installs.
    const role = row.roleId ? await ctx.db.get("agentRoles", row.roleId) : null;
    if (role?.orchestratorId !== teamId) {
      return false;
    }
  }
  return true;
};

const insertInstall = async (
  ctx: MutationCtx,
  editor: Editor,
  owner: Owner,
  packageId: Id<"skillPackages">
): Promise<void> => {
  const installs = await installsOfTarget(ctx, skillTargetOf(owner));
  if (installs.some((row) => row.packageId === packageId)) {
    return;
  }
  if (installs.length >= MAX_SKILLS_PER_TARGET) {
    refuse(
      `An agent can have up to ${MAX_SKILLS_PER_TARGET} skills: remove one first.`
    );
  }
  await ctx.db.insert("skillInstalls", {
    organizationId: editor.organizationId,
    packageId,
    ...(owner.kind === "role"
      ? { roleId: owner.doc._id }
      : { orchestratorId: owner.doc._id }),
    installedBy: editor.userId,
    installedAt: Date.now(),
  });
};

/** Takes a skill off an agent; a package nobody has any more is deleted. */
const dropInstall = async (
  ctx: MutationCtx,
  owner: Owner,
  packageId: Id<"skillPackages">
): Promise<void> => {
  const row = (await installsOfTarget(ctx, skillTargetOf(owner))).find(
    (item) => item.packageId === packageId
  );
  if (row) {
    await ctx.db.delete("skillInstalls", row._id);
  }
  const left = await ctx.db
    .query("skillInstalls")
    .withIndex("by_packageId", (q) => q.eq("packageId", packageId))
    .first();
  if (!left) {
    await deletePackage(ctx, packageId);
  }
};

const teamSlugOf = async (ctx: QueryCtx, owner: Owner): Promise<string> => {
  if (owner.kind === "orchestrator") {
    return owner.doc.slug;
  }
  const team = await ctx.db.get("orchestrators", owner.doc.orchestratorId);
  return team?.slug ?? "team";
};

const writeSkill = async (
  ctx: MutationCtx,
  editor: Editor,
  owner: Owner,
  path: Extract<AgentPath, { kind: "skill" }>,
  content: string,
  op: ChangeOp,
  reason: string
): Promise<Result> => {
  if (content.length > SKILL_TEXT_MAX) {
    return refuse(`A skill file can be at most ${SKILL_TEXT_MAX} characters.`);
  }
  const shown = pathText(path);
  const existing = await ownerSkill(ctx, owner, path.skill);
  if (existing) {
    if (!isCustomSkillId(existing.skillId)) {
      return refuse(
        `"${path.skill}" is installed from the marketplace and can't be edited; write your own skill under a new name.`
      );
    }
    if (!(await editableHere(ctx, editor, existing._id))) {
      return refuse(
        `"${path.skill}" is also used by agents outside your team; only people can change it.`
      );
    }
    if (path.file === SKILL_FILE) {
      checkSkillMd(content);
    }
    const before =
      (await packageFiles(ctx, existing._id)).find(
        (file) => file.path === path.file
      )?.contents ?? "";
    if (before === content) {
      return {
        note: "No change: the file already says that.",
        activityId: null,
      };
    }
    await putSkillFile(ctx, existing, path.file, content);
    return await record(ctx, editor, {
      owner,
      path: shown,
      op,
      label: `updated skill ${path.skill}`,
      reason,
      before,
      after: content,
      undo: { kind: "skill_file", packageId: existing._id },
    });
  }
  if (path.file !== SKILL_FILE) {
    return refuse(
      `Write skills/${path.skill}/SKILL.md first, then its supporting files.`
    );
  }
  const description = checkSkillMd(content);
  const slug = await teamSlugOf(ctx, owner);
  const skillId = `${CUSTOM_SKILL_OWNER}/${slug}/${path.skill}`;
  if (!isSkillId(skillId)) {
    return refuse("Pick a simple skill name (letters, numbers and dashes).");
  }
  const stored = await packageOf(ctx, editor.organizationId, skillId);
  if (stored && !(await editableHere(ctx, editor, stored._id))) {
    return refuse(
      `"${path.skill}" is also used by agents outside your team; pick another name.`
    );
  }
  const pkg =
    stored ??
    (await ensurePackage(ctx, teamActorOf(editor), {
      skillId,
      name: path.skill,
      installs: 0,
      download: {
        source: `${CUSTOM_SKILL_OWNER}/${slug}`,
        slug: path.skill,
        dirName: path.skill,
        description,
        hash: null,
        files: [{ path: SKILL_FILE, contents: content }],
        totalBytes: content.length + SKILL_FILE.length,
      },
    }));
  if (stored) {
    await putSkillFile(ctx, stored, SKILL_FILE, content);
  }
  await insertInstall(ctx, editor, owner, pkg._id);
  return await record(ctx, editor, {
    owner,
    path: shown,
    op,
    label: `added skill ${path.skill}`,
    reason,
    before: "",
    after: content,
    undo: { kind: "skill_added", packageId: pkg._id },
  });
};

/** Writes one file of an agent (replacing it): AGENT.md, a note or a skill file. */
export const writeFileOf = async (
  ctx: MutationCtx,
  editor: Editor,
  owner: Owner,
  rawPath: string,
  content: string,
  reason: string,
  op: ChangeOp = "write"
): Promise<Result> => {
  const path = pathOf(rawPath);
  if (path.kind === "agent") {
    const before = agentText(owner);
    if (before === content) {
      return {
        note: "No change: AGENT.md already says that.",
        activityId: null,
      };
    }
    if (!content.trim()) {
      return refuse("AGENT.md can't be empty.");
    }
    await writeAgentText(ctx, teamActorOf(editor), owner, content);
    return await record(ctx, editor, {
      owner,
      path: AGENT_FILE,
      op,
      label: `updated ${AGENT_FILE}`,
      reason,
      before,
      after: content,
      undo: { kind: "agent" },
    });
  }
  if (path.kind === "note") {
    if (content.length > NOTE_FILE_MAX) {
      return refuse(
        `${path.file} can be at most ${NOTE_FILE_MAX} characters: keep it to short notes and drop stale ones.`
      );
    }
    const before = (await noteRow(ctx, owner, path.file))?.content ?? "";
    if (before === content) {
      return {
        note: `No change: ${path.file} already says that.`,
        activityId: null,
      };
    }
    await writeNote(ctx, editor, owner, path.file, content);
    return await record(ctx, editor, {
      owner,
      path: path.file,
      op,
      label: `updated ${path.file}`,
      reason,
      before,
      after: content,
      undo: { kind: "note" },
    });
  }
  return await writeSkill(ctx, editor, owner, path, content, op, reason);
};

const readFileOf = async (
  ctx: QueryCtx,
  owner: Owner,
  rawPath: string
): Promise<string | null> => {
  const shown = pathText(pathOf(rawPath));
  return (
    (await filesOf(ctx, owner)).find((file) => file.path === shown)?.content ??
    null
  );
};

const editFileOf = async (
  ctx: MutationCtx,
  editor: Editor,
  owner: Owner,
  rawPath: string,
  find: string,
  replace: string,
  reason: string
): Promise<Result> => {
  const current = await readFileOf(ctx, owner, rawPath);
  if (current === null) {
    return refuse(
      `${pathText(pathOf(rawPath))} doesn't exist yet: write it with write_agent_file.`
    );
  }
  const patched = patchText(current, find, replace);
  if ("error" in patched) {
    return refuse(patched.error);
  }
  return await writeFileOf(
    ctx,
    editor,
    owner,
    rawPath,
    patched.text,
    reason,
    "edit"
  );
};

const snapshotOf = async (
  ctx: MutationCtx,
  organizationId: string,
  pkg: Doc<"skillPackages">
): Promise<Id<"agentFileSnapshots">> =>
  await ctx.db.insert("agentFileSnapshots", {
    organizationId,
    skillId: pkg.skillId,
    source: pkg.source,
    slug: pkg.slug,
    name: pkg.name,
    dirName: pkg.dirName,
    description: pkg.description,
    installs: pkg.installs,
    hash: pkg.hash,
    totalBytes: pkg.totalBytes,
    files: await packageFiles(ctx, pkg._id),
  });

const deleteFileOf = async (
  ctx: MutationCtx,
  editor: Editor,
  owner: Owner,
  rawPath: string,
  reason: string
): Promise<Result> => {
  const path = pathOf(rawPath);
  if (path.kind === "agent") {
    return refuse("AGENT.md can't be deleted; edit it instead.");
  }
  if (path.kind === "note") {
    const before = (await noteRow(ctx, owner, path.file))?.content ?? "";
    if (!before) {
      return { note: `${path.file} is already empty.`, activityId: null };
    }
    await writeNote(ctx, editor, owner, path.file, "");
    return await record(ctx, editor, {
      owner,
      path: path.file,
      op: "delete",
      label: `cleared ${path.file}`,
      reason,
      before,
      after: "",
      undo: { kind: "note" },
    });
  }
  const pkg = await ownerSkill(ctx, owner, path.skill);
  if (!pkg) {
    return refuse(`${owner.doc.name} has no skill "${path.skill}".`);
  }
  if (path.file === SKILL_FILE) {
    const before = (await packageFiles(ctx, pkg._id)).find(
      (file) => file.path === SKILL_FILE
    )?.contents;
    const snapshotId = await snapshotOf(ctx, editor.organizationId, pkg);
    await dropInstall(ctx, owner, pkg._id);
    return await record(ctx, editor, {
      owner,
      path: pathText(path),
      op: "delete",
      label: `removed skill ${path.skill}`,
      reason,
      before: before ?? "",
      after: "",
      undo: { kind: "skill_removed", snapshotId },
    });
  }
  if (!isCustomSkillId(pkg.skillId)) {
    return refuse(
      `"${path.skill}" is installed from the marketplace; delete skills/${path.skill}/SKILL.md to remove the whole skill.`
    );
  }
  if (!(await editableHere(ctx, editor, pkg._id))) {
    return refuse(`"${path.skill}" is also used outside your team.`);
  }
  const before = (await packageFiles(ctx, pkg._id)).find(
    (file) => file.path === path.file
  )?.contents;
  if (before === undefined) {
    return refuse(`No file ${pathText(path)}.`);
  }
  await putSkillFile(ctx, pkg, path.file, null);
  return await record(ctx, editor, {
    owner,
    path: pathText(path),
    op: "delete",
    label: `updated skill ${path.skill}`,
    reason,
    before,
    after: "",
    undo: { kind: "skill_file", packageId: pkg._id },
  });
};

// ---- Agent entry points (tools) -------------------------------------------------------

const agentArgs = {
  actor: fileActorValidator,
  activityId: v.optional(v.id("threadActivities")),
  agent: v.optional(v.string()),
};

/** read_agent_file: one file, or (no path) the list of files. */
export const readForAgent = internalQuery({
  args: {
    actor: fileActorValidator,
    agent: v.optional(v.string()),
    path: v.optional(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, { actor, agent, path }) => {
    const editor = await agentEditor(ctx, actor);
    const owner = await ownerFor(ctx, editor, agent);
    const files = await filesOf(ctx, owner);
    if (path === undefined || path.trim() === "") {
      const lines = files.map((item) => {
        const size = item.content ? `${item.content.length} chars` : "empty";
        const note = item.source ? `, from ${item.source}` : "";
        const about = item.description ? ` — ${item.description}` : "";
        return `- ${item.path} (${size}${note})${about}`;
      });
      return `${owner.doc.name}'s files:\n${lines.join("\n")}`;
    }
    const shown = pathText(pathOf(path));
    const file = files.find((item) => item.path === shown);
    if (!file) {
      return `${shown} doesn't exist yet.`;
    }
    return file.content || `${shown} is empty.`;
  },
});

export const writeForAgent = internalMutation({
  args: {
    ...agentArgs,
    path: v.string(),
    content: v.string(),
    reason: v.string(),
  },
  returns: resultValidator,
  handler: async (ctx, args) => {
    const editor = await agentEditor(ctx, args.actor, args.activityId);
    const owner = await ownerFor(ctx, editor, args.agent);
    return await writeFileOf(
      ctx,
      editor,
      owner,
      args.path,
      args.content,
      args.reason
    );
  },
});

export const editForAgent = internalMutation({
  args: {
    ...agentArgs,
    path: v.string(),
    find: v.string(),
    replace: v.string(),
    reason: v.string(),
  },
  returns: resultValidator,
  handler: async (ctx, args) => {
    const editor = await agentEditor(ctx, args.actor, args.activityId);
    const owner = await ownerFor(ctx, editor, args.agent);
    return await editFileOf(
      ctx,
      editor,
      owner,
      args.path,
      args.find,
      args.replace,
      args.reason
    );
  },
});

export const deleteForAgent = internalMutation({
  args: { ...agentArgs, path: v.string(), reason: v.string() },
  returns: resultValidator,
  handler: async (ctx, args) => {
    const editor = await agentEditor(ctx, args.actor, args.activityId);
    const owner = await ownerFor(ctx, editor, args.agent);
    return await deleteFileOf(ctx, editor, owner, args.path, args.reason);
  },
});

const workspacePackages = async (ctx: QueryCtx, organizationId: string) =>
  await ctx.db
    .query("skillPackages")
    .withIndex("by_organizationId_and_skillId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_PACKAGES);

/** A workspace skill by id, folder name or display name. */
const findPackage = async (
  ctx: QueryCtx,
  organizationId: string,
  ref: string
): Promise<Doc<"skillPackages"> | null> => {
  const wanted = ref.trim();
  if (isSkillId(wanted)) {
    const byId = await packageOf(ctx, organizationId, wanted);
    if (byId) {
      return byId;
    }
  }
  const loose = looseName(wanted);
  return (
    (await workspacePackages(ctx, organizationId)).find(
      (pkg) =>
        pkg.dirName === loose ||
        looseName(pkg.name) === loose ||
        pkg.slug.toLowerCase() === loose
    ) ?? null
  );
};

/** Whether the workspace has a skill already (install_skill skips the download). */
export const hasSkill = internalQuery({
  args: { actor: fileActorValidator, skill: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { actor, skill }) => {
    const editor = await agentEditor(ctx, actor);
    return (await findPackage(ctx, editor.organizationId, skill)) !== null;
  },
});

const downloadValidator = v.object({
  source: v.string(),
  slug: v.string(),
  dirName: v.string(),
  description: v.string(),
  hash: v.union(v.string(), v.null()),
  files: v.array(skillFileValidator),
  totalBytes: v.number(),
});

/** Puts a workspace (or freshly downloaded) skill on an agent, with history. */
export const installPackage = async (
  ctx: MutationCtx,
  editor: Editor,
  owner: Owner,
  args: {
    download?: SkillDownloadFields;
    installs?: number;
    name?: string;
    reason: string;
    skill: string;
  }
): Promise<Result> => {
  let pkg = await findPackage(ctx, editor.organizationId, args.skill);
  if (!pkg) {
    if (!(args.download && isSkillId(args.skill.trim()))) {
      return refuse(
        `No skill "${args.skill}" in this workspace. Use find_skills and pass its id (owner/repo/name).`
      );
    }
    pkg = await ensurePackage(ctx, teamActorOf(editor), {
      skillId: args.skill.trim(),
      name: args.name ?? args.download.slug,
      installs: args.installs ?? 0,
      download: args.download,
    });
  }
  const has = (await ownerSkills(ctx, owner)).some(
    (item) => item._id === pkg._id
  );
  if (has) {
    return {
      note: `${owner.doc.name} already has the skill "${pkg.dirName}".`,
      activityId: null,
    };
  }
  await insertInstall(ctx, editor, owner, pkg._id);
  return await record(ctx, editor, {
    owner,
    path: `skills/${pkg.dirName}/${SKILL_FILE}`,
    op: "install",
    label: `added skill ${pkg.dirName}`,
    reason: args.reason,
    before: "",
    after: pkg.description ? `${pkg.dirName}: ${pkg.description}` : pkg.dirName,
    undo: { kind: "skill_added", packageId: pkg._id },
  });
};

export const installForAgent = internalMutation({
  args: {
    ...agentArgs,
    skill: v.string(),
    name: v.optional(v.string()),
    installs: v.optional(v.number()),
    download: v.optional(downloadValidator),
    reason: v.string(),
  },
  returns: resultValidator,
  handler: async (ctx, args) => {
    const editor = await agentEditor(ctx, args.actor, args.activityId);
    const owner = await ownerFor(ctx, editor, args.agent);
    return await installPackage(ctx, editor, owner, args);
  },
});

const skillHitValidator = v.object({
  id: v.string(),
  name: v.string(),
  description: v.string(),
  own: v.boolean(),
  on: v.array(v.string()),
});

const WORD_SPLIT = /[\s,]+/u;
const MIN_WORD = 2;

/** The workspace's skills matching a search, with who has each (find_skills). */
export const localSkills = internalQuery({
  args: { actor: fileActorValidator, query: v.string() },
  returns: v.array(skillHitValidator),
  handler: async (ctx, { actor, query: text }) => {
    const editor = await agentEditor(ctx, actor);
    const words = text
      .toLowerCase()
      .split(WORD_SPLIT)
      .filter((word) => word.length >= MIN_WORD);
    const packages = (
      await workspacePackages(ctx, editor.organizationId)
    ).filter((pkg) => {
      const haystack =
        `${pkg.name} ${pkg.dirName} ${pkg.description} ${pkg.skillId}`.toLowerCase();
      return (
        words.length === 0 || words.some((word) => haystack.includes(word))
      );
    });
    return await Promise.all(
      packages.slice(0, SEARCH_RESULTS_MAX).map(async (pkg) => {
        const installs = await ctx.db
          .query("skillInstalls")
          .withIndex("by_packageId", (q) => q.eq("packageId", pkg._id))
          .take(MAX_PACKAGES);
        const names = await Promise.all(
          installs.map(async (row) => {
            if (row.roleId) {
              return (await ctx.db.get("agentRoles", row.roleId))?.name ?? null;
            }
            if (row.orchestratorId) {
              return (
                (await ctx.db.get("orchestrators", row.orchestratorId))?.name ??
                null
              );
            }
            return null;
          })
        );
        return {
          id: pkg.skillId,
          name: pkg.dirName,
          description: pkg.description,
          own: isCustomSkillId(pkg.skillId),
          on: names.filter((name): name is string => name !== null),
        };
      })
    );
  },
});

// ---- People (the Brain tab) ---------------------------------------------------------

const ownerArgs = {
  kind: v.union(v.literal("orchestrator"), v.literal("role")),
  id: v.string(),
};

export const ownerById = async (
  ctx: QueryCtx,
  organizationId: string,
  kind: "orchestrator" | "role",
  id: string
): Promise<Owner> => {
  if (kind === "orchestrator") {
    const docId = ctx.db.normalizeId("orchestrators", id);
    if (!docId) {
      throw teamError("not_found", "Orchestrator not found.");
    }
    return {
      kind,
      doc: await requireOwned(ctx, "orchestrators", docId, organizationId),
    };
  }
  const docId = ctx.db.normalizeId("agentRoles", id);
  if (!docId) {
    throw teamError("not_found", "Agent not found.");
  }
  return {
    kind,
    doc: await requireOwned(ctx, "agentRoles", docId, organizationId),
  };
};

export const personEditor = (actor: TeamActor): Editor => ({
  actorKey: `user:${actor.userId}`,
  actorName: "You",
  canEditTeam: true,
  organizationId: actor.organizationId,
  userId: actor.userId,
});

/** An agent's files (any member). */
export const list = query({
  args: ownerArgs,
  returns: v.array(fileViewValidator),
  handler: async (ctx, { kind, id }) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    return await filesOf(
      ctx,
      await ownerById(ctx, actor.organizationId, kind, id)
    );
  },
});

/** A person writes one of an agent's files (kept in Recent changes). */
export const write = mutation({
  args: { ...ownerArgs, path: v.string(), content: v.string() },
  returns: v.null(),
  handler: async (ctx, { kind, id, path, content }) => {
    const actor = await requireTeamWriter(ctx);
    const owner = await ownerById(ctx, actor.organizationId, kind, id);
    await writeFileOf(ctx, personEditor(actor), owner, path, content, "");
    return null;
  },
});

/**
 * A person adds a skill to one agent (the skill picker): a workspace skill,
 * or a catalog one with its download (`addSkill` fetches it first).
 */
export const installForPerson = internalMutation({
  args: {
    ...ownerArgs,
    skill: v.string(),
    name: v.optional(v.string()),
    installs: v.optional(v.number()),
    download: v.optional(downloadValidator),
  },
  returns: v.null(),
  handler: async (ctx, { kind, id, ...args }) => {
    const actor = await requireTeamWriter(ctx);
    const owner = await ownerById(ctx, actor.organizationId, kind, id);
    await installPackage(ctx, personEditor(actor), owner, {
      ...args,
      download: args.download as SkillDownloadFields | undefined,
      reason: "",
    });
    return null;
  },
});

/** Whether the workspace already holds a skill (no download needed). */
export const workspaceHasSkill = internalQuery({
  args: { skill: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { skill }) => {
    const actor = await teamReader(ctx);
    return actor
      ? (await findPackage(ctx, actor.organizationId, skill)) !== null
      : false;
  },
});

/** One click in the skill picker: the skill goes on this agent, nowhere else. */
export const addSkill = action({
  args: {
    ...ownerArgs,
    skill: v.string(),
    name: v.optional(v.string()),
    installs: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    await ctx.runMutation(internal.skills.managerOrg, {});
    const has: boolean = await ctx.runQuery(
      internal.agentFiles.workspaceHasSkill,
      { skill: args.skill }
    );
    const download =
      has || !isSkillId(args.skill.trim())
        ? undefined
        : await downloadSkill(args.skill.trim());
    await ctx.runMutation(internal.agentFiles.installForPerson, {
      ...args,
      ...(download ? { download } : {}),
    });
    return null;
  },
});

const TEACH_MAX = 500;
const WHITESPACE_RUN = /\s+/gu;

export const teachNote = async (
  ctx: MutationCtx,
  actor: TeamActor,
  owner: Owner,
  { note, from }: { from?: string; note: string }
): Promise<void> => {
  const line = note.replace(WHITESPACE_RUN, " ").trim().slice(0, TEACH_MAX);
  if (!line) {
    throw teamError("invalid", "Write what it should remember.");
  }
  const { memory } = await noteFilesOf(ctx, owner);
  const next = memory.trim() ? `${memory.trim()}\n- ${line}` : `- ${line}`;
  if (next.length > NOTE_FILE_MAX) {
    throw teamError(
      "limit",
      "Its MEMORY.md is full. Open its Brain and tidy it first."
    );
  }
  await writeFileOf(
    ctx,
    personEditor(actor),
    owner,
    MEMORY_FILE,
    next,
    from ? `Taught from ${from.slice(0, 120)}` : "Taught"
  );
};

/**
 * "Do it like this from now on": a person's note goes into the agent's
 * MEMORY.md as one line, in its Recent changes with Undo.
 */
export const teach = mutation({
  args: { ...ownerArgs, note: v.string(), from: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { kind, id, note, from }) => {
    const actor = await requireTeamWriter(ctx);
    const owner = await ownerById(ctx, actor.organizationId, kind, id);
    await teachNote(ctx, actor, owner, { note, from });
    return null;
  },
});

export const remove = mutation({
  args: { ...ownerArgs, path: v.string() },
  returns: v.null(),
  handler: async (ctx, { kind, id, path }) => {
    const actor = await requireTeamWriter(ctx);
    const owner = await ownerById(ctx, actor.organizationId, kind, id);
    await deleteFileOf(ctx, personEditor(actor), owner, path, "");
    return null;
  },
});

// ---- Undo ---------------------------------------------------------------------------

const CHANGED_SINCE =
  "It was changed again since; undo the newer change first.";

const undoSkillRemoved = async (
  ctx: MutationCtx,
  actor: TeamActor,
  owner: Owner,
  snapshotId: Id<"agentFileSnapshots">
): Promise<void> => {
  const snapshot = await ctx.db.get("agentFileSnapshots", snapshotId);
  if (!snapshot) {
    throw teamError("not_found", "The removed skill's files are gone.");
  }
  const pkg = await ensurePackage(ctx, actor, {
    skillId: snapshot.skillId,
    name: snapshot.name,
    installs: snapshot.installs,
    download: {
      source: snapshot.source,
      slug: snapshot.slug,
      dirName: snapshot.dirName,
      description: snapshot.description,
      hash: snapshot.hash,
      files: snapshot.files,
      totalBytes: snapshot.totalBytes,
    },
  });
  await insertInstall(ctx, personEditor(actor), owner, pkg._id);
};

/** Puts one change back (shared by `undo` and tests). */
export const undoChange = async (
  ctx: MutationCtx,
  actor: TeamActor,
  row: Doc<"agentFileChanges">
): Promise<void> => {
  if (row.undoneAt !== undefined) {
    return;
  }
  const owner = await ownerById(
    ctx,
    row.organizationId,
    row.ownerKind,
    row.ownerId
  );
  if (owner.doc.archivedAt) {
    throw teamError("not_found", `${row.ownerName} is gone.`);
  }
  const { undo } = row;
  const path = parseAgentPath(row.path);
  switch (undo.kind) {
    case "agent": {
      if (agentText(owner) !== row.after) {
        throw teamError("conflict", CHANGED_SINCE);
      }
      await writeAgentText(ctx, actor, owner, row.before);
      break;
    }
    case "note": {
      if (path?.kind !== "note") {
        throw teamError("invalid", "Unknown file.");
      }
      if (
        ((await noteRow(ctx, owner, path.file))?.content ?? "") !== row.after
      ) {
        throw teamError("conflict", CHANGED_SINCE);
      }
      await writeNote(ctx, actor, owner, path.file, row.before);
      break;
    }
    case "skill_added":
      await dropInstall(ctx, owner, undo.packageId);
      break;
    case "skill_removed":
      await undoSkillRemoved(ctx, actor, owner, undo.snapshotId);
      break;
    case "memory":
      await undoMemoryChange(ctx, row, undo.memoryId, `user:${actor.userId}`);
      break;
    default: {
      const pkg = await ctx.db.get("skillPackages", undo.packageId);
      if (!(pkg && path?.kind === "skill")) {
        throw teamError("not_found", "That skill is gone.");
      }
      const current =
        (await packageFiles(ctx, pkg._id)).find(
          (file) => file.path === path.file
        )?.contents ?? "";
      if (current !== row.after) {
        throw teamError("conflict", CHANGED_SINCE);
      }
      await putSkillFile(
        ctx,
        pkg,
        path.file,
        row.before === "" ? null : row.before
      );
    }
  }
  await ctx.db.patch("agentFileChanges", row._id, {
    undoneAt: Date.now(),
    undoneBy: actor.userId,
  });
  if (row.activityId) {
    await refreshLine(ctx, row.activityId);
  }
};

export const undo = mutation({
  args: { id: v.id("agentFileChanges") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const actor = await requireTeamWriter(ctx);
    const row = await ctx.db.get("agentFileChanges", id);
    if (!row || row.organizationId !== actor.organizationId) {
      throw teamError("not_found", "That change is gone.");
    }
    await undoChange(ctx, actor, row);
    return null;
  },
});

// ---- History reads ----------------------------------------------------------------------

const viewOf = (
  row: Doc<"agentFileChanges">
): Infer<typeof changeViewValidator> => ({
  _id: row._id,
  _creationTime: row._creationTime,
  ownerKind: row.ownerKind,
  ownerId: row.ownerId,
  ownerName: row.ownerName,
  self: row.self,
  actorName: row.actorName,
  path: row.path,
  op: row.op,
  label: row.label,
  reason: row.reason,
  before: row.before,
  after: row.after,
  threadId: row.threadId ?? null,
  undone: row.undoneAt !== undefined,
});

/** The changes behind one thread line. */
export const forActivity = query({
  args: { activityId: v.id("threadActivities") },
  returns: v.array(changeViewValidator),
  handler: async (ctx, { activityId }) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    return (await activityRows(ctx, activityId))
      .filter((row) => row.organizationId === actor.organizationId)
      .map(viewOf);
  },
});

/** Recent changes to an agent's files (newest first). */
export const recent = query({
  args: { ...ownerArgs, limit: v.optional(v.number()) },
  returns: v.array(changeViewValidator),
  handler: async (ctx, { kind, id, limit }) => {
    const actor = await teamReader(ctx);
    if (!actor) {
      return [];
    }
    const take = Math.min(Math.max(1, limit ?? 20), HISTORY_MAX);
    const rows = await ctx.db
      .query("agentFileChanges")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", id))
      .order("desc")
      .take(take);
    return rows
      .filter(
        (row) =>
          row.organizationId === actor.organizationId && row.ownerKind === kind
      )
      .map(viewOf);
  },
});

const LEARNED_SCAN = 500;

export const learnedCounts = async (
  ctx: QueryCtx,
  organizationId: string,
  since: number
): Promise<
  { count: number; ownerId: string; ownerKind: "orchestrator" | "role" }[]
> => {
  const rows = await ctx.db
    .query("agentFileChanges")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId)
    )
    .order("desc")
    .take(LEARNED_SCAN);
  const counts = new Map<
    string,
    { count: number; ownerId: string; ownerKind: "orchestrator" | "role" }
  >();
  for (const row of rows) {
    if (row._creationTime < since) {
      break;
    }
    if (row.undoneAt !== undefined) {
      continue;
    }
    const key = `${row.ownerKind}:${row.ownerId}`;
    const entry = counts.get(key) ?? {
      ownerKind: row.ownerKind,
      ownerId: row.ownerId,
      count: 0,
    };
    entry.count += 1;
    counts.set(key, entry);
  }
  return [...counts.values()];
};

/**
 * How many changes each agent's files got since `since` (not undone): the
 * "Learned 3 things this week" line on team cards. Pass `since` rounded
 * (e.g. to the hour) so the query stays cached.
 */
export const learnedSince = query({
  args: { since: v.number() },
  returns: v.array(
    v.object({
      ownerKind: ownerKindValidator,
      ownerId: v.string(),
      count: v.number(),
    })
  ),
  handler: async (ctx, { since }) => {
    const actor = await teamReader(ctx);
    return actor ? await learnedCounts(ctx, actor.organizationId, since) : [];
  },
});
