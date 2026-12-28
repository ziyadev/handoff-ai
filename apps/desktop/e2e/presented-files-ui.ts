/**
 * Presented files in the real app (run.ts): the strip under an agent's
 * update, report and chat message, and the viewer each card opens (image,
 * video over Range requests, Markdown, folder). Also: a file made in a
 * scratch sandbox still opens once the sandbox is wiped (as its session
 * stopping or suspending does),
 * because the runtime kept a copy for the thread (`<dataDir>/presented`).
 *
 * Runs in its own window at deviceScaleFactor 2 and writes the screenshots
 * the feature is shown with (`present-*-{light,dark}.png` in E2E_OUT).
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Browser, Locator, Page } from "playwright";
import { SHOW_FILES_ASK } from "./fake-llm.ts";
import { tableRows } from "./lib/host.ts";
import { newWindow } from "./lib/windows.ts";

const WINDOW = { width: 1400, height: 900 };
const STEP_TIMEOUT_MS = 120_000;
const UI_TIMEOUT_MS = 30_000;
const SETTLE_MS = 400;
const POLL_MS = 500;
/** Where the viewer seeks the 2 s stub clip to. */
const SEEK_TO = 1.5;
const PARTIAL = 206;
const THEMES = ["light", "dark"] as const;

const VIEWER = "[data-file-viewer]";
const PNG_ENTRY = /preview\.png/u;
// A report card is named "<agent> finished" (or "couldn't finish").
const REPORT_CARD = / finish(?:ed)?$/u;
const STRIP = "[data-attachment-strip]";

interface Attachment {
  ephemeral?: boolean;
  kind: string;
  name: string;
  path: string;
  source?: string;
}

/** A window signed in like the desktop app's, at 2x for the screenshots. */
export const openFilesWindow = async (
  browser: Browser,
  openUrl: string
): Promise<Page> => {
  const page = await newWindow(browser, {
    viewport: WINDOW,
    deviceScaleFactor: 2,
  });
  await page.goto(openUrl);
  await page.waitForURL((url) => url.pathname === "/dashboard", {
    timeout: STEP_TIMEOUT_MS,
  });
  return page;
};

/** The same view in light and dark (`present-<name>-<theme>.png`). */
const shotBoth = async (page: Page, out: string, name: string) => {
  for (const theme of THEMES) {
    // biome-ignore lint/performance/noAwaitInLoops: one theme after the other.
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(SETTLE_MS);
    await page.screenshot({ path: join(out, `present-${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};

/** Every image in `scope` decoded (a broken one never is). */
const imagesLoaded = async (scope: Locator) => {
  await scope.locator("img").first().waitFor({ timeout: UI_TIMEOUT_MS });
  await scope.evaluate(
    async (element) => {
      const images = [...element.querySelectorAll("img")];
      await Promise.all(images.map((image) => image.decode()));
      const broken = images.filter((image) => image.naturalWidth === 0);
      if (broken.length > 0) {
        throw new Error(`${broken.length} image(s) didn't load`);
      }
    },
    undefined,
    { timeout: UI_TIMEOUT_MS }
  );
};

/** The viewer is open on `name` (its title says so). */
const viewerOn = async (page: Page, name: string): Promise<Locator> => {
  const viewer = page.locator(VIEWER);
  await viewer
    .getByText(name, { exact: true })
    .first()
    .waitFor({ timeout: UI_TIMEOUT_MS });
  return viewer;
};

const closeViewer = async (page: Page) => {
  await page.keyboard.press("Escape");
  await page.locator(VIEWER).waitFor({ state: "detached" });
};

/**
 * The clip plays in the viewer: metadata in, a seek lands and playback runs
 * on from there, all from `GET /files` Range answers (206).
 */
const expectVideoPlays = async (page: Page, statuses: number[]) => {
  const result = await page.locator(`${VIEWER} video`).evaluate(
    async (element, seekTo) => {
      const video = element as HTMLVideoElement;
      const once = (event: string) =>
        new Promise<void>((done, fail) => {
          video.addEventListener(event, () => done(), { once: true });
          video.addEventListener(
            "error",
            () => fail(new Error(`video error ${video.error?.code}`)),
            { once: true }
          );
        });
      if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
        await once("loadedmetadata");
      }
      const seeked = once("seeked");
      video.currentTime = seekTo;
      await seeked;
      video.muted = true;
      await video.play();
      await new Promise((done) => setTimeout(done, 300));
      video.pause();
      return {
        currentTime: video.currentTime,
        duration: video.duration,
        error: video.error?.code ?? null,
      };
    },
    SEEK_TO,
    { timeout: UI_TIMEOUT_MS }
  );
  if (result.error !== null || result.currentTime < SEEK_TO) {
    throw new Error(
      `the clip didn't play from the seek: ${JSON.stringify(result)}`
    );
  }
  if (!statuses.includes(PARTIAL)) {
    throw new Error(`no Range answer for the clip: ${statuses.join(", ")}`);
  }
  process.stdout.write(
    `  video: ${result.duration.toFixed(1)} s, seeked to ${SEEK_TO} s, played to ${result.currentTime.toFixed(2)} s; GET /files answered ${[...new Set(statuses)].join(", ")}\n`
  );
};

/** The `GET /files` answers for a file, as they come. */
const watchFile = (page: Page, name: string): number[] => {
  const statuses: number[] = [];
  page.on("response", (response) => {
    const url = response.url();
    if (url.includes("/files?") && url.includes(encodeURIComponent(name))) {
      statuses.push(response.status());
    }
  });
  return statuses;
};

/**
 * The task thread the direct folder's agent worked in: its update card
 * shows the PNG, MP4 and Markdown it linked; each opens in the viewer.
 */
export const expectThreadStrip = async (
  page: Page,
  input: { out: string; threadUrl: string }
): Promise<void> => {
  const clipStatuses = watchFile(page, "clip.mp4");
  await page.goto(input.threadUrl);
  const strip = page
    .locator(STRIP)
    .filter({ has: page.getByRole("button", { name: "Preview preview.png" }) })
    .first();
  await strip.waitFor({ timeout: STEP_TIMEOUT_MS });
  await imagesLoaded(strip);
  for (const name of [
    "Preview preview.png",
    "Play clip.mp4",
    "Preview notes.md",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: one card after the other.
    await strip.getByRole("button", { name }).waitFor();
  }
  await strip.scrollIntoViewIfNeeded();
  await shotBoth(page, input.out, "task-thread-strip");

  await strip.getByRole("button", { name: "Preview preview.png" }).click();
  await imagesLoaded(await viewerOn(page, "preview.png"));
  await shotBoth(page, input.out, "image-viewer");
  await closeViewer(page);

  await strip.getByRole("button", { name: "Play clip.mp4" }).click();
  await viewerOn(page, "clip.mp4");
  await expectVideoPlays(page, clipStatuses);
  await shotBoth(page, input.out, "video-viewer");
  // ← / → step through the message's files: on to the notes.
  await page.locator(VIEWER).focus();
  await page.keyboard.press("ArrowRight");
  const notes = await viewerOn(page, "notes.md");
  await notes
    .getByRole("heading", { name: "Notes" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await closeViewer(page);
  process.stdout.write(
    "  strip: image, video and Markdown open in the viewer\n"
  );
};

/**
 * Home chat: Handoff links the files and the folder; the reply shows them
 * as a strip (and inline chips), and the folder card opens the folder
 * viewer, whose entries open too.
 */
export const expectChatStrip = async (
  page: Page,
  input: { folder: string; folderName: string; out: string; web: string }
): Promise<void> => {
  await page.goto(`${input.web}/dashboard`);
  const ask = page.getByLabel("Message Handoff");
  await ask.fill(`Please ${SHOW_FILES_ASK} ${input.folderName}.`);
  await ask.press("Enter");
  await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
    timeout: STEP_TIMEOUT_MS,
  });
  const strip = page
    .locator(STRIP)
    .filter({ has: page.getByRole("button", { name: "Preview preview.png" }) })
    .first();
  await strip.waitFor({ timeout: STEP_TIMEOUT_MS });
  await imagesLoaded(strip);
  await strip
    .getByRole("button", { name: `Preview ${input.folderName}` })
    .waitFor();
  const chips = page.locator("[data-file-chip]");
  const chipCount = await chips.count();
  if (chipCount < 4) {
    throw new Error(`the reply's paths aren't chips (${chipCount})`);
  }
  if (await page.getByText(`${input.folder}/clip.mp4`).count()) {
    throw new Error("a presented path still shows as raw text");
  }
  await strip.scrollIntoViewIfNeeded();
  await shotBoth(page, input.out, "chat-strip");

  // An inline chip opens the same viewer.
  await chips.filter({ hasText: "the notes" }).first().click();
  await (await viewerOn(page, "notes.md"))
    .getByRole("heading", { name: "Notes" })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await closeViewer(page);

  await strip
    .getByRole("button", { name: `Preview ${input.folderName}` })
    .click();
  const viewer = await viewerOn(page, input.folderName);
  const list = viewer.getByRole("list", {
    name: `Files in ${input.folderName}`,
  });
  await list.getByText("clip.mp4").waitFor({ timeout: UI_TIMEOUT_MS });
  await shotBoth(page, input.out, "folder-viewer");
  await list.getByRole("button", { name: PNG_ENTRY }).click();
  // A file opened from a folder is titled "<folder> / <file>".
  const drilled = page.locator(VIEWER);
  await drilled
    .getByRole("heading", { name: `${input.folderName} / preview.png` })
    .waitFor({ timeout: UI_TIMEOUT_MS });
  await imagesLoaded(drilled);
  // Esc steps back out to the folder first, then closes.
  await page.keyboard.press("Escape");
  await list.getByText("clip.mp4").waitFor({ timeout: UI_TIMEOUT_MS });
  await closeViewer(page);
  process.stdout.write(
    `  chat: strip with the folder card, ${chipCount} inline chips, folder viewer lists and opens its files\n`
  );
};

/** `<dataDir>/sandboxes/<session>` of a path inside it. */
const sandboxOf = (path: string, sandboxes: string): string => {
  const [session] = path.slice(sandboxes.length + 1).split("/");
  if (!session) {
    throw new Error(`not in a sandbox: ${path}`);
  }
  return `${sandboxes}/${session}`;
};

/** The newest report row with presented files. */
const reportFiles = async (adminKey: string): Promise<Attachment[]> => {
  const deadline = Date.now() + UI_TIMEOUT_MS;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling until it's there.
    const rows = await tableRows(adminKey, "threadActivities");
    const report = rows.find(
      (row) =>
        row.type === "report" &&
        Array.isArray(row.attachments) &&
        row.attachments.length > 0
    );
    if (report) {
      return report.attachments as Attachment[];
    }
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  throw new Error("no report row with presented files");
};

/**
 * The research task ran in a scratch sandbox: what it presented was copied
 * to `<dataDir>/presented/<threadId>/`, and still opens after the session
 * ended and wiped the sandbox.
 */
export const expectKeptAfterSandbox = async (
  page: Page,
  input: { adminKey: string; dataDir: string; out: string; taskUrl: string }
): Promise<void> => {
  const files = await reportFiles(input.adminKey);
  const kept = join(input.dataDir, "presented").replaceAll("\\", "/");
  const sandboxes = join(input.dataDir, "sandboxes").replaceAll("\\", "/");
  for (const file of files) {
    if (
      !(
        file.path.startsWith(`${kept}/`) &&
        file.source?.startsWith(`${sandboxes}/`)
      )
    ) {
      throw new Error(`not kept for the thread: ${JSON.stringify(file)}`);
    }
  }
  // The session's sandbox goes when it stops or suspends (30 min idle);
  // wipe it now, as that does, so only the kept copies are left.
  const sandbox = sandboxOf(files[0]?.source ?? "", sandboxes);
  rmSync(sandbox, { recursive: true, force: true });
  if (files.some((file) => existsSync(file.source ?? ""))) {
    throw new Error(`the research sandbox is still there: ${sandbox}`);
  }
  process.stdout.write(
    `  sandbox gone; kept: ${files.map((file) => file.path.slice(kept.length + 1)).join(", ")}\n`
  );
  await page.goto(input.taskUrl);
  const strip = page
    .getByRole("article", { name: REPORT_CARD })
    .locator(STRIP)
    .first();
  await strip.waitFor({ timeout: STEP_TIMEOUT_MS });
  await imagesLoaded(strip);
  await strip.scrollIntoViewIfNeeded();
  await shotBoth(page, input.out, "report-strip-after-sandbox");
  await strip.getByRole("button", { name: "Preview preview.png" }).click();
  await imagesLoaded(await viewerOn(page, "preview.png"));
  await closeViewer(page);
  const clipStatuses = watchFile(page, "clip.mp4");
  await strip.getByRole("button", { name: "Play clip.mp4" }).click();
  await viewerOn(page, "clip.mp4");
  await expectVideoPlays(page, clipStatuses);
  await closeViewer(page);
};
