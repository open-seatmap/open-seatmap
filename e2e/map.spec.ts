// The map mode in real browsers, Chromium and WebKit, on the pages of the
// built site, where each page opens on the map: a wheel, a tap, the level
// switch, a pinch of two fingers, what axe finds and the content security
// policy of the embed page.
//
// A test finds where to tap from the canvas's own pixels: a place drawn whole
// is filled in its category's colour, and so is a free seat's mark, while the
// faint plate under the seats and every other mark are of other colours. The
// colours are the categories' of the samples, written here as the samples
// have them. Every word a test expects is a text of the strings with the
// defaults, or a name of the chart.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { formatString, type StringKey } from '../src/picker/strings';

const text = (key: StringKey, vars: Record<string, string | number> = {}): string => formatString(undefined, key, vars);
const join = (...parts: string[]): string => parts.join(text('text.separator'));

/** The colours of the categories the tests look for: the arena's lower tier, and the stalls and the balcony of balcony-2-levels. */
const LOWER = [0x1f, 0x6f, 0xeb] as const;
const STALLS = LOWER;
const BALCONY = [0xd2, 0x99, 0x22] as const;

declare global {
  interface Window {
    violations?: string[];
  }
}

const canvasOf = (page: Page): Locator => page.locator('#picker canvas');
const cartItems = (page: Page): Locator => page.locator('#picker .sp-cart li');
const line = (page: Page): Locator => page.locator('#picker .sp-map-line');

/** Waits for the map to be drawn and the store done with its first look for the buyer's hold. */
async function ready(page: Page): Promise<void> {
  await expect(canvasOf(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#picker').getByText(text('cart.empty'), { exact: true })).toBeVisible({ timeout: 20_000 });
}

/** Waits until the reads of taken seats the map asked for are answered, and a frame more. */
async function settledReads(page: Page): Promise<void> {
  const reads = (): Promise<number> => page.evaluate(() => (window.demo?.service.calls ?? []).filter((call) => call.method === 'readSectionTaken').length);
  let before = -1;
  for (let tries = 0; tries < 40; tries += 1) {
    const now = await reads();
    if (now === before && now > 0) break;
    before = now;
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(250);
}

/**
 * A point of the canvas, in CSS pixels from its corner, where a pixel and the
 * ones two device pixels round it are of a colour: the one nearest to `near`,
 * and no nearer than 24 CSS pixels to a point of `avoid`. `undefined` where
 * there is none.
 */
function pixelOf(page: Page, colour: readonly number[], near: { x: number; y: number }, avoid: { x: number; y: number }[] = []): Promise<{ x: number; y: number } | undefined> {
  return canvasOf(page).evaluate(
    (canvas: HTMLCanvasElement, [rgb, wanted, away]) => {
      const context = canvas.getContext('2d');
      if (context === null) return undefined;
      const { width, height } = canvas;
      const ratio = width / canvas.clientWidth;
      const data = context.getImageData(0, 0, width, height).data;
      const is = (x: number, y: number): boolean => {
        if (x < 0 || y < 0 || x >= width || y >= height) return false;
        const at = (y * width + x) * 4;
        return Math.abs((data[at] as number) - (rgb[0] as number)) <= 6 && Math.abs((data[at + 1] as number) - (rgb[1] as number)) <= 6 && Math.abs((data[at + 2] as number) - (rgb[2] as number)) <= 6;
      };
      // Inside a mark or a place, not on its edge.
      const inside = (x: number, y: number): boolean => [-2, 0, 2].every((dx) => [-2, 0, 2].every((dy) => is(x + dx, y + dy)));
      let best: { x: number; y: number } | undefined;
      let nearest = Infinity;
      for (let y = 2; y < height - 2; y += 2) {
        for (let x = 2; x < width - 2; x += 2) {
          if (!inside(x, y)) continue;
          const point = { x: x / ratio, y: y / ratio };
          if (away.some((other) => (other.x - point.x) ** 2 + (other.y - point.y) ** 2 < 24 * 24)) continue;
          const distance = (point.x - wanted.x) ** 2 + (point.y - wanted.y) ** 2;
          if (distance < nearest) {
            nearest = distance;
            best = point;
          }
        }
      }
      return best;
    },
    [colour, near, avoid] as const,
  );
}

/** `pixelOf`, asked again until the map has drawn it. */
async function find(page: Page, colour: readonly number[], near: { x: number; y: number }): Promise<{ x: number; y: number }> {
  let found: { x: number; y: number } | undefined;
  await expect.poll(async () => (found = await pixelOf(page, colour, near)) !== undefined, { timeout: 10_000 }).toBe(true);
  return found as { x: number; y: number };
}

/** The top middle of the canvas, where the arena's sections nearest to it are of its lower and upper tiers. */
async function topMiddle(page: Page): Promise<{ x: number; y: number }> {
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  return { x: box.width / 2, y: 0 };
}

/** Taps the canvas at a point, as a mouse does: a press that does not move. */
async function tapAt(page: Page, point: { x: number; y: number }): Promise<void> {
  await canvasOf(page).click({ position: point });
}

/** Wheels in about a point of the canvas, `turns` times. */
async function wheelIn(page: Page, point: { x: number; y: number }, turns: number): Promise<void> {
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  await page.mouse.move(box.x + point.x, box.y + point.y);
  for (let turn = 0; turn < turns; turn += 1) await page.mouse.wheel(0, -200);
}

/**
 * Taps the free seat of a colour nearest to a point, and waits for the hold
 * to have one seat more. A seat that is not held so (a wheelchair space asks
 * first, and a companion seat goes only with one) is left, the question
 * declined, and the next nearest tapped.
 */
async function holdNear(page: Page, colour: readonly number[], near: { x: number; y: number }): Promise<void> {
  const before = await cartItems(page).count();
  const tried: { x: number; y: number }[] = [];
  const question = page.locator('#picker .sp-question');
  for (let tries = 0; tries < 8; tries += 1) {
    const seat = await pixelOf(page, colour, near, tried);
    if (seat === undefined) break;
    tried.push(seat);
    await tapAt(page, seat);
    // Held, or asked about; a seat the store refuses (a companion seat alone) is neither, and the next is tried.
    try {
      await expect.poll(async () => (await cartItems(page).count()) > before || (await question.isVisible()), { timeout: 3_000 }).toBe(true);
    } catch {
      continue;
    }
    if ((await cartItems(page).count()) > before) return;
    await page.getByRole('button', { name: text('wheelchair.cancel'), exact: true }).click();
  }
  throw new Error('no free seat of that colour could be held');
}

/** The name of a seat as the cart and the map say it: section, row, seat. */
const seatWords = (seat: { section: string; row?: string; seat: string }): string =>
  join(text('section.name', { name: seat.section }), ...(seat.row === undefined ? [] : [text('row.name', { name: seat.row })]), text('seat.name', { name: seat.seat }));

/** The seats of the hold of the page's picker, as the service printed them. */
const held = (page: Page): Promise<{ section: string; row?: string; seat: string }[]> =>
  page.evaluate(() => (window.demo?.pickers[0]?.getHold()?.seats ?? []).map((seat) => ({ section: seat.section, seat: seat.seat, ...(seat.row === undefined ? {} : { row: seat.row }) })));

/** On the arena: wheels in on the section of the lower tier nearest the top middle of the canvas, and holds a seat of it. */
async function holdOnArena(page: Page): Promise<void> {
  const place = await find(page, LOWER, await topMiddle(page));
  await wheelIn(page, place, 9);
  await settledReads(page);
  await holdNear(page, LOWER, place);
}

test('wheel in on the arena, tap a seat, and the cart names it', async ({ page }) => {
  await page.goto('/demo/');
  await ready(page);
  // At the fit nothing is drawn of a seat: a tap there would be a tap on a section.
  await holdOnArena(page);
  const [seat] = await held(page);
  if (seat === undefined) throw new Error('nothing is held');
  const words = seatWords(seat);
  await expect(cartItems(page)).toHaveCount(1);
  await expect(cartItems(page).first()).toContainText(words);
  // The map says the same seat in words, beneath it and in the status region.
  await expect(line(page)).toHaveText(join(words, text('seat.yours')));
  await expect(page.locator('#picker [role="status"] .sp-said > *')).toHaveText([join(words, text('seat.yours'))]);
});

test('switch to the list and the same hold is shown', async ({ page }) => {
  await page.goto('/demo/');
  await ready(page);
  await holdOnArena(page);
  const onMap = (await cartItems(page).first().locator('[data-text]').textContent()) ?? '';
  expect(onMap).not.toBe('');
  await page.getByRole('button', { name: text('view.list'), exact: true }).click();
  await expect(canvasOf(page)).toHaveCount(0);
  await expect(page.locator('#picker button[data-place]').first()).toBeVisible();
  await expect(cartItems(page)).toHaveCount(1);
  await expect(cartItems(page).first().locator('[data-text]')).toHaveText(onMap);
  await expect(page.getByRole('button', { name: text('view.list'), exact: true })).toHaveAttribute('aria-pressed', 'true');
  // And back: the map shows it still, at the place the buyer left it.
  await page.getByRole('button', { name: text('view.map'), exact: true }).click();
  await expect(canvasOf(page)).toBeVisible();
  await expect(cartItems(page).first().locator('[data-text]')).toHaveText(onMap);
});

test('with ?chart=balcony-2-levels: hold a seat of the stalls, switch to the balcony with the level buttons, hold one there, and the cart names both', async ({ page }) => {
  await page.goto('/demo/?chart=balcony-2-levels');
  await ready(page);
  const levels = page.getByRole('group', { name: text('level.switch') });
  const stalls = levels.getByRole('button', { name: text('level.name', { name: 'Stalls' }), exact: true });
  const balcony = levels.getByRole('button', { name: text('level.name', { name: 'Balcony' }), exact: true });
  await expect(stalls).toHaveAttribute('aria-pressed', 'true');
  await expect(balcony).toHaveAttribute('aria-pressed', 'false');
  await settledReads(page);
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  await find(page, STALLS, { x: 0, y: 0 });
  await holdNear(page, STALLS, { x: box.width / 2, y: box.height / 2 });
  await balcony.click();
  await expect(balcony).toHaveAttribute('aria-pressed', 'true');
  await settledReads(page);
  await find(page, BALCONY, { x: 0, y: 0 });
  // The stalls' colour is gone from the map: the balcony alone is drawn.
  expect(await pixelOf(page, STALLS, { x: 0, y: 0 })).toBeUndefined();
  await holdNear(page, BALCONY, { x: box.width / 2, y: box.height / 2 });
  const seats = await held(page);
  expect(seats.map((seat) => seat.section).sort()).toEqual([expect.stringMatching(/^Balcony /), expect.stringMatching(/^Stalls /)]);
  await expect(cartItems(page)).toHaveCount(2);
  for (const seat of seats) await expect(cartItems(page).filter({ hasText: seatWords(seat) })).toHaveCount(1);
});

test("a two-finger pinch through the browser's touch input zooms in", async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'touch input is sent through the protocol of Chromium');
  await page.goto('/demo/');
  await ready(page);
  const place = await find(page, LOWER, await topMiddle(page));
  // The screenshot scrolls the canvas into view: its box on the page is read after it.
  const before = await canvasOf(page).screenshot();
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  const cdp = await page.context().newCDPSession(page);
  const at = (spread: number) => [
    { x: box.x + place.x - spread, y: box.y + place.y, id: 1 },
    { x: box.x + place.x + spread, y: box.y + place.y, id: 2 },
  ];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(10) });
  for (let step = 1; step <= 30; step += 1) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(10 * 40 ** (step / 30)) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settledReads(page);
  expect((await canvasOf(page).screenshot()).equals(before)).toBe(false);
  // Zoomed in to the seats: a tap on the section's colour now holds a seat, where at the fit it went to the section.
  await holdNear(page, LOWER, place);
  await expect(cartItems(page)).toHaveCount(1);
});

test('the map and its buttons raise no accessibility violation', async ({ page }) => {
  await page.goto('/demo/?chart=balcony-2-levels');
  await ready(page);
  await settledReads(page);
  await find(page, STALLS, { x: 0, y: 0 });
  const scan = async (): Promise<{ id: string; targets: string[] }[]> => {
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    return results.violations.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(' ')) }));
  };
  // The map, its view buttons, its level switch, its zoom buttons and its legend; then with a seat held.
  expect(await scan()).toEqual([]);
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  await holdNear(page, STALLS, { x: box.width / 2, y: box.height / 2 });
  await expect(page.getByRole('timer', { name: text('countdown.label') })).toBeVisible();
  expect(await scan()).toEqual([]);
  // The canvas is hidden from a screen reader, and the buttons before it are the first stops.
  await expect(canvasOf(page)).toHaveAttribute('aria-hidden', 'true');
});

test('the embed page still raises no policy violation with the map shown', async ({ page }) => {
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener('securitypolicyviolation', (event) => window.violations?.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  await page.goto('/embed/');
  await ready(page);
  // The picker's styles are loaded: the canvas lies in its stage, which picker.css gives a height.
  expect(await page.locator('#picker .sp-map-stage').evaluate((stage) => stage.getBoundingClientRect().height)).toBeGreaterThan(200);
  await holdOnArena(page);
  await page.locator('#picker button.sp-release').click();
  await expect(cartItems(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.violations)).toEqual([]);
  // The policy is in force, and the listener hears it: a style element of the page's own is refused.
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = 'main { outline: 1px solid; }';
    document.head.append(style);
  });
  await expect.poll(() => page.evaluate(() => window.violations?.length)).toBe(1);
});
