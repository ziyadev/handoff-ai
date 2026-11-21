import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { HANDOFF_TOOLS } from "../convex/handoffTools/index";
import { renderToolTable, withToolTable } from "../convex/handoffTools/table";

// `bun run tools:list` prints the Handoff tool table and rewrites it in
// docs/handoff-mcp-design.md (between the tools:start/end markers).
// `--check` only verifies the doc is current (exit 1 when it isn't).

const DOC = fileURLToPath(
  new URL("../../../docs/handoff-mcp-design.md", import.meta.url)
);

const main = async () => {
  const current = await readFile(DOC, "utf8");
  const next = withToolTable(current, HANDOFF_TOOLS);
  if (process.argv.includes("--check")) {
    if (next !== current) {
      process.stderr.write(
        "docs/handoff-mcp-design.md is out of date: run `bun run --cwd packages/backend tools:list`.\n"
      );
      process.exit(1);
    }
    return;
  }
  if (next !== current) {
    await writeFile(DOC, next);
  }
  process.stdout.write(`${renderToolTable(HANDOFF_TOOLS)}\n\n`);
  process.stdout.write(
    `${HANDOFF_TOOLS.length} tools; docs/handoff-mcp-design.md ${next === current ? "already current" : "updated"}.\n`
  );
};

await main();
