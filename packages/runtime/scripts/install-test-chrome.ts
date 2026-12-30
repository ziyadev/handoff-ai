/**
 * Installs the Chrome for Testing that `@playwright/mcp` pins, for the
 * extension test (test/browser-extension.test.ts): branded Chrome and Edge
 * 137+ ignore `--load-extension`, Chrome for Testing doesn't.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const load = createRequire(import.meta.resolve("@playwright/mcp/package.json"));
const cli = join(
  dirname(load.resolve("playwright-core/package.json")),
  "cli.js"
);
const installed = spawnSync(process.execPath, [cli, "install", "chromium"], {
  stdio: "inherit",
});
process.exit(installed.status ?? 1);
