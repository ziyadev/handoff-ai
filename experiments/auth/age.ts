/**
 * Makes Codex decide to refresh by itself: sets the non-secret `last_refresh`
 * field of a COPY of auth.json to N days ago (Codex refreshes proactively
 * when it is older than 8 days). Tokens are left untouched.
 *
 *   bun experiments/auth/age.ts <codex-home-dir> [days=9]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MS_PER_DAY = 86_400_000;
const [dir, daysArg] = process.argv.slice(2);
if (!dir) {
  throw new Error("usage: age.ts <codex-home-dir> [days]");
}
const file = join(dir, "auth.json");
const auth = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
const days = Number(daysArg ?? 9);
auth.last_refresh = new Date(Date.now() - days * MS_PER_DAY).toISOString();
writeFileSync(file, JSON.stringify(auth, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ dir, lastRefresh: auth.last_refresh }));
