import { describe, expect, test } from "bun:test";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { ArtifactField } from "@handoff/backend/convex/artifactModel";
import type { UiBlock } from "@handoff/backend/convex/uiBlockModel";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConvexReactClient } from "convex/react";
import { ConvexProvider } from "convex/react";
import type { ReactNode } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { ArtifactBody } from "../src/components/artifacts/artifact-body.tsx";
import { ChecklistView } from "../src/components/artifacts/checklist-view.tsx";
import {
  ComputerResult,
  UiBlocksView,
} from "../src/components/ui-blocks/ui-blocks.tsx";
import type { ArtifactView } from "../src/lib/artifacts.ts";
import {
  blankEntry,
  copyText,
  downloadsFor,
  entryValues,
  missingRequired,
  PAGE_CSP,
  partsOf,
  sandboxedSrcDoc,
  todayIso,
} from "../src/lib/artifacts.ts";
import { currentUserQuery } from "../src/lib/auth-user.ts";
import {
  computerConfirmCopy,
  computerRunHeadline,
  confirmCopy,
  hostOf,
} from "../src/lib/ui-blocks.ts";

// Artifacts and UI blocks in the web app: the pure helpers the panel, the
// form and the buttons use, and what the blocks and documents render.

const fields: ArtifactField[] = [
  { key: "date", label: "Date", type: "date", required: true },
  { key: "item", label: "Item", type: "text", required: true },
  { key: "price", label: "Price", type: "money", currency: "USD" },
  { key: "paid", label: "Paid", type: "yesno" },
];

const ARTIFACT_ID = "artifacts:1" as Id<"artifacts">;
/** Renders a tree that may suspend (the markdown's mentions load lazily). */
const renderAll = async (node: ReactNode): Promise<string> => {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return await new Response(stream).text();
};

const noRun = () => Promise.resolve({ ok: true as const });

describe("message parts and copy/export", () => {
  test("a row's parts: empty lists are left out", () => {
    expect(partsOf({ artifacts: [], blocks: [] })).toEqual({});
    expect(
      partsOf({
        artifacts: [
          {
            artifactId: ARTIFACT_ID,
            kind: "document",
            title: "Plan",
            version: 1,
          },
        ],
      }).artifacts
    ).toHaveLength(1);
  });

  test("Copy and Download match the kind", () => {
    const table = {
      kind: "table" as const,
      columns: fields.slice(1, 3),
      rows: [["Scarf", 12.5]],
    };
    expect(copyText(table)).toBe("Item,Price\nScarf,$12.50");
    const [csv] = downloadsFor("Stock: Dec/Jan", table);
    expect(csv?.name).toBe("Stock  Dec Jan.csv");
    expect(csv?.data.startsWith("\uFEFF")).toBe(true);
    expect(
      copyText({
        kind: "checklist",
        notify: "all",
        steps: [{ key: "a", title: "Sign up", hint: "Use your email" }],
      })
    ).toBe("- Sign up (Use your email)");
    expect(
      downloadsFor("Plan", { kind: "document", markdown: "# Hi" })[0]?.name
    ).toBe("Plan.md");
  });
});

describe("form entries", () => {
  test("a blank entry has today's date; typed text becomes typed values", () => {
    const now = new Date(2026, 11, 28, 15, 0);
    expect(todayIso(now)).toBe("2026-12-28");
    expect(blankEntry(fields, now)).toEqual({
      date: "2026-12-28",
      item: "",
      price: "",
      paid: "",
    });
    const values = entryValues(fields, {
      date: "2026-12-28",
      item: " Scarf ",
      price: "1,250.5",
      paid: "yes",
    });
    expect(values).toEqual({
      date: "2026-12-28",
      item: "Scarf",
      price: 1250.5,
      paid: true,
    });
    expect(
      missingRequired(fields, { date: "2026-12-28" }).map((f) => f.key)
    ).toEqual(["item"]);
  });
});

describe("sandboxed pages", () => {
  test("the no-network policy comes before anything in the page", () => {
    const doc = sandboxedSrcDoc(
      "<!DOCTYPE html><html><head><script>fetch('https://x')</script></head></html>"
    );
    expect(doc.startsWith("<!DOCTYPE html><meta http-equiv")).toBe(true);
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(
      doc.indexOf("<script>")
    );
    expect(PAGE_CSP).toContain("connect-src 'none'");
    expect(PAGE_CSP).toContain("default-src 'none'");
    expect(
      sandboxedSrcDoc("<p>hi</p>").startsWith("<!doctype html><meta")
    ).toBe(true);
  });
});

describe("UI block confirms", () => {
  test("a destructive computer action confirms upfront, with the command behind Details", () => {
    const shutdown = confirmCopy({
      label: "Shut down",
      action: {
        kind: "run_on_computer",
        says: "Shut down your computer.",
        command: "shutdown /s /t 0",
        shell: "powershell",
        destructive: "This shuts down the computer.",
      },
    });
    expect(shutdown?.title).toBe("Shut down your computer?");
    expect(shutdown?.action).toBe("Yes, do it");
    expect(shutdown?.description).toContain("This shuts down the computer.");
    expect(shutdown?.description).toContain("asked every time");
    expect(shutdown?.destructive).toBe(true);
    expect(shutdown?.details).toEqual({
      command: "shutdown /s /t 0",
      shell: "PowerShell",
    });
    // A harmless one goes to the server, which asks only the first time.
    const lock = {
      kind: "run_on_computer" as const,
      says: "Lock your screen",
      command: "pmset displaysleepnow",
      shell: "zsh" as const,
    };
    expect(confirmCopy({ label: "Lock", action: lock })).toBeNull();
    const first = computerConfirmCopy(lock, undefined);
    expect(first.title).toBe("Lock your screen?");
    expect(first.action).toBe("Allow");
    expect(first.description).toContain("asked once");
    expect(first.destructive).toBe(false);
    expect(first.details?.command).toBe("pmset displaysleepnow");
    expect(
      confirmCopy({
        label: "Open folder",
        action: { kind: "open_folder", path: "/home/dana/out" },
      })
    ).toBeNull();
    const askFirst = confirmCopy({
      label: "Open the shop site",
      action: { kind: "open_url", url: "https://shop.example" },
      confirm:
        "Opens https://shop.example in your browser. You asked to be checked with first about: websites.",
    });
    expect(askFirst?.description).toContain("You asked to be checked");
    expect(hostOf("https://www.netlify.com/pricing")).toBe("netlify.com");
  });
});

describe("what a computer action did", () => {
  test("the result says done, didn't work or stopped, and shows the output as text", () => {
    const done = { ok: true, exitCode: 0, output: "saved", timedOut: false };
    expect(computerRunHeadline(done, 60)).toBe("Done.");
    expect(computerRunHeadline({ ...done, ok: false, exitCode: 2 }, 60)).toBe(
      "It didn't work."
    );
    expect(
      computerRunHeadline({ ...done, ok: false, timedOut: true }, 60)
    ).toBe("Stopped: it was still running after 60 seconds.");
    const failed = renderToStaticMarkup(
      <ComputerResult
        ran={{
          ok: false,
          exitCode: 4,
          output: "<b>No network called Office</b>",
          timedOut: false,
        }}
        timeoutSeconds={60}
      />
    );
    expect(failed).toContain('data-computer-result="failed"');
    expect(failed).toContain("It didn&#x27;t work.");
    expect(failed).toContain("&lt;b&gt;No network called Office");
  });
});

describe("rendering", () => {
  test("blocks render with the app's components and escape agent text", () => {
    const blocks: UiBlock[] = [
      {
        type: "buttons",
        buttons: [
          {
            label: "Open the report",
            action: { kind: "open_file", path: "/home/dana/report.pdf" },
            style: "primary",
          },
          {
            label: "Shut down",
            action: {
              kind: "run_on_computer",
              says: "Shut down your computer",
              command: "shutdown -h now",
              shell: "bash",
              destructive: "This shuts down the computer.",
            },
          },
        ],
      },
      { type: "choices", prompt: "Which one?", options: ["Red", "Blue"] },
      {
        type: "summary",
        title: "Today",
        items: [{ label: "Sales", value: "<script>alert(1)</script>" }],
      },
      { type: "link", url: "https://netlify.com/x", title: "Netlify" },
    ];
    const html = renderToStaticMarkup(
      <UiBlocksView blocks={blocks} run={noRun} />
    );
    expect(html).toContain("Open the report");
    expect(html).toContain('data-block-action="run_on_computer"');
    // The command itself isn't on the button: it waits behind Details.
    expect(html).not.toContain("shutdown -h now");
    expect(html).toContain("Which one?");
    expect(html).toContain("netlify.com");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  test("a document opens on its summary and reads as a page", async () => {
    const view = {
      artifact: {
        _id: ARTIFACT_ID,
        title: "Launch plan",
        kind: "document",
        latestVersion: 1,
        updatedAt: 1,
        createdAt: 1,
        createdByName: "Handoff",
        thread: {
          _id: "threads:1",
          key: "HND-1",
          title: "Launch",
          chat: false,
        },
      },
      version: {
        version: 1,
        content: {
          kind: "document",
          markdown: "# Plan\n\n- Ship on **Friday**",
          summary: "Your launch plan. Read it and say go.",
        },
        createdAt: 1,
        authorName: "Handoff",
      },
      versions: [],
      fileUrls: [],
    } as unknown as ArtifactView;
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { queryFn: () => null, staleTime: Number.POSITIVE_INFINITY },
      },
    });
    queryClient.setQueryData(currentUserQuery.queryKey, null);
    const html = await renderAll(
      <QueryClientProvider client={queryClient}>
        <ArtifactBody view={view} />
      </QueryClientProvider>
    );
    expect(html).toContain("Summary");
    expect(html).toContain("Your launch plan. Read it and say go.");
    expect(html).toContain("<strong");
    expect(html).not.toContain("**Friday**");
    expect(html).not.toContain("# Plan");
  });

  test("a checklist shows progress, each step's button, and done steps struck", () => {
    // Never called while rendering: a stand-in keeps the test off the network.
    const client = {} as ConvexReactClient;
    const html = renderToStaticMarkup(
      <ConvexProvider client={client}>
        <ChecklistView
          artifactId={ARTIFACT_ID}
          checked={["sign_up"]}
          steps={[
            {
              key: "sign_up",
              title: "Sign up",
              action: {
                kind: "open_url",
                url: "https://app.netlify.com/signup",
              },
            },
            {
              key: "log_in",
              title: "Log in",
              hint: "Use the account you signed up with",
              action: { kind: "open_browser", url: "https://app.netlify.com" },
            },
            { key: "verify", title: "Verify your email" },
          ]}
        />
      </ConvexProvider>
    );
    expect(html).toContain("1 of 3 done");
    expect(html).not.toContain("Handoff browser");
    expect(html).toContain("I did it");
    expect(html).toContain("line-through");
    expect(html).toContain("Use the account you signed up with");
  });
});
