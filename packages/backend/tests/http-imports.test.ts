import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Transpiler } from "bun";

// Every HTTP request evaluates http.ts and what it imports statically, so
// that graph stays small: the runtime's run callbacks (every agent's live
// progress) must not wait on Better Auth, the MCP SDK or the thread model.
// The other handlers are imported by the requests that use them (http.ts).

const CONVEX = resolve(import.meta.dir, "../convex");
const transpiler = new Transpiler({ loader: "ts" });

const resolveLocal = (from: string, specifier: string): string | null => {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const base = resolve(dirname(from), specifier);
  for (const candidate of [`${base}.ts`, join(base, "index.ts"), base]) {
    try {
      readFileSync(candidate);
      return candidate;
    } catch {
      // Not this one.
    }
  }
  return null;
};

/** Local modules and packages `entry` loads before it runs. */
const staticGraph = (entry: string) => {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file) || !file.endsWith(".ts")) {
      return;
    }
    files.add(file);
    for (const found of transpiler.scanImports(readFileSync(file, "utf8"))) {
      if (found.kind !== "import-statement") {
        continue;
      }
      const local = resolveLocal(file, found.path);
      if (local) {
        visit(local);
      } else if (!found.path.startsWith(".")) {
        packages.add(found.path);
      }
    }
  };
  visit(entry);
  return {
    files: [...files].map((file) => file.slice(CONVEX.length + 1)),
    packages: [...packages],
  };
};

test("http.ts loads no auth, MCP or thread code before routing", () => {
  const { files, packages } = staticGraph(join(CONVEX, "http.ts"));
  expect(files).toContain("harnessCallback.ts");
  for (const heavy of [
    "auth.ts",
    "authHttp.ts",
    "mcpServer.ts",
    "signalIngest.ts",
    "integrationOAuth.ts",
    "githubApp.ts",
    "sessions.ts",
    "threadAccess.ts",
  ]) {
    expect(files).not.toContain(heavy);
  }
  expect(packages.filter((name) => !name.startsWith("convex/"))).toEqual([]);
});

test("the to-do list mutation loads no auth code", () => {
  const { files, packages } = staticGraph(join(CONVEX, "sessionTodoWrites.ts"));
  expect(files).not.toContain("auth.ts");
  expect(files).not.toContain("threadAccess.ts");
  expect(packages.filter((name) => !name.startsWith("convex/"))).toEqual([]);
});
