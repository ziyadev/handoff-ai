import { expect, test } from "bun:test";
import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import {
  fileNamePattern,
  filesOfRows,
  mergeFiles,
  presentedFileNamed,
} from "../src/lib/presented-files.ts";
import { plainTaskRefs } from "../src/lib/task-refs.ts";

const file = (path: string, kind: PresentedFile["kind"] = "markdown") => ({
  kind,
  mime: "text/markdown",
  name: path.split("/").at(-1) ?? path,
  path,
  size: 10,
});

const orders = file("/w/orders.md");
const final = file("/w/notes final.md");
const shortName = file("/w/final.md");

const namesIn = (text: string, files: PresentedFile[]): string[] => {
  const pattern = fileNamePattern(files);
  return pattern ? [...text.matchAll(pattern)].map((match) => match[0]) : [];
};

test("a file named in prose is found, longest name first", () => {
  expect(namesIn("The list is in orders.md.", [orders])).toEqual(["orders.md"]);
  expect(
    namesIn("See notes final.md and final.md", [shortName, final])
  ).toEqual(["notes final.md", "final.md"]);
});

test("names glued to paths, words or URLs are not matched", () => {
  expect(namesIn("/tmp/orders.md", [orders])).toEqual([]);
  expect(namesIn("myorders.md", [orders])).toEqual([]);
  expect(namesIn("orders.md.bak", [orders])).toEqual([]);
  expect(namesIn("https://x.y/orders.md", [orders])).toEqual([]);
});

test("folders and names without an extension don't match prose", () => {
  expect(fileNamePattern([file("/w/Shortlist", "folder")])).toBeUndefined();
  expect(fileNamePattern([file("/w/README")])).toBeUndefined();
});

test("a row's own file wins over one known from elsewhere", () => {
  const mine = file("/a/orders.md");
  const merged = mergeFiles([mine], [orders]);
  expect(presentedFileNamed(merged, "ORDERS.md")).toBe(mine);
  expect(
    filesOfRows([{ attachments: [orders] }, {}, { attachments: [mine] }])
  ).toEqual([mine, orders]);
});

const titles = {
  selfKey: "HND-9",
  titleOf: (key: string) => (key === "HND-2" ? "Cake orders" : undefined),
};

test("task codes read as the task's name, linked", () => {
  expect(
    plainTaskRefs(
      '[HND-1](/threads/hnd-1) "Turn orders into a list" is done.',
      titles
    )
  ).toBe("[Turn orders into a list](/threads/hnd-1) is done.");
  expect(plainTaskRefs("Started HND-2 for you.", titles)).toBe(
    "Started [Cake orders](/threads/hnd-2) for you."
  );
  expect(plainTaskRefs("[HND-2](/threads/hnd-2)", titles)).toBe(
    "[Cake orders](/threads/hnd-2)"
  );
});

test("a name that already follows the code isn't said twice", () => {
  expect(
    plainTaskRefs("[HND-2](/threads/hnd-2) Cake orders is stuck.", titles)
  ).toBe("[Cake orders](/threads/hnd-2) is stuck.");
});

test("the thread's own code, unknown codes and code spans", () => {
  expect(plainTaskRefs("HND-9 is done", titles)).toBe("this task is done");
  expect(plainTaskRefs("See HND-5", titles)).toBe(
    "See [this task](/threads/hnd-5)"
  );
  expect(plainTaskRefs("Run `HND-2` and HND-2x", titles)).toBe(
    "Run `HND-2` and HND-2x"
  );
  expect(plainTaskRefs("branch/HND-2 or a@HND-2", titles)).toBe(
    "branch/HND-2 or a@HND-2"
  );
});
