/**
 * Approvals in plain words in the real app (run.ts). A single new role reads
 * "Add a Poster Designer to your … team?" with facts in words, a closed
 * Details and "Yes, add it" / "Not now"; no field names show. Several roles
 * for one team arrive as ONE approval ("Add 3 agents to your … team?") with
 * a card per agent; "Yes, add them" creates them all and the thread shows a
 * team card whose agents open their peek.
 *
 * The approvals are filed with the admin key exactly as the lead's
 * handoff_call files them (same purpose, same input hash), so the yes runs
 * the real apply.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Page } from "playwright";
import { tableRows } from "./lib/host.ts";
import { newWindow } from "./lib/windows.ts";

const CONVEX_URL = "http://127.0.0.1:13210";
const UI_TIMEOUT_MS = 60_000;
const WINDOW = { width: 1400, height: 900 };

/** Words a person should never read on an approval card. */
const JARGON = [
  "askFirst",
  "harness",
  "roles_create",
  "edit-code",
  "claude-sonnet",
  "Applies right after",
  "orchestrator",
];
const DETAILS_BUTTON = /^Details/u;
const TEAM_CARD = /joined|team created/u;
const COPYWRITER_LINK = /Copywriter/u;
const DENIED_LINE = /^Denied by/u;

export interface ApprovalsCheck {
  adminKey: string;
  browser: Browser;
  openUrl: string;
  out: string;
  step: (text: string) => void;
  web: string;
}

interface Seeded {
  key: string;
  leadKey: string;
  threadId: string;
}

/** Mirrors canonicalJson in convex/orchestratorHandoff.ts. */
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
};

/** Mirrors inputHashOf in convex/orchestratorHandoff.ts. */
const inputHashOf = (tool: string, input: unknown): string =>
  createHash("sha256")
    .update(`${tool}\n${canonicalJson(input)}`)
    .digest("hex");

const mutation =
  (adminKey: string) =>
  async <T>(path: string, args: Record<string, unknown>): Promise<T> => {
    const response = await fetch(`${CONVEX_URL}/api/mutation`, {
      method: "POST",
      headers: {
        Authorization: `Convex ${adminKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ path, format: "json", args }),
    });
    const body = (await response.json()) as {
      errorMessage?: string;
      status: string;
      value?: unknown;
    };
    if (body.status !== "success") {
      throw new Error(`${path}: ${body.errorMessage ?? response.status}`);
    }
    return body.value as T;
  };

const role = (name: string, purpose: string) => ({
  name,
  purpose,
  firstJob: `Start as ${name}`,
  harness: "claude-code",
  model: "claude-sonnet-5-5",
  permission: "edit-code",
  askFirst: ["spending money", "posting anything"],
});

const TEAM_ROLES = [
  role("Poster Designer", "Designs posters and social images."),
  role("Copywriter", "Writes the launch copy and captions."),
  role("Scheduler", "Plans when each post goes out."),
];

/** The approval card (the one with the yes/no buttons) on the thread page. */
const cardOf = (page: Page, yes: string) =>
  page
    .locator("section[aria-label]")
    .filter({ has: page.getByRole("button", { name: yes, exact: true }) })
    .first();

const expectPlainCard = async (page: Page, yes: string, headline: string) => {
  const card = cardOf(page, yes);
  await card.waitFor({ timeout: UI_TIMEOUT_MS });
  await card.getByRole("heading", { name: headline }).waitFor();
  await card.getByRole("button", { name: "Not now", exact: true }).waitFor();
  const text = (await card.textContent()) ?? "";
  for (const word of JARGON) {
    if (text.includes(word)) {
      throw new Error(`the approval card shows "${word}": ${text}`);
    }
  }
  // The technical values wait behind a closed Details.
  await card.getByRole("button", { name: DETAILS_BUTTON }).click();
  await card.locator("dl").first().waitFor();
  return card;
};

const leadTeam = async (adminKey: string, organizationId: string) => {
  const teams = await tableRows(adminKey, "orchestrators");
  const lead = teams.find(
    (row) => row.organizationId === organizationId && row.isLead === true
  );
  if (!lead) {
    throw new Error("no lead team");
  }
  return { name: String(lead.name), slug: String(lead.slug) };
};

const roleSlugs = async (adminKey: string) =>
  new Set(
    (await tableRows(adminKey, "agentRoles")).map((row) => String(row.slug))
  );

const checkSingleRole = async (
  check: ApprovalsCheck,
  page: Page,
  seeded: Seeded,
  team: { name: string; slug: string }
) => {
  const mutate = mutation(check.adminKey);
  check.step("approvals: one new role reads as a plain question");
  const input = role("Bookkeeper", "Keeps the books and sends invoices.");
  await mutate("threadOps:requestApproval", {
    threadId: seeded.threadId,
    question: `Add a Bookkeeper to your ${team.name} team?`,
    detail: input.purpose,
    authorKey: seeded.leadKey,
    purpose: {
      kind: "workspace_change",
      tool: "roles_create",
      summary: `Create role Bookkeeper on ${team.name}'s team`,
      inputHash: inputHashOf("roles_create", input),
      input,
      capability: "agent:manage",
    },
    change: {
      target: { kind: "role", ref: "Bookkeeper", label: "Bookkeeper" },
      before: {},
      after: { team: team.name, ...input },
    },
  });
  await page.goto(`${check.web}/threads/${seeded.key.toLowerCase()}`);
  const card = await expectPlainCard(
    page,
    "Yes, add it",
    `Add a Bookkeeper to your ${team.name} team?`
  );
  await card.getByText("Will ask you before").waitFor();
  await page.screenshot({ path: join(check.out, "approval-single-role.png") });
  await card.getByRole("button", { name: "Not now", exact: true }).click();
  // The card folds to one line saying who said no.
  await page.getByText(DENIED_LINE).first().waitFor({ timeout: UI_TIMEOUT_MS });
  if ((await roleSlugs(check.adminKey)).has("bookkeeper")) {
    throw new Error("Not now still created the Bookkeeper");
  }
};

const checkTeamProposal = async (
  check: ApprovalsCheck,
  page: Page,
  seeded: Seeded,
  team: { name: string; slug: string }
) => {
  const mutate = mutation(check.adminKey);
  check.step("approvals: three roles for one team are one approval");
  const input = { roles: TEAM_ROLES };
  const headline = `Add 3 agents to your ${team.name} team?`;
  await mutate("threadOps:requestApproval", {
    threadId: seeded.threadId,
    question: headline,
    detail: "Each agent has its own job. You can change any of them later.",
    authorKey: seeded.leadKey,
    purpose: {
      kind: "workspace_change",
      tool: "roles_create_many",
      summary: `Create 3 roles on ${team.name}'s team`,
      inputHash: inputHashOf("roles_create_many", input),
      input,
      capability: "agent:manage",
    },
    change: {
      target: { kind: "team_roles", ref: team.slug, label: team.name },
      before: {},
      after: { team: team.name, newTeam: false, roles: TEAM_ROLES },
    },
  });
  const card = await expectPlainCard(page, "Yes, add them", headline);
  const agents = card.getByRole("list", { name: "New agents" });
  for (const { name } of TEAM_ROLES) {
    // biome-ignore lint/performance/noAwaitInLoops: one card after the other.
    await agents.getByText(name, { exact: true }).waitFor();
  }
  await card.getByRole("link", { name: "Change something…" }).waitFor();
  await page.screenshot({ path: join(check.out, "approval-team.png") });

  check.step("approvals: the yes creates the team's agents and shows them");
  await card
    .getByRole("button", { name: "Yes, add them", exact: true })
    .click();
  const result = page
    .locator("section", {
      has: page.getByRole("list", { name: "Agents", exact: true }),
    })
    .filter({
      has: page.getByRole("heading", { name: TEAM_CARD }),
    });
  await result.first().waitFor({ timeout: UI_TIMEOUT_MS });
  const slugs = await roleSlugs(check.adminKey);
  for (const slug of ["poster-designer", "copywriter", "scheduler"]) {
    if (!slugs.has(slug)) {
      throw new Error(`the yes didn't create ${slug}`);
    }
  }
  await page.screenshot({ path: join(check.out, "approval-team-created.png") });
  await result.first().getByRole("link", { name: COPYWRITER_LINK }).click();
  await page.waitForURL(
    (url) => url.searchParams.get("peek") === "role:copywriter",
    { timeout: UI_TIMEOUT_MS }
  );
};

export const runApprovalChecks = async (check: ApprovalsCheck) => {
  const page = await newWindow(check.browser, {
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  try {
    await page.goto(check.openUrl);
    await page.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: UI_TIMEOUT_MS,
    });
    const session = (await page.evaluate(async () => {
      const response = await fetch("/api/auth/get-session");
      return await response.json();
    })) as { session: { activeOrganizationId: string }; user: { id: string } };
    const organizationId = session.session.activeOrganizationId;
    const seeded = await mutation(check.adminKey)<Seeded>(
      "devSeed:longThread",
      {
        organizationId,
        userId: session.user.id,
        items: 0,
      }
    );
    const team = await leadTeam(check.adminKey, organizationId);
    await checkSingleRole(check, page, seeded, team);
    await checkTeamProposal(check, page, seeded, team);
  } catch (error) {
    await page.screenshot({ path: join(check.out, "approvals-failure.png") });
    throw error;
  } finally {
    await page.close();
  }
};
