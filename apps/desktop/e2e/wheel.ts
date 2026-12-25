/**
 * Mouse-wheel checks for the desktop e2e (run.ts): the wheel must scroll the
 * page's main scroll area wherever the pointer is over it, also over a nested
 * box that clips or scrolls (a code block, a card, a truncated label), after
 * a menu has been opened and closed, and while a reply streams in.
 */
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";

const WHEEL_PX = 240;
const SETTLE_MS = 400;
const MARK = "data-e2e-wheel";

interface Point {
  x: number;
  y: number;
}

/**
 * Marks the page's largest scroll area and returns a point over it, over a
 * nested clipping or scrolling box when there is one (where a wheel used to
 * stop dead).
 */
const markScroller = (page: Page): Promise<Point | null> =>
  page.evaluate((mark) => {
    for (const old of document.querySelectorAll(`[${mark}]`)) {
      old.removeAttribute(mark);
    }
    const scrolls = (element: Element) =>
      element.scrollHeight > element.clientHeight + 1 &&
      ["auto", "scroll"].includes(getComputedStyle(element).overflowY);
    const area = (element: Element) =>
      element.clientHeight * element.clientWidth;
    const [scroller] = [...document.querySelectorAll("*")]
      .filter(scrolls)
      .sort((a, b) => area(b) - area(a));
    if (!scroller) {
      return null;
    }
    scroller.setAttribute(mark, "");
    const box = scroller.getBoundingClientRect();
    const centre = (rect: DOMRect) => ({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
    const nested = [...scroller.querySelectorAll("*")].find((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (
        ![style.overflowX, style.overflowY].some((value) =>
          ["auto", "hidden", "scroll"].includes(value)
        ) ||
        rect.height < 8 ||
        rect.top < box.top ||
        rect.bottom > box.bottom
      ) {
        return false;
      }
      const { x, y } = centre(rect);
      const hit = document.elementFromPoint(x, y);
      return hit !== null && element.contains(hit);
    });
    return centre(nested?.getBoundingClientRect() ?? box);
  }, MARK);

const scrollTop = (page: Page): Promise<number> =>
  page.$eval(`[${MARK}]`, (element) => element.scrollTop);

const wheel = async (page: Page, point: Point, deltaY: number) => {
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, deltaY);
  await page.waitForTimeout(SETTLE_MS);
};

/** The wheel scrolls `where` up, then back down. */
export const expectWheelScrolls = async (page: Page, where: string) => {
  const point = await markScroller(page);
  if (!point) {
    throw new Error(`${where}: nothing to scroll (make the window smaller)`);
  }
  // Start mid-way, so there is room both ways.
  await page.$eval(`[${MARK}]`, (element) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
  });
  await page.waitForTimeout(SETTLE_MS);
  const start = await scrollTop(page);
  await wheel(page, point, -WHEEL_PX);
  const up = await scrollTop(page);
  await wheel(page, point, WHEEL_PX);
  const down = await scrollTop(page);
  if (!(up < start && down > up)) {
    throw new Error(
      `${where}: the wheel didn't scroll (scrollTop ${start} -> up ${up} -> down ${down})`
    );
  }
};

/** Opens the first menu button on the page and closes it with Escape. */
export const openAndCloseMenu = async (page: Page) => {
  const trigger = page.locator('button[aria-haspopup="menu"]:visible').first();
  await trigger.click();
  await page.getByRole("menu").first().waitFor({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("menu").first().waitFor({
    state: "detached",
    timeout: 10_000,
  });
};

/**
 * Right after sending (the view following the new message and the reply),
 * a wheel up scrolls up and the stream doesn't drag the view back down.
 */
export const expectWheelUpWhileFollowing = async (
  page: Page,
  replied: () => Promise<void>
) => {
  const point = await markScroller(page);
  if (!point) {
    throw new Error("streaming: nothing to scroll (make the window smaller)");
  }
  const before = await scrollTop(page);
  await wheel(page, point, -WHEEL_PX);
  const up = await scrollTop(page);
  await replied();
  await page.waitForTimeout(SETTLE_MS);
  const after = await page.$eval(`[${MARK}]`, (element) => ({
    gap: element.scrollHeight - element.scrollTop - element.clientHeight,
    top: element.scrollTop,
  }));
  if (!(up < before && after.gap > 0)) {
    throw new Error(
      `streaming: the wheel up didn't hold (scrollTop ${before} -> ${up}, then ${after.top}, ${after.gap}px from the end)`
    );
  }
};
