// MOCK: what a session's sandbox holds (its diff against the base branch, the
// repo tree, file contents, the agent's terminal and review comments), for the
// Session Workspace (`/sessions/$sessionId`). Keyed by session id; sessions
// without hand-written data get a small workspace derived from their mock row.
// Swap `getWorkspace` for a sandbox API later; the UI only reads these types.

import type { MockSession } from "#/lib/mock-sessions.ts";
import { sessionById } from "#/lib/mock-sessions.ts";
import type { SessionItem } from "#/lib/thread-types.ts";
import { YOU_ID } from "#/lib/thread-types.ts";

export type ChangeStatus = "added" | "modified" | "deleted";

/** One file in the session's diff against its base branch. */
export interface ChangedFile {
  /** Lines added, as a line diff of `oldContents` → `newContents` counts them. */
  additions: number;
  /** Lines removed, same diff. */
  deletions: number;
  /** Shiki language id for highlighting. */
  language: string;
  /** Empty for an added file. */
  newContents: string;
  /** Empty for an added file. */
  oldContents: string;
  /** Repo-relative path, e.g. `src/payments/format.ts`. */
  path: string;
  status: ChangeStatus;
}

/** A node in the repo tree (Files tab). Directories list their children. */
export interface RepoNode {
  children?: RepoNode[];
  name: string;
  /** Repo-relative path; directories have no trailing slash. */
  path: string;
  /** Git status when the file is part of the session's diff. */
  status?: ChangeStatus;
  type: "file" | "dir";
}

export type ReviewCommentState = "draft" | "sent" | "addressed" | "outdated";

/** Which side of the diff a comment is anchored to (new or old file). */
export type DiffSide = "additions" | "deletions";

export interface ReviewReply {
  authorId: string;
  body: string;
  createdAt: string;
  id: string;
}

/**
 * An inline review comment from a human or an agent. Lifecycle: `draft`
 * (pending, only its author sees it) → `sent` (submitted with a review) →
 * `addressed` (the agent pushed a fix) or `outdated` (the line changed).
 */
export interface ReviewComment {
  /** Participant id: `YOU_ID`, a teammate ("maya") or an agent ("reviewer"). */
  authorId: string;
  body: string;
  /** Clock time, e.g. "11:12". */
  createdAt: string;
  id: string;
  /** 1-based line number on `side`. */
  line: number;
  path: string;
  replies?: ReviewReply[];
  side: DiffSide;
  state: ReviewCommentState;
}

/** One command the agent runs in its shell, replayed by the mock terminal. */
export interface TerminalStep {
  command: string;
  /** Pause between streamed output lines, in ms (default ~40). */
  lineDelayMs?: number;
  output: string[];
  /** Pause before typing the next command, in ms. */
  pauseMs?: number;
}

export interface TerminalScript {
  /** Working directory shown in the prompt, e.g. `~/storefront`. */
  cwd: string;
  host: string;
  steps: TerminalStep[];
  user: string;
}

export interface WorkspacePreview {
  status: "running" | "stopped";
  /** Sandbox dev-server URL. */
  url?: string;
}

export interface WorkspaceData {
  base: { branch: string; sha: string };
  branch: string;
  changes: ChangedFile[];
  /** Shown in the Changes tab when `changes` is empty. */
  emptyChangesReason?: string;
  /** Contents of every file in `tree` (changed files hold their new contents). */
  files: Record<string, string>;
  /** The session's pull request, when it opened one. */
  pr?: { number: number; state: "draft" | "open"; title: string };
  preview: WorkspacePreview;
  repo: string;
  /** Review comments seeded on the diff (humans and agents in one place). */
  seedComments: ReviewComment[];
  sessionId: string;
  /** Pinned at the top of the conversation column. */
  task: string;
  terminal: TerminalScript;
  tree: RepoNode[];
}

// ---------------------------------------------------------------------------
// HND-88 · Fixer (ses-fixer-88): acme/storefront, 4 files, +64 −9 (PR #482)
// ---------------------------------------------------------------------------

const PAYSTREAM_PATH = "src/payments/paystream.ts";
const FORMAT_PATH = "src/payments/format.ts";
const MIGRATION_PATH = "db/migrations/20261120_backfill_order_currency.ts";
const TEST_PATH = "src/payments/__tests__/paystream.test.ts";

const paystreamOld = `import { paystreamClient } from "./clients/paystream";
import type { Charge, Merchant } from "./types";

export interface PaystreamChargeResponse {
  amount: number;
  card?: {
    brand: string;
    currency?: string | null;
    last4: string;
  };
  id: string;
  status: "succeeded" | "pending" | "failed";
  token?: string;
}

export class PaystreamChargeError extends Error {
  constructor(readonly chargeId: string) {
    super(\`Paystream charge \${chargeId} failed\`);
    this.name = "PaystreamChargeError";
  }
}

const toCharge = (res: PaystreamChargeResponse): Charge => ({
  id: res.id,
  amount: res.amount,
  currency: res.card?.currency ?? null,
  provider: "paystream",
});

export const createPaystreamCharge = async (
  merchant: Merchant,
  amount: number,
  source: { token: string } | { cardId: string }
): Promise<Charge> => {
  const res = await paystreamClient.charges.create({
    merchantId: merchant.paystreamId,
    amount,
    source,
    idempotencyKey: crypto.randomUUID(),
  });

  if (res.status === "failed") {
    throw new PaystreamChargeError(res.id);
  }

  return toCharge(res);
};
`;

const paystreamNew = `import { paystreamClient } from "./clients/paystream";
import type { Charge, Merchant } from "./types";

export interface PaystreamChargeResponse {
  amount: number;
  card?: {
    brand: string;
    currency?: string | null;
    last4: string;
  };
  id: string;
  status: "succeeded" | "pending" | "failed";
  token?: string;
}

export class PaystreamChargeError extends Error {
  constructor(readonly chargeId: string) {
    super(\`Paystream charge \${chargeId} failed\`);
    this.name = "PaystreamChargeError";
  }
}

/**
 * Paystream omits \`card.currency\` for tokenised (saved) cards, so fall back
 * to the merchant's settlement currency: a charge never leaves here without one.
 */
const toCharge = (
  res: PaystreamChargeResponse,
  merchant: Pick<Merchant, "settlementCurrency">
): Charge => ({
  id: res.id,
  amount: res.amount,
  currency: res.card?.currency ?? merchant.settlementCurrency,
  provider: "paystream",
});

export const createPaystreamCharge = async (
  merchant: Merchant,
  amount: number,
  source: { token: string } | { cardId: string }
): Promise<Charge> => {
  const res = await paystreamClient.charges.create({
    merchantId: merchant.paystreamId,
    amount,
    source,
    idempotencyKey: crypto.randomUUID(),
  });

  if (res.status === "failed") {
    throw new PaystreamChargeError(res.id);
  }

  return toCharge(res, merchant);
};
`;

const formatOld = `import type { Charge } from "./types";

const formatters = new Map<string, Intl.NumberFormat>();

const formatterFor = (currency: string, locale: string) => {
  const key = \`\${locale}:\${currency}\`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { style: "currency", currency });
    formatters.set(key, formatter);
  }
  return formatter;
};

/** Minor units (cents) to a display string, e.g. 4200 → "$42.00". */
export const formatAmount = (charge: Charge, locale = "en-US") => {
  const { amount, currency } = charge;
  return formatterFor(currency.toUpperCase(), locale).format(amount / 100);
};
`;

const formatNew = `import type { Charge } from "./types";

export class MissingCurrencyError extends Error {
  constructor(readonly chargeId: string) {
    super(\`Charge \${chargeId} has no currency (see HND-88)\`);
  }
}

const formatters = new Map<string, Intl.NumberFormat>();

const formatterFor = (currency: string, locale: string) => {
  const key = \`\${locale}:\${currency}\`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { style: "currency", currency });
    formatters.set(key, formatter);
  }
  return formatter;
};

/** Minor units (cents) to a display string; throws without a currency. */
export const formatAmount = (charge: Charge, locale = "en-US"): string => {
  const { amount, currency } = charge;
  if (!currency) {
    throw new MissingCurrencyError(charge.id);
  }
  return formatterFor(currency.toUpperCase(), locale).format(amount / 100);
};
`;

const migrationNew = `import type { Migration } from "../migrate";

// HND-88: backfill null Paystream currencies; \`down\` restores them via the audit.
const NAME = "20261120_backfill_order_currency";

export const up: Migration = async (db) => {
  await db.execute(
    \`WITH patched AS (
       UPDATE orders o SET currency = m.settlement_currency
         FROM merchants m
        WHERE o.merchant_id = m.id
          AND o.currency IS NULL
          AND o.provider = 'paystream'
       RETURNING o.id
     )
     INSERT INTO _backfill_audit (migration, order_id)
     SELECT $1, id FROM patched\`,
    [NAME]
  );
};

export const down: Migration = async (db) => {
  await db.execute(
    \`UPDATE orders o SET currency = NULL
       FROM _backfill_audit a
      WHERE a.migration = $1 AND a.order_id = o.id\`,
    [NAME]
  );
  await db.execute("DELETE FROM _backfill_audit WHERE migration = $1", [NAME]);
};
`;

const testOld = `import { beforeEach, describe, expect, it } from "bun:test";
import { formatAmount } from "../format";
import { createPaystreamCharge } from "../paystream";
import { merchantFixture } from "./fixtures/merchant";
import { mockPaystream } from "./helpers/paystream";

describe("paystream", () => {
  beforeEach(() => mockPaystream.reset());

  it("creates a charge for a new card", async () => {
    mockPaystream.respondWith({
      id: "ch_1",
      amount: 4200,
      status: "succeeded",
      card: { brand: "visa", last4: "4242", currency: "usd" },
    });

    const charge = await createPaystreamCharge(merchantFixture, 4200, {
      token: "tok_visa",
    });

    expect(charge.currency).toBe("usd");
    expect(formatAmount(charge)).toBe("$42.00");
  });

  it("throws when the charge fails", async () => {
    mockPaystream.respondWith({ id: "ch_2", amount: 4200, status: "failed" });

    await expect(
      createPaystreamCharge(merchantFixture, 4200, { token: "tok_visa" })
    ).rejects.toThrow("Paystream charge ch_2 failed");
  });
});
`;

const testNew = `import { beforeEach, describe, expect, it } from "bun:test";
import { formatAmount, MissingCurrencyError } from "../format";
import { createPaystreamCharge } from "../paystream";
import { merchantFixture } from "./fixtures/merchant";
import { mockPaystream } from "./helpers/paystream";

describe("createPaystreamCharge", () => {
  beforeEach(() => mockPaystream.reset());

  it("charges a new card in the card's currency", async () => {
    mockPaystream.respondWith({
      id: "ch_1",
      amount: 4200,
      status: "succeeded",
      card: { brand: "visa", last4: "4242", currency: "usd" },
    });

    const charge = await createPaystreamCharge(merchantFixture, 4200, {
      token: "tok_visa",
    });

    expect(charge.currency).toBe("usd");
    expect(formatAmount(charge)).toBe("$42.00");
  });

  it("formats a saved-card charge", async () => {
    const card = { brand: "visa", last4: "4242", currency: null }; // tokenised
    mockPaystream.respondWith({ id: "ch_3", amount: 4200, status: "succeeded", card });
    const charge = await createPaystreamCharge(merchantFixture, 4200, { cardId: "card_1" });

    expect(formatAmount(charge)).toBe("$42.00");
    expect(() => formatAmount({ ...charge, currency: null })).toThrow(MissingCurrencyError);
  });

  it("throws PaystreamChargeError when the charge fails", async () => {
    mockPaystream.respondWith({ id: "ch_2", amount: 4200, status: "failed" });

    await expect(
      createPaystreamCharge(merchantFixture, 4200, { token: "tok_visa" })
    ).rejects.toThrow("Paystream charge ch_2 failed");
  });
});
`;

// Unchanged files in the tree. Short but real, so the Files tab reads like a repo.
const repoFiles: Record<string, string> = {
  "README.md": `# acme/storefront

The Acme storefront: Next.js app, checkout API and payment providers.

## Develop

\`\`\`sh
bun install
bun run dev        # http://localhost:3000
bun test           # unit tests
bun run db:migrate # apply migrations to $DATABASE_URL
\`\`\`

Payments live in \`src/payments\`. Each provider maps its response to a
\`Charge\` in one adapter so the rest of the app never sees provider shapes.
`,
  "package.json": `{
  "name": "@acme/storefront",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "test": "bun test",
    "db:migrate": "bun run db/migrate.ts"
  },
  "dependencies": {
    "@paystream/node": "^3.4.0",
    "next": "15.2.1",
    "postgres": "^3.4.5",
    "react": "19.1.0",
    "stripe": "^17.6.0"
  }
}
`,
  "tsconfig.json": `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "jsx": "preserve",
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["src", "db"]
}
`,
  ".github/workflows/ci.yml": `name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - run: bun test
      - run: bun run build
`,
  "db/migrate.ts": `import postgres from "postgres";

type Executor = (query: string, params?: unknown[]) => Promise<unknown>;
export type Migration = (db: { execute: Executor }) => Promise<void>;

const sql = postgres(process.env.DATABASE_URL ?? "");

export const db = {
  execute: (query: string, params: unknown[] = []) =>
    sql.unsafe(query, params as never[]),
};
`,
  "db/migrations/20261002_add_paystream_provider.ts": `import type { Migration } from "../migrate";

export const up: Migration = async (db) => {
  await db.execute(
    "ALTER TYPE payment_provider ADD VALUE IF NOT EXISTS 'paystream'"
  );
};

export const down: Migration = async () => {
  // Postgres can't drop an enum value; leaving 'paystream' in place is safe.
};
`,
  "src/app/api/checkout/route.ts": `import { NextResponse } from "next/server";
import { getMerchant } from "@/lib/db";
import { formatAmount } from "@/payments/format";
import { chargeFor } from "@/payments/router";

export const POST = async (request: Request) => {
  const { merchantId, amount, source } = await request.json();
  const merchant = await getMerchant(merchantId);
  const charge = await chargeFor(merchant, amount, source);
  return NextResponse.json({ id: charge.id, display: formatAmount(charge) });
};
`,
  "src/app/checkout/page.tsx": `import { CheckoutForm } from "./checkout-form";

export default function CheckoutPage() {
  return (
    <main className="mx-auto max-w-lg py-12">
      <h1 className="text-2xl font-semibold">Checkout</h1>
      <CheckoutForm />
    </main>
  );
}
`,
  "src/app/checkout/checkout-form.tsx": `"use client";

import { useState } from "react";

export function CheckoutForm() {
  const [status, setStatus] = useState<"idle" | "paying" | "paid">("idle");
  const pay = async () => {
    setStatus("paying");
    await fetch("/api/checkout", { method: "POST", body: "{}" });
    setStatus("paid");
  };
  return (
    <button disabled={status === "paying"} onClick={pay} type="button">
      {status === "paid" ? "Paid" : "Pay now"}
    </button>
  );
}
`,
  "src/lib/db.ts": `import type { Merchant } from "@/payments/types";
import { db } from "../../db/migrate";

export const getMerchant = async (id: string): Promise<Merchant> => {
  const [row] = (await db.execute(
    "SELECT id, paystream_id, settlement_currency FROM merchants WHERE id = $1",
    [id]
  )) as { id: string; paystream_id: string; settlement_currency: string }[];
  if (!row) {
    throw new Error(\`Unknown merchant \${id}\`);
  }
  return {
    id: row.id,
    paystreamId: row.paystream_id,
    settlementCurrency: row.settlement_currency,
  };
};
`,
  "src/lib/flags.ts": `/** Rollout flags, 0–100. Read at request time so a flip needs no deploy. */
export const flags = {
  paystream_saved_cards: Number(process.env.FLAG_PAYSTREAM_SAVED_CARDS ?? 0),
} as const;

export const isOn = (flag: keyof typeof flags, bucket: number) =>
  bucket < flags[flag];
`,
  "src/payments/types.ts": `export type Provider = "stripe" | "paystream";

export interface Charge {
  amount: number;
  /** ISO 4217, lower case. Null only on legacy rows (see HND-88). */
  currency: string | null;
  id: string;
  provider: Provider;
}

export interface Merchant {
  id: string;
  paystreamId: string;
  settlementCurrency: string;
}
`,
  "src/payments/router.ts": `import { isOn } from "@/lib/flags";
import { createPaystreamCharge } from "./paystream";
import { createStripeCharge } from "./stripe";
import type { Charge, Merchant } from "./types";

type Source = { token: string } | { cardId: string };

/** Saved cards go to Paystream behind \`paystream_saved_cards\`. */
export const chargeFor = (
  merchant: Merchant,
  amount: number,
  source: Source
): Promise<Charge> => {
  const bucket = Math.floor(Math.random() * 100);
  if ("cardId" in source && isOn("paystream_saved_cards", bucket)) {
    return createPaystreamCharge(merchant, amount, source);
  }
  return createStripeCharge(merchant, amount, source);
};
`,
  "src/payments/stripe.ts": `import Stripe from "stripe";
import type { Charge, Merchant } from "./types";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? "");

export const createStripeCharge = async (
  merchant: Merchant,
  amount: number,
  source: { token: string } | { cardId: string }
): Promise<Charge> => {
  const intent = await stripe.paymentIntents.create({
    amount,
    currency: merchant.settlementCurrency,
    payment_method: "token" in source ? source.token : source.cardId,
    confirm: true,
  });
  return {
    id: intent.id,
    amount: intent.amount,
    currency: intent.currency,
    provider: "stripe",
  };
};
`,
  "src/payments/clients/paystream.ts": `import { Paystream } from "@paystream/node";

export const paystreamClient = new Paystream({
  apiKey: process.env.PAYSTREAM_API_KEY ?? "",
  timeoutMs: 8000,
});
`,
  "src/payments/__tests__/format.test.ts": `import { describe, expect, it } from "bun:test";
import { formatAmount } from "../format";

describe("formatAmount", () => {
  it("formats minor units in the given locale", () => {
    const charge = {
      id: "ch_eur",
      amount: 1999,
      currency: "eur",
      provider: "stripe",
    } as const;
    expect(formatAmount(charge, "de-DE")).toBe("19,99 €");
  });
});
`,
  "src/payments/__tests__/fixtures/merchant.ts": `import type { Merchant } from "../../types";

export const merchantFixture: Merchant = {
  id: "mer_acme",
  paystreamId: "ps_acct_7781",
  settlementCurrency: "usd",
};
`,
  "src/payments/__tests__/helpers/paystream.ts": `import { mock } from "bun:test";
import { paystreamClient } from "../../clients/paystream";
import type { PaystreamChargeResponse } from "../../paystream";

let next: PaystreamChargeResponse | null = null;

paystreamClient.charges.create = mock(async () => {
  if (!next) {
    throw new Error("mockPaystream: no response queued");
  }
  return next;
}) as never;

export const mockPaystream = {
  reset: () => {
    next = null;
  },
  respondWith: (response: PaystreamChargeResponse) => {
    next = response;
  },
};
`,
};

// Counts are what a line diff of old → new produces (checked with an LCS
// diff); they add up to the PR card's +64 −9 across 4 files.
const fixerChanges: ChangedFile[] = [
  {
    path: PAYSTREAM_PATH,
    status: "modified",
    language: "typescript",
    oldContents: paystreamOld,
    newContents: paystreamNew,
    additions: 10,
    deletions: 3,
  },
  {
    path: FORMAT_PATH,
    status: "modified",
    language: "typescript",
    oldContents: formatOld,
    newContents: formatNew,
    additions: 11,
    deletions: 2,
  },
  {
    path: MIGRATION_PATH,
    status: "added",
    language: "typescript",
    oldContents: "",
    newContents: migrationNew,
    additions: 30,
    deletions: 0,
  },
  {
    path: TEST_PATH,
    status: "modified",
    language: "typescript",
    oldContents: testOld,
    newContents: testNew,
    additions: 13,
    deletions: 4,
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const byName = (a: RepoNode, b: RepoNode) => {
  if (a.type !== b.type) {
    return a.type === "dir" ? -1 : 1;
  }
  return a.name.localeCompare(b.name);
};

const sortTree = (nodes: RepoNode[]): RepoNode[] =>
  nodes
    .map((node) =>
      node.children ? { ...node, children: sortTree(node.children) } : node
    )
    .sort(byName);

/** Builds a sorted tree (directories first) from repo-relative file paths. */
export const buildRepoTree = (
  paths: string[],
  statuses: Record<string, ChangeStatus> = {}
): RepoNode[] => {
  const root: RepoNode[] = [];
  const dirs = new Map<string, RepoNode>();
  for (const path of paths) {
    const parts = path.split("/");
    let siblings = root;
    for (const [index, name] of parts.entries()) {
      const nodePath = parts.slice(0, index + 1).join("/");
      if (index === parts.length - 1) {
        siblings.push({
          name,
          path: nodePath,
          type: "file",
          status: statuses[path],
        });
        continue;
      }
      let dir = dirs.get(nodePath);
      if (!dir) {
        dir = { name, path: nodePath, type: "dir", children: [] };
        dirs.set(nodePath, dir);
        siblings.push(dir);
      }
      siblings = dir.children ?? [];
    }
  }
  return sortTree(root);
};

const STAT_WIDTH = 20;

/** `git diff --stat` lines for a set of changes (used by the mock terminal). */
export const diffStat = (changes: ChangedFile[]): string[] => {
  if (changes.length === 0) {
    return [];
  }
  const width = Math.max(...changes.map((file) => file.path.length));
  const total = (key: "additions" | "deletions") =>
    changes.reduce((sum, file) => sum + file[key], 0);
  const most = Math.max(
    ...changes.map((file) => file.additions + file.deletions)
  );
  const scale = Math.min(1, STAT_WIDTH / most);
  const rows = [...changes]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((file) => {
      const count = file.additions + file.deletions;
      const plus = "+".repeat(
        Math.max(file.additions > 0 ? 1 : 0, Math.round(file.additions * scale))
      );
      const minus = "-".repeat(
        Math.max(file.deletions > 0 ? 1 : 0, Math.round(file.deletions * scale))
      );
      return ` ${file.path.padEnd(width)} | ${String(count).padStart(2)} ${plus}${minus}`;
    });
  return [
    ...rows,
    ` ${changes.length} files changed, ${total("additions")} insertions(+), ${total("deletions")} deletions(-)`,
  ];
};

const statusLetter: Record<ChangeStatus, string> = {
  added: "A",
  modified: " M",
  deleted: " D",
};

/** `git status --short` lines for a set of changes. */
export const gitStatusShort = (changes: ChangedFile[]): string[] =>
  changes.map((file) =>
    file.status === "added"
      ? `?? ${file.path}`
      : `${statusLetter[file.status]} ${file.path}`
  );

/** The task a session was handed: its first orchestrator message. */
const taskOf = (transcript: SessionItem[], fallback: string) => {
  const first = transcript.find(
    (item) => item.type === "message" && item.authorId === "orchestrator"
  );
  return first?.type === "message" ? first.text : fallback;
};

/** Replays the transcript's shell commands as the agent's terminal. */
const terminalFromTranscript = (transcript: SessionItem[]): TerminalStep[] => {
  const steps: TerminalStep[] = [];
  for (const [index, item] of transcript.entries()) {
    if (item.type !== "tool-call" || item.tool !== "Bash") {
      continue;
    }
    const next = transcript[index + 1];
    steps.push({
      command: item.command,
      output: next?.type === "tool-result" ? next.output.split("\n") : [],
    });
  }
  return steps;
};

// ---------------------------------------------------------------------------
// Workspaces
// ---------------------------------------------------------------------------

const STOREFRONT = "acme/storefront";
const FIXER_ID = "ses-fixer-88";
const INVESTIGATOR_ID = "ses-investigator-88";

const changedNew = Object.fromEntries(
  fixerChanges.map((file) => [file.path, file.newContents])
);
const fixerFiles: Record<string, string> = { ...repoFiles, ...changedNew };

const BUN_TEST_OUTPUT = [
  "bun test v1.3.2 (b4b7cc66)",
  "",
  "src/payments/__tests__/format.test.ts:",
  "✓ formatAmount > formats minor units in the given locale [0.41ms]",
  "",
  "src/payments/__tests__/paystream.test.ts:",
  "✓ createPaystreamCharge > charges a new card in the card's currency [1.12ms]",
  "✓ createPaystreamCharge > formats a saved-card charge [0.38ms]",
  "✓ createPaystreamCharge > throws PaystreamChargeError when the charge fails [0.22ms]",
  "",
  "src/payments/__tests__/router.test.ts:",
  "✓ chargeFor > routes saved cards to Paystream behind the flag [0.51ms]",
  "✓ chargeFor > keeps new cards on Stripe [0.17ms]",
  "",
  "  … 41 more passing tests in 6 files",
  "",
  "✓ 48 pass  0 fail",
];

export const workspaceBySession: Record<string, WorkspaceData> = {
  [FIXER_ID]: {
    sessionId: FIXER_ID,
    repo: STOREFRONT,
    branch: "handoff/hnd-88-null-currency",
    base: { branch: "main", sha: "a91c2e7" },
    pr: {
      number: 482,
      state: "draft",
      title: "fix(payments): default null currency on Paystream path",
    },
    task: "Default the currency to the merchant's settlement currency on the Paystream path, backfill the 37 orders stored with a null currency, and open a draft PR with a regression test.",
    changes: fixerChanges,
    files: fixerFiles,
    tree: buildRepoTree(
      Object.keys(fixerFiles),
      Object.fromEntries(fixerChanges.map((file) => [file.path, file.status]))
    ),
    seedComments: [
      {
        id: "rc-maya-1",
        authorId: "maya",
        path: MIGRATION_PATH,
        line: 13,
        side: "additions",
        body: "orders is 40M rows — is there an index on provider? Without one this UPDATE scans the whole table while holding row locks.",
        state: "sent",
        createdAt: "11:12",
      },
      {
        id: "rc-reviewer-1",
        authorId: "reviewer",
        path: MIGRATION_PATH,
        line: 22,
        side: "additions",
        body: "down() should be idempotent: if the DELETE fails after the UPDATE, a re-run nulls currencies again. Wrap both statements in one transaction.",
        state: "sent",
        createdAt: "11:14",
      },
    ],
    terminal: {
      user: "fixer",
      host: "vm-2c91",
      cwd: "~/storefront",
      steps: [
        { command: "git status --short", output: gitStatusShort(fixerChanges) },
        {
          command: "bun test src/payments",
          output: BUN_TEST_OUTPUT,
          lineDelayMs: 90,
          pauseMs: 600,
        },
        { command: "git diff --stat", output: diffStat(fixerChanges) },
      ],
    },
    preview: {
      status: "running",
      url: "https://3000-vm-2c91.sandbox.handoff.dev",
    },
  },
  [INVESTIGATOR_ID]: {
    sessionId: INVESTIGATOR_ID,
    repo: STOREFRONT,
    branch: "handoff/hnd-88-investigate",
    base: { branch: "main", sha: "a91c2e7" },
    task: "Find the root cause of the checkout 500s. Start from the Sentry stack trace and the diff of release 2026.11.20-1. Report back with the failing code path and evidence.",
    changes: [],
    emptyChangesReason:
      "Investigation only. Investigator read the code and reproduced the bug without changing any files.",
    // The sandbox is still at the base commit: old contents, no migration.
    files: {
      ...repoFiles,
      ...Object.fromEntries(
        fixerChanges
          .filter((file) => file.status !== "added")
          .map((file) => [file.path, file.oldContents])
      ),
    },
    tree: buildRepoTree([
      ...Object.keys(repoFiles),
      PAYSTREAM_PATH,
      FORMAT_PATH,
      TEST_PATH,
    ]),
    seedComments: [],
    terminal: {
      user: "investigator",
      host: "vm-7f3a",
      cwd: "~/storefront",
      steps: [
        {
          command: "git diff v2026.11.19..v2026.11.20-1 --stat -- src/payments",
          output: [
            " src/payments/paystream.ts | 142 +++++++++++++",
            " src/payments/router.ts    |  18 +-",
            " 2 files changed, 151 insertions(+), 9 deletions(-)",
          ],
        },
        {
          command: "bun test src/payments --filter saved-card",
          output: [
            "bun test v1.3.2 (b4b7cc66)",
            "",
            "✗ formats a saved-card charge",
            "  TypeError: Cannot read properties of null (reading 'toUpperCase')",
            "    at formatAmount (src/payments/format.ts:18:33)",
            "",
            "✗ 0 pass  1 fail",
          ],
          lineDelayMs: 90,
        },
      ],
    },
    preview: { status: "stopped" },
  },
};

const fallbackCache = new Map<string, WorkspaceData>();

/** A minimal workspace for sessions without hand-written mock data. */
const fallbackWorkspace = (session: MockSession): WorkspaceData => {
  const cached = fallbackCache.get(session.id);
  if (cached) {
    return cached;
  }
  const readme = `# ${session.repo}\n\nCloned into ${session.sandbox.vm} for ${session.thread.key}.\n`;
  const data: WorkspaceData = {
    sessionId: session.id,
    repo: session.repo,
    branch: `handoff/${session.thread.key.toLowerCase()}`,
    base: { branch: "main", sha: "4e1d9b2" },
    task: taskOf(session.transcript, session.role),
    changes: [],
    emptyChangesReason: `${session.agent} hasn't changed any files in this session.`,
    files: { "README.md": readme },
    tree: buildRepoTree(["README.md"]),
    seedComments: [],
    terminal: {
      user: session.agent.toLowerCase(),
      host: session.sandbox.vm,
      cwd: `~/${session.repo.split("/").at(-1) ?? "repo"}`,
      steps: terminalFromTranscript(session.transcript),
    },
    preview: { status: "stopped" },
  };
  fallbackCache.set(session.id, data);
  return data;
};

/** The session's sandbox workspace (mock). */
export const getWorkspace = (session: MockSession): WorkspaceData =>
  workspaceBySession[session.id] ?? fallbackWorkspace(session);

/** True when the session changed `path` (i.e. it has a diff for it). */
export const hasChange = (data: WorkspaceData, path: string): boolean =>
  data.changes.some((file) => file.path === path);

/** Seeded comments are authored by teammates and agents, never the viewer. */
export const isViewerComment = (comment: ReviewComment): boolean =>
  comment.authorId === YOU_ID;

/** The workspace for a session id (undefined for an unknown session). */
export const workspaceForSession = (
  sessionId: string
): WorkspaceData | undefined => {
  const session = sessionById(sessionId);
  return session && getWorkspace(session);
};
