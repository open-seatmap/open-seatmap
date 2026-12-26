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

/** The bands the map reports it keeps clear at the top of its canvas (its bar) and at the bottom (its foot), in CSS pixels. */
const bands = (page: Page): Promise<{ top: number; bottom: number }> =>
  page.locator('#picker .sp-map').evaluate((map) => ({ top: Number(map.getAttribute('data-band-top')), bottom: Number(map.getAttribute('data-band-bottom')) }));

/** What axe finds in the page, or in the parts of it named, by the rules of WCAG 2.1 A and AA: each violation's id and the elements it is of. */
async function violations(page: Page, parts: string[] = []): Promise<{ id: string; targets: string[] }[]> {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  for (const part of parts) builder = builder.include(part);
  const results = await builder.analyze();
  return results.violations.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(' ')) }));
}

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
      // Below a strip at the top, where the buttons of the map's bar lie.
      for (let y = Math.round(40 * ratio); y < height - 2; y += 2) {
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

test('a theme of custom properties is drawn in what the page gives them: a category colour and the font', async ({ page }) => {
  await page.addInitScript(() => {
    const fonts: string[] = [];
    const own = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font') as PropertyDescriptor;
    Object.defineProperty(CanvasRenderingContext2D.prototype, 'font', {
      configurable: true,
      get(this: CanvasRenderingContext2D) { return own.get?.call(this) as string; },
      set(this: CanvasRenderingContext2D, value: string) { own.set?.call(this, value); fonts.push(own.get?.call(this) as string); },
    });
    (window as unknown as { fontsTaken: string[] }).fontsTaken = fonts;
  });
  await page.goto('/demo/?chart=balcony-2-levels&theme=vars');
  await ready(page);
  await find(page, [0, 128, 96], { x: 0, y: 0 });
  expect(await pixelOf(page, STALLS, { x: 0, y: 0 })).toBeUndefined();
  const fonts = await page.evaluate(() => (window as unknown as { fontsTaken: string[] }).fontsTaken);
  expect(fonts.length).toBeGreaterThan(0);
  for (const font of fonts) expect(font).toContain('Georgia');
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

/**
 * Two taps of a mouse at a point of the canvas, sent from inside the page, each a press and its release as pointer
 * events: the second at the first frame at which `gap` ms have passed by the page's own clock since the first began,
 * or at once for a gap of 0. The answer is how far apart they came, from the start of the first, so that the time the
 * page takes to answer the first tap (a zoom, a section opened, a draw: long on a busy machine) is counted. The
 * frames between them are drawn, so a zoom the first tap started moves on as it does under a real finger. The
 * harness's own press and release are separate calls, which a busy machine may deliver far more than `gap` apart.
 */
function doubleTap(page: Page, point: { x: number; y: number }, gap: number): Promise<number> {
  return canvasOf(page).evaluate(
    (canvas, [x, y, wait]) =>
      new Promise<number>((done) => {
        const box = canvas.getBoundingClientRect();
        const init = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: box.left + x, clientY: box.top + y };
        const tap = (): void => {
          canvas.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }));
          canvas.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }));
        };
        const start = performance.now();
        tap();
        const second = (): void => {
          const apart = performance.now() - start;
          if (apart < wait) {
            requestAnimationFrame(second);
            return;
          }
          tap();
          done(apart);
        };
        second();
      }),
    [point.x, point.y, gap] as const,
  );
}

for (const gap of [0, 60, 120, 180]) {
  test(`a double tap on a section of the arena, ${gap} ms apart, zooms in and holds nothing`, async ({ page }) => {
    // The six places of the canvas the taps aim at: the section of the lower tier nearest each.
    const aims = (box: { width: number; height: number }) => [
      { x: box.width / 2, y: 0 },
      { x: 0, y: box.height / 2 },
      { x: box.width, y: box.height / 2 },
      { x: box.width / 2, y: box.height },
      { x: box.width * 0.25, y: box.height * 0.35 },
      { x: box.width * 0.75, y: box.height * 0.65 },
    ];
    for (let at = 0; at < 6; at += 1) {
      // The two taps come the gap apart, or a frame more, within the 300 ms in which a second tap holds nothing, less
      // 20 ms for the page to take up the second press. A busy machine may answer the first tap or draw a frame late
      // enough to carry the second past them: that try tests nothing, and the aim is tried again on a fresh page, three
      // times at most.
      const within = 280;
      let apart = Infinity;
      let before: Buffer = Buffer.alloc(0);
      for (let tries = 0; tries < 3 && !(apart < within); tries += 1) {
        await page.goto('/demo/');
        await ready(page);
        await canvasOf(page).scrollIntoViewIfNeeded();
        const box = await canvasOf(page).boundingBox();
        if (box === null) throw new Error('the canvas has no box');
        before = await canvasOf(page).screenshot();
        const place = await find(page, LOWER, aims(box)[at] as { x: number; y: number });
        apart = await doubleTap(page, place, gap);
      }
      expect(apart, `aim ${at}`).toBeGreaterThanOrEqual(gap);
      expect(apart, `aim ${at}`).toBeLessThan(within);
      await page.waitForTimeout(1_200);
      const calls = await page.evaluate(() => (window.demo?.service.calls ?? []).map((call) => call.method).filter((method) => /Hold$/.test(method) && method !== 'readCurrentHold'));
      expect(calls, `aim ${at}`).toEqual([]);
      await expect(cartItems(page)).toHaveCount(0);
      expect((await canvasOf(page).screenshot()).equals(before), `aim ${at}`).toBe(false);
    }
  });
}

/** The top of an element from the top of the document, in CSS pixels: what a scroll of the page does not change. */
const topOf = (locator: Locator): Promise<number> => locator.evaluate((element) => element.getBoundingClientRect().top + window.scrollY);

/**
 * Where theatre-50's companion seat is drawn: the middle of the second mark of
 * its first row, the first being the wheelchair space. Each mark of the row is
 * found whole, as the blue pixels joined to one in the row's top band: the
 * wheelchair space's figure, drawn in white inside its square, leaves the
 * square one shape.
 */
function companionOf(page: Page): Promise<{ x: number; y: number } | undefined> {
  return canvasOf(page).evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d');
    if (context === null) return undefined;
    const { width, height } = canvas;
    const ratio = width / canvas.clientWidth;
    const data = context.getImageData(0, 0, width, height).data;
    const blue = (x: number, y: number): boolean => {
      if (x < 0 || y < 0 || x >= width || y >= height) return false;
      const at = (y * width + x) * 4;
      return Math.abs((data[at] as number) - 0x1f) < 6 && Math.abs((data[at + 1] as number) - 0x6f) < 6 && Math.abs((data[at + 2] as number) - 0xeb) < 6;
    };
    let top = -1;
    for (let y = Math.round(40 * ratio); y < height && top < 0; y += 1) for (let x = 0; x < width; x += 1) if (blue(x, y)) top = y;
    if (top < 0) return undefined;
    // The marks of the first row: each shape of blue with a pixel in the two device pixels under the top, filled out.
    const seen = new Uint8Array(width * height);
    const marks: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (let y = top; y <= top + 2; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (seen[y * width + x] === 1 || !blue(x, y)) continue;
        const mark = { x0: x, y0: y, x1: x, y1: y };
        const stack: [number, number][] = [[x, y]];
        seen[y * width + x] = 1;
        while (stack.length > 0) {
          const [px, py] = stack.pop() as [number, number];
          mark.x0 = Math.min(mark.x0, px);
          mark.x1 = Math.max(mark.x1, px);
          mark.y0 = Math.min(mark.y0, py);
          mark.y1 = Math.max(mark.y1, py);
          for (const [nx, ny] of [[px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]] as [number, number][]) {
            if (!blue(nx, ny) || seen[ny * width + nx] === 1) continue;
            seen[ny * width + nx] = 1;
            stack.push([nx, ny]);
          }
        }
        marks.push(mark);
      }
    }
    marks.sort((a, b) => a.x0 - b.x0);
    const second = marks[1];
    return second === undefined ? undefined : { x: (second.x0 + second.x1 + 1) / 2 / ratio, y: (second.y0 + second.y1 + 1) / 2 / ratio };
  });
}

test("a refusal moves neither the map nor the list's first row of seats", async ({ page }) => {
  const refused = text('companion.needsWheelchair');
  const message = page.locator('#picker [role="status"] .sp-message');
  // The map: the companion seat of theatre-50, the second mark of its first row, refused without a wheelchair space.
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  await canvasOf(page).scrollIntoViewIfNeeded();
  const companion = await companionOf(page);
  if (companion === undefined) throw new Error('no companion seat found');
  const mapTop = await topOf(canvasOf(page));
  await tapAt(page, companion);
  await expect(message).toHaveText(refused);
  await expect(message).toBeVisible();
  expect(await topOf(canvasOf(page))).toBe(mapTop);
  // The list: the same refusal, pressed on the seat's button.
  await page.goto('/demo/?chart=theatre-50&view=list');
  await expect(page.locator('#picker button[data-place="S1"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#picker').getByText(text('cart.empty'), { exact: true })).toBeVisible();
  await page.locator('#picker button[data-place="S1"]').click();
  const seat = page.locator('#picker button[data-seat="S1-A-2"]');
  await expect(seat).toBeVisible();
  const firstRow = page.locator('#picker .sp-row').first();
  const listTop = await topOf(firstRow);
  await seat.click();
  await expect(message).toHaveText(refused);
  await expect(message).toBeVisible();
  expect(await topOf(firstRow)).toBe(listTop);
});

test("the line of words in the map's foot takes a tap: no seat under it is pressed", async ({ page }) => {
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  await canvasOf(page).scrollIntoViewIfNeeded();
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  await holdNear(page, LOWER, { x: box.width / 2, y: box.height / 2 });
  await expect(line(page)).not.toHaveText('');
  // Dragged until the first row of seats lies under the line, in the foot over the canvas's bottom.
  const row = await find(page, LOWER, { x: box.width / 2, y: 0 });
  const lineBox = await line(page).boundingBox();
  if (lineBox === null) throw new Error('the line has no box');
  const middle = lineBox.y - box.y + lineBox.height / 2;
  expect(middle).toBeGreaterThan(box.height / 2);
  await page.mouse.move(box.x + row.x, box.y + row.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + row.x, box.y + middle + 20, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const calls = (): Promise<number> => page.evaluate(() => (window.demo?.service.calls ?? []).filter((call) => /^(create|change)Hold$/.test(call.method)).length);
  const before = await calls();
  const target = { x: box.x + row.x, y: box.y + middle };
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('sp-map-line') === true, target)).toBe(true);
  await page.mouse.click(target.x, target.y);
  await page.waitForTimeout(600);
  expect(await calls()).toBe(before);
  await expect(cartItems(page)).toHaveCount(1);
});

/** Whether the canvas's rows from `from` to `to` CSS pixels down show nothing but the page's background, white. */
function rowsClear(page: Page, from: number, to: number): Promise<{ clear: boolean; painted: number }> {
  return canvasOf(page).evaluate(
    (canvas: HTMLCanvasElement, [top, bottom]) => {
      const context = canvas.getContext('2d');
      if (context === null) return { clear: false, painted: -1 };
      const ratio = canvas.width / canvas.clientWidth;
      const y0 = Math.max(0, Math.floor(top * ratio));
      const y1 = Math.min(canvas.height, Math.ceil(bottom * ratio));
      if (y1 <= y0) return { clear: true, painted: 0 };
      const data = context.getImageData(0, y0, canvas.width, y1 - y0).data;
      let painted = 0;
      for (let at = 0; at < data.length; at += 4) if ((data[at] as number) < 250 || (data[at + 1] as number) < 250 || (data[at + 2] as number) < 250) painted += 1;
      return { clear: painted === 0, painted };
    },
    [from, to] as const,
  );
}


/**
 * The fonts a test of where things lie runs its page in: the system's, and a wide one with the metrics of Linux's
 * DejaVu Sans (Verdana where there is one, as on macOS and Windows; else DejaVu Sans; else the system's sans-serif),
 * set on every element before the page's picker is mounted. Wider text wraps sooner, on every system the tests run on,
 * not only where the system's own font is wide.
 */
const FONTS = [
  { name: '', family: null },
  { name: ', in a wide font', family: 'Verdana, "DejaVu Sans", sans-serif' },
] as const;

/** Sets every element of the page in `family`, from before the page's picker is mounted; nothing for `null`. */
async function inFont(page: Page, family: string | null): Promise<void> {
  if (family === null) return;
  await page.addInitScript((value) => {
    const add = (): boolean => {
      if (document.documentElement === null) return false;
      const style = document.createElement('style');
      style.textContent = `*, *::before, *::after { font-family: ${value} !important; }`;
      document.documentElement.append(style);
      return true;
    };
    if (!add()) new MutationObserver((_, observer) => add() && observer.disconnect()).observe(document, { childList: true });
  }, family);
}

for (const font of FONTS) {
  test(`at twice the size of text, and with a name of many lines, a fit and a zoom to a section keep the map clear of the bar and of the foot whose line names it${font.name}`, async ({ page }) => {
    await inFont(page, font.family);
    // Twice the size of text, on a desktop, where the arena's fit is held by the canvas's height.
    await page.setViewportSize({ width: 1200, height: 900 });
    // Set on the root element as soon as there is one, before the picker is mounted.
    await page.addInitScript(() => {
      const twice = (): boolean => {
        if (document.documentElement === null) return false;
        document.documentElement.style.fontSize = '200%';
        return true;
      };
      if (!twice()) new MutationObserver((_, observer) => twice() && observer.disconnect()).observe(document, { childList: true });
    });
    await page.goto('/demo/');
    await ready(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('32px');
    await canvasOf(page).scrollIntoViewIfNeeded();
    const box = await canvasOf(page).boundingBox();
    if (box === null) throw new Error('the canvas has no box');
    // The bands are those the page laid out: down to the bar's foot and its room, and up to the foot's top.
    const fitted = await bands(page);
    const laidOut = await page.evaluate(() => {
      const canvas = document.querySelector('#picker canvas')?.getBoundingClientRect();
      const bar = document.querySelector('#picker .sp-overlay')?.getBoundingClientRect();
      const foot = document.querySelector('#picker .sp-map-foot')?.getBoundingClientRect();
      return canvas === undefined || bar === undefined || foot === undefined ? undefined : { bar: bar.bottom - canvas.top, foot: canvas.bottom - foot.top };
    });
    if (laidOut === undefined) throw new Error('no frame');
    expect(fitted.top).toBe(Math.ceil(laidOut.bar + 16));
    expect(Math.abs(fitted.bottom - laidOut.foot)).toBeLessThanOrEqual(1);
    expect(fitted.bottom).toBeGreaterThan(50);
    expect(await rowsClear(page, 0, fitted.top)).toEqual({ clear: true, painted: 0 });
    expect(await rowsClear(page, box.height - fitted.bottom, box.height)).toEqual({ clear: true, painted: 0 });
    // The zoom to a section: the section nearest the top middle of the canvas, whole below the bar.
    await tapAt(page, await find(page, LOWER, { x: box.width / 2, y: 0 }));
    await page.waitForTimeout(800);
    expect(await rowsClear(page, 0, (await bands(page)).top)).toEqual({ clear: true, painted: 0 });
    // A name of many lines on a phone: the theatre's stalls named so, a seat of them held, and the whole map again,
    // above the foot that the line made taller.
    await page.setViewportSize({ width: 412, height: 915 });
    const long = 'The stalls nearest the stage, under the overhang of the first balcony';
    await page.goto(`/demo/?chart=theatre-50&rename=${encodeURIComponent(long)}`);
    await ready(page);
    await settledReads(page);
    await canvasOf(page).scrollIntoViewIfNeeded();
    const phone = await canvasOf(page).boundingBox();
    if (phone === null) throw new Error('the canvas has no box');
    // The bar takes two rows here, the view buttons and Best available seats, and the map at its fit is small: it is
    // wheeled in about the middle of what the bar and the foot leave of the canvas, where the stalls are, and one of
    // their seats is held there.
    const open = await page.evaluate(() => {
      const canvas = document.querySelector('#picker canvas')?.getBoundingClientRect();
      const bar = document.querySelector('#picker .sp-overlay')?.getBoundingClientRect();
      const mapFoot = document.querySelector('#picker .sp-map-foot')?.getBoundingClientRect();
      return canvas === undefined || bar === undefined || mapFoot === undefined ? undefined : { top: bar.bottom - canvas.top, bottom: mapFoot.top - canvas.top };
    });
    if (open === undefined) throw new Error('no frame');
    const middle = { x: phone.width / 2, y: (open.top + open.bottom) / 2 };
    await wheelIn(page, middle, 3);
    await page.waitForTimeout(400);
    await holdNear(page, LOWER, middle);
    await expect(line(page)).toContainText(long);
    expect(await line(page).evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThan(70);
    // The foot holds the line: the map is kept above the whole of it, scrolled inside itself or not.
    const foot = await page.locator('#picker .sp-map-foot').evaluate((element) => element.getBoundingClientRect().height);
    await page.getByRole('button', { name: text('map.fit'), exact: true }).click();
    await page.waitForTimeout(800);
    expect(await rowsClear(page, phone.height - foot, phone.height)).toEqual({ clear: true, painted: 0 });
  });
}

test('at three times the size of text, a long name takes at most half of the map in the line in its foot, the rest of its words scroll inside the line, and the keyboard reaches and scrolls it', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() => {
    const thrice = (): boolean => {
      if (document.documentElement === null) return false;
      document.documentElement.style.fontSize = '300%';
      return true;
    };
    if (!thrice()) new MutationObserver((_, observer) => thrice() && observer.disconnect()).observe(document, { childList: true });
  });
  // A name of 95 code points, near the most a name may have.
  const long = 'The stalls nearest the stage, under the overhang of the first balcony, on the left of the hall';
  await page.goto(`/demo/?chart=theatre-50&rename=${encodeURIComponent(long)}`);
  await ready(page);
  await settledReads(page);
  await canvasOf(page).scrollIntoViewIfNeeded();
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  // At this size the bar and the foot take much of the canvas: the foot scrolls inside itself below the band of the
  // bar, so that a quarter of the canvas shows the map between them. Wheeled in about the middle of that quarter, and
  // dragged until a seat of the stalls is there, the stalls are drawn large enough that a click holds that seat, whose
  // words in the line begin with their name.
  const openPart = (): Promise<{ top: number; bottom: number } | undefined> =>
    page.evaluate(() => {
      const canvas = document.querySelector('#picker canvas')?.getBoundingClientRect();
      const bar = document.querySelector('#picker .sp-overlay')?.getBoundingClientRect();
      const foot = document.querySelector('#picker .sp-map-foot')?.getBoundingClientRect();
      return canvas === undefined || bar === undefined || foot === undefined ? undefined : { top: bar.bottom - canvas.top, bottom: foot.top - canvas.top };
    });
  const open = await openPart();
  if (open === undefined) throw new Error('no frame');
  expect(open.bottom - open.top).toBeGreaterThanOrEqual(box.height / 4);
  const middle = { x: box.width / 2, y: (open.top + open.bottom) / 2 };
  await wheelIn(page, middle, 3);
  await page.waitForTimeout(400);
  const stall = await find(page, STALLS, middle);
  await page.mouse.move(box.x + middle.x, box.y + middle.y);
  await page.mouse.down();
  await page.mouse.move(box.x + middle.x + middle.x - stall.x, box.y + middle.y + middle.y - stall.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const seat = await find(page, STALLS, middle);
  expect(seat.y).toBeGreaterThan(open.top);
  expect(seat.y).toBeLessThan(open.bottom);
  await tapAt(page, seat);
  await expect(line(page)).toContainText(long);
  const sizes = await line(page).evaluate((element) => {
    const stage = element.closest('.sp-map')?.querySelector('.sp-map-stage') as HTMLElement;
    return { line: element.getBoundingClientRect().height, stage: stage.getBoundingClientRect().height, scroll: element.scrollHeight, client: element.clientHeight };
  });
  // The line takes at most half of the map, and a quarter of the canvas still shows the map between the bar and the
  // foot that holds the line, whatever the name and the size of text.
  expect(sizes.line).toBeLessThanOrEqual(sizes.stage / 2 + 1);
  const named = await openPart();
  if (named === undefined) throw new Error('no frame');
  expect(named.bottom - named.top).toBeGreaterThanOrEqual(box.height / 4);
  expect(named.bottom - named.top).toBeGreaterThan(100);
  // Nothing of the name is lost: what does not fit is in the line, and scrolls.
  expect(sizes.scroll).toBeGreaterThan(sizes.client);
  // While it holds more than it shows it is a stop of Tab, after Best available seats in the bar, named, and the keyboard
  // scrolls it.
  await expect(line(page)).toHaveAttribute('tabindex', '0');
  await expect(line(page)).toHaveAttribute('role', 'group');
  await expect(line(page)).toHaveAttribute('aria-label', text('map.line'));
  await page.getByRole('button', { name: text('best.heading'), exact: true }).focus();
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(line(page)).toBeFocused();
  // Its focus ring is drawn inside it: the foot, which cuts what lies beyond its edge, would cut a ring outside.
  expect(await line(page).evaluate((element) => [getComputedStyle(element).outlineStyle, getComputedStyle(element).outlineOffset])).toEqual(['solid', '-3px']);
  await page.keyboard.press('PageDown');
  await expect.poll(() => line(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  // And the map in this state raises no accessibility violation: a scroll box the keyboard reaches, with a name.
  expect(await violations(page)).toEqual([]);
});

/** The box of the canvas's pixels of a colour, in its own pixels: `[minX, minY, maxX, maxY]`, where the map draws it. */
function colourBox(page: Page, colour: readonly number[]): Promise<number[]> {
  return canvasOf(page).evaluate((canvas: HTMLCanvasElement, rgb) => {
    const context = canvas.getContext('2d');
    if (context === null) return [];
    const { width, height } = canvas;
    const data = context.getImageData(0, 0, width, height).data;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const at = (y * width + x) * 4;
        if (Math.abs((data[at] as number) - (rgb[0] as number)) > 6 || Math.abs((data[at + 1] as number) - (rgb[1] as number)) > 6 || Math.abs((data[at + 2] as number) - (rgb[2] as number)) > 6) continue;
        box[0] = Math.min(box[0] as number, x);
        box[1] = Math.min(box[1] as number, y);
        box[2] = Math.max(box[2] as number, x);
        box[3] = Math.max(box[3] as number, y);
      }
    }
    return box;
  }, colour);
}

for (const width of [600, 412]) {
  test(`at the fit of a narrow map, ${width} px wide, the words of a seat in two rows of the line, under a mouse and then clicked, move neither the bands nor the map`, async ({ page }) => {
    // The theatre is fitted with its seats drawn as marks, and a seat of the stalls renamed so takes two rows of the line.
    // At 412 px the key also takes a row for the seat on its way, which counts for nothing.
    await page.setViewportSize({ width, height: 900 });
    const long = 'The stalls nearest the stage, under the overhang of the first balcony';
    await page.goto(`/demo/?chart=theatre-50&rename=${encodeURIComponent(long)}`);
    await ready(page);
    await settledReads(page);
    await canvasOf(page).scrollIntoViewIfNeeded();
    const box = await canvasOf(page).boundingBox();
    if (box === null) throw new Error('the canvas has no box');
    await page.waitForTimeout(300);
    const fitted = await bands(page);
    const drawn = await colourBox(page, STALLS);
    const row = await line(page).evaluate((element) => element.getBoundingClientRect().height);
    // Every band the map reports from here on, as it reports it.
    await page.locator('#picker .sp-map').evaluate((map) => {
      const seen: string[] = [];
      (window as unknown as { bandsSeen: string[] }).bandsSeen = seen;
      new MutationObserver(() => seen.push(`${map.getAttribute('data-band-top')} ${map.getAttribute('data-band-bottom')}`)).observe(map, { attributes: true, attributeFilter: ['data-band-top', 'data-band-bottom'] });
    });
    const seen = (): Promise<string[]> => page.evaluate(() => [...new Set((window as unknown as { bandsSeen: string[] }).bandsSeen)]);
    // A seat of the stalls near the middle of the canvas, under the mouse: the line names it in two rows.
    const middle = await find(page, STALLS, { x: box.width / 2, y: box.height / 2 });
    await page.mouse.move(box.x + middle.x, box.y + middle.y);
    await expect(line(page)).toContainText(long);
    expect(await line(page).evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThan(row * 1.5);
    await page.waitForTimeout(400);
    expect(await seen()).toEqual([]);
    expect(await colourBox(page, STALLS)).toEqual(drawn);
    // The mouse leaves the canvas: the line has nothing to say, and nothing moves back.
    await page.mouse.move(1, 1);
    await expect(line(page)).toHaveText('');
    await page.waitForTimeout(400);
    expect(await seen()).toEqual([]);
    expect(await colourBox(page, STALLS)).toEqual(drawn);
    // Clicked: the seat is held, and the line names it in two rows. No band changes on the way, while the seat is on its
    // way and the key may say so, nor after: the line counts as it did at the fit.
    const keyRows = await page.locator('#picker .sp-legend').evaluate((key) => {
      const heights: number[] = [];
      (window as unknown as { keySeen: number[] }).keySeen = heights;
      new ResizeObserver(() => heights.push(key.getBoundingClientRect().height)).observe(key);
      return key.getBoundingClientRect().height;
    });
    await canvasOf(page).click({ position: middle });
    await expect(cartItems(page)).toHaveCount(1);
    await expect(line(page)).toContainText(long);
    expect(await line(page).evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThan(row * 1.5);
    await page.waitForTimeout(600);
    expect(await seen()).toEqual([]);
    expect(await bands(page)).toEqual(fitted);
    expect(await colourBox(page, STALLS)).toEqual(drawn);
    // Where the key took a row for the seat on its way, it gave it up again.
    const keySeen = await page.evaluate(() => (window as unknown as { keySeen: number[] }).keySeen);
    if (width === 412) expect(Math.max(...keySeen), 'the key takes a row for the seat on its way').toBeGreaterThan(keyRows);
    expect(keySeen[keySeen.length - 1] ?? keyRows).toBe(keyRows);
  });
}

test('axe finds no violation in the overlay bar and the foot', async ({ page }) => {
  await page.goto('/demo/?chart=balcony-2-levels');
  await ready(page);
  await settledReads(page);
  await find(page, STALLS, { x: 0, y: 0 });
  const parts = ['#picker .sp-overlay', '#picker .sp-map-foot'];
  // The level switch and Best available seats in the bar; the line, the key and the zoom buttons in the foot.
  await expect(page.locator('#picker .sp-overlay').getByRole('button', { name: text('best.heading'), exact: true })).toBeVisible();
  await expect(page.locator('#picker .sp-map-foot .sp-zoom').getByRole('button')).toHaveCount(3);
  expect(await page.locator('#picker .sp-map-foot .sp-legend li').count()).toBeGreaterThan(2);
  expect(await violations(page, parts)).toEqual([]);
  // The popover open, its form in it.
  await page.getByRole('button', { name: text('best.heading'), exact: true }).click();
  await expect(page.locator('#picker .sp-best-pop .sp-best')).toBeVisible();
  expect(await violations(page, [...parts, '#picker .sp-best-pop'])).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.locator('#picker .sp-best-pop')).toBeHidden();
  await expect(page.getByRole('button', { name: text('best.heading'), exact: true })).toBeFocused();
  // A seat held, which the line names; on the balcony, with its own marks in the key.
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  await holdNear(page, STALLS, { x: box.width / 2, y: box.height / 2 });
  await expect(line(page)).not.toHaveText('');
  expect(await violations(page, parts)).toEqual([]);
  await page.getByRole('button', { name: text('level.name', { name: 'Balcony' }), exact: true }).click();
  await expect(page.locator('#picker .sp-map-foot .sp-legend')).toContainText(text('seat.restrictedView'));
  expect(await violations(page, parts)).toEqual([]);
});

test('while a message lies over the canvas, a fit keeps the map clear of it', async ({ page }) => {
  // A window low enough that the foot at its bottom lies over the bottom of the canvas, whose bar holds the view buttons.
  await page.setViewportSize({ width: 1200, height: 700 });
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  await canvasOf(page).scrollIntoViewIfNeeded();
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  // A refusal puts its message in the foot, at the bottom of the screen, over the bottom of the canvas.
  const companion = await companionOf(page);
  if (companion === undefined) throw new Error('no companion seat found');
  await tapAt(page, companion);
  await expect(page.locator('#picker [role="status"] .sp-message')).toHaveText(text('companion.needsWheelchair'));
  const over = await page.evaluate(() => {
    const canvas = document.querySelector('#picker canvas')?.getBoundingClientRect();
    const foot = document.querySelector('#picker .sp-foot')?.getBoundingClientRect();
    return canvas === undefined || foot === undefined ? 0 : Math.max(0, Math.min(canvas.bottom, foot.bottom) - Math.max(canvas.top, foot.top));
  });
  expect(over).toBeGreaterThan(30);
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: text('map.fit'), exact: true }).click();
  await page.waitForTimeout(800);
  expect(await rowsClear(page, box.height - over, box.height)).toEqual({ clear: true, painted: 0 });
});

/** How wide the drawn map is across the canvas, in its own pixels: from the first to the last column with a dark mark. */
function paintedWidth(page: Page): Promise<number> {
  return canvasOf(page).evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d');
    if (context === null) return -1;
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let least = Infinity;
    let most = -Infinity;
    for (let y = 0; y < canvas.height; y += 2) {
      for (let x = 0; x < canvas.width; x += 1) {
        const at = (y * canvas.width + x) * 4;
        if ((data[at] as number) < 200 && (data[at + 1] as number) < 200) {
          least = Math.min(least, x);
          most = Math.max(most, x);
        }
      }
    }
    return most - least;
  });
}

test('at the least zoom, a message that goes and a turn of the wheel outward do not make the map larger', async ({ page }) => {
  // On a desktop, where the theatre's fit is held by the canvas's height.
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  await canvasOf(page).scrollIntoViewIfNeeded();
  const companion = await companionOf(page);
  if (companion === undefined) throw new Error('no companion seat found');
  await tapAt(page, companion);
  const message = page.locator('#picker [role="status"] .sp-message');
  await expect(message).toHaveText(text('companion.needsWheelchair'));
  // The canvas's bottom at the screen's, under the message.
  await canvasOf(page).evaluate((canvas) => canvas.scrollIntoView({ block: 'end' }));
  await page.waitForTimeout(200);
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let turns = 0; turns < 30; turns += 1) await page.mouse.wheel(0, 200);
  await page.waitForTimeout(400);
  const least = await paintedWidth(page);
  expect(least).toBeGreaterThan(50);
  await page.evaluate(() => window.demo?.pickers[0]?.releaseHold());
  await expect(message).toHaveText('');
  await page.waitForTimeout(300);
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(400);
  expect(await paintedWidth(page)).toBeLessThanOrEqual(least + 1);
});

test("with the map shown, the line of the hold in the foot shows how many seats, and its button takes the focus to the map's cart", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  await canvasOf(page).scrollIntoViewIfNeeded();
  const summary = page.locator('#picker .sp-map-view .sp-foot .sp-summary');
  await expect(summary).toBeHidden();
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  await holdNear(page, LOWER, { x: box.width / 2, y: box.height / 2 });
  await expect(summary).toBeVisible();
  await expect(summary.locator('.sp-summary-count')).toHaveText(text('cart.count', { count: 1 }));
  await summary.getByRole('button', { name: text('cart.heading') }).click();
  const heading = page.locator('#picker .sp-map-view .sp-cart .sp-heading');
  await expect(heading).toBeFocused();
  // On the screen and above the foot, once the browser has scrolled it there: WebKit does that at a frame of its own,
  // some frames after the press on a busy machine.
  await expect
    .poll(() =>
      heading.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const foot = (element.closest('.sp-list') as HTMLElement).querySelector(':scope > .sp-foot')?.getBoundingClientRect();
        return box.top >= 0 && (foot === undefined || box.bottom <= foot.top + 0.5);
      }),
    )
    .toBe(true);
});

for (const font of FONTS) {
  test(`on a phone the map comes first, its best-seats form in a popover of its bar; neither a refusal nor a hold moves the canvas, nor the list's rows${font.name}`, async ({ page, browserName }) => {
    await inFont(page, font.family);
    const forward = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    await page.setViewportSize({ width: 412, height: 915 });
    await page.goto('/demo/?chart=theatre-50');
    await ready(page);
    await settledReads(page);
    const canvas = canvasOf(page);
    const form = page.locator('#picker .sp-map-view .sp-best');
    await expect(form).toBeHidden();
    // As the page opens: the whole canvas on the first screen.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const first = await canvas.boundingBox();
    if (first === null) throw new Error('no box');
    expect(first.y + first.height).toBeLessThanOrEqual(915);
    // From the List button, the last of the switch, Tab goes to Best available seats in the map's bar, then through the
    // zoom buttons in its foot.
    await page.getByRole('button', { name: text('view.list'), exact: true }).focus();
    const stops: string[] = [];
    for (let presses = 0; presses < 4; presses += 1) {
      await page.keyboard.press(forward);
      stops.push(await page.evaluate(() => (document.activeElement?.matches('select') === true ? 'select' : (document.activeElement?.textContent ?? ''))));
    }
    expect(stops).toEqual([text('best.heading'), text('map.zoomIn'), text('map.zoomOut'), text('map.fit')]);
    // Best available seats opens the form over the map, its first control taking the focus, and moves nothing.
    const top = await topOf(canvas);
    await page.getByRole('button', { name: text('best.heading'), exact: true }).click();
    await expect(form).toBeVisible();
    expect(await page.evaluate(() => (document.activeElement?.matches('select') === true ? 'select' : ''))).toBe('select');
    const over = await form.boundingBox();
    if (over === null) throw new Error('no box');
    expect(over.y).toBeGreaterThanOrEqual(first.y);
    expect(over.y).toBeLessThan(first.y + first.height);
    expect(await topOf(canvas), 'the popover').toBe(top);
    expect((await canvas.boundingBox())?.height, 'the popover').toBe(first.height);
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();
    // A refusal, then a hold: the canvas stays where it was.
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await topOf(canvas)).toBe(top);
    const companion = await companionOf(page);
    if (companion === undefined) throw new Error('no companion seat found');
    // One click: a press and its release sent apart may come more than 300 ms apart on a busy machine, which is no tap.
    await tapAt(page, companion);
    await expect(page.locator('#picker [role="status"] .sp-message')).toHaveText(text('companion.needsWheelchair'));
    expect(await topOf(canvas), 'a refusal').toBe(top);
    await holdNear(page, LOWER, { x: first.width / 2, y: first.height / 2 });
    await expect(cartItems(page)).toHaveCount(1);
    expect(await topOf(canvas), 'a hold').toBe(top);
    // The list of the same picker keeps Best available seats, its form and the key first: a refusal and a hold move
    // none of its rows.
    await page.getByRole('button', { name: text('view.list'), exact: true }).click();
    const list = page.locator('#picker .sp-list:not(.sp-map-view)');
    expect(await list.evaluate((root) => [...root.children].map((child) => child.className.split(' ')[0]))).toEqual(['sp-list-bar', 'sp-best-row', 'sp-best', 'sp-legend', 'sp-places', 'sp-cart', 'sp-foot']);
    const stalls = list.locator('button[data-place="S1"]');
    if ((await stalls.getAttribute('aria-expanded')) !== 'true') await stalls.click();
    await expect(list.locator('button[data-seat="S1-B-5"]')).toBeVisible();
    const rows = [0, 1, 2].map((index) => list.locator('.sp-row').nth(index));
    const tops = await Promise.all(rows.map(topOf));
    await list.locator('button[data-seat="S1-A-2"]').click();
    await expect(list.locator('[role="status"] .sp-message')).toHaveText(text('companion.needsWheelchair'));
    expect(await Promise.all(rows.map(topOf)), 'a refusal').toEqual(tops);
    const free = list.locator('button[data-seat="S1-B-5"]');
    await free.click();
    await expect(free).toHaveClass(/sp-seat--yours/);
    await expect(list.locator('.sp-cart li')).toHaveCount(2);
    expect(await Promise.all(rows.map(topOf)), 'a hold').toEqual(tops);
  });
}

test('on a phone at twice the size of text, Best available seats opens its popover under the bar and inside the canvas, and moves and grows nothing', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() => {
    const twice = (): boolean => {
      if (document.documentElement === null) return false;
      document.documentElement.style.fontSize = '200%';
      return true;
    };
    if (!twice()) new MutationObserver((_, observer) => twice() && observer.disconnect()).observe(document, { childList: true });
  });
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  const canvas = canvasOf(page);
  const cart = page.locator('#picker .sp-map-view .sp-cart');
  const opener = page.getByRole('button', { name: text('best.heading'), exact: true });
  const pop = page.locator('#picker .sp-best-pop');
  const before = { top: await topOf(canvas), height: (await canvas.boundingBox())?.height, cart: await topOf(cart) };
  await opener.click();
  await expect(pop.locator('.sp-best')).toBeVisible();
  // Nothing after it moves, and the canvas neither moves nor grows.
  expect(await topOf(canvas)).toBe(before.top);
  expect((await canvas.boundingBox())?.height).toBe(before.height);
  expect(await topOf(cart)).toBe(before.cart);
  // Under the button, and ending inside the canvas: what does not fit scrolls inside it.
  const boxes = await page.evaluate(() => {
    const of = (selector: string): DOMRect | undefined => document.querySelector(selector)?.getBoundingClientRect();
    const button = of('#picker .sp-best-open');
    const over = of('#picker .sp-best-pop');
    const under = of('#picker canvas');
    const element = document.querySelector('#picker .sp-best-pop');
    return button === undefined || over === undefined || under === undefined || element === null ? undefined : { button: button.bottom, top: over.top, bottom: over.bottom, canvas: under.bottom, scroll: element.scrollHeight, client: element.clientHeight };
  });
  if (boxes === undefined) throw new Error('no popover');
  expect(boxes.top).toBeGreaterThanOrEqual(boxes.button);
  expect(boxes.bottom).toBeLessThanOrEqual(boxes.canvas);
  expect(boxes.scroll).toBeGreaterThan(boxes.client);
});

for (const direction of ['ltr', 'rtl'] as const) {
  test(`on a page written ${direction === 'rtl' ? 'right to left' : 'left to right'}, the popover of Best available seats opens under it, its end where the button's is`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.addInitScript((dir) => {
      const set = (): boolean => {
        if (document.documentElement === null) return false;
        document.documentElement.dir = dir;
        return true;
      };
      if (!set()) new MutationObserver((_, observer) => set() && observer.disconnect()).observe(document, { childList: true });
    }, direction);
    await page.goto('/demo/?chart=theatre-50');
    await ready(page);
    await settledReads(page);
    await page.getByRole('button', { name: text('best.heading'), exact: true }).click();
    await expect(page.locator('#picker .sp-best-pop .sp-best')).toBeVisible();
    const boxes = await page.evaluate(() => {
      const of = (selector: string): DOMRect | undefined => document.querySelector(selector)?.getBoundingClientRect();
      const button = of('#picker .sp-best-open');
      const over = of('#picker .sp-best-pop');
      const map = document.querySelector('#picker .sp-map');
      return button === undefined || over === undefined || map === null ? undefined : { button: { left: button.left, right: button.right, bottom: button.bottom }, over: { left: over.left, right: over.right, top: over.top }, direction: getComputedStyle(map).direction };
    });
    if (boxes === undefined) throw new Error('no popover');
    expect(boxes.direction).toBe(direction);
    // The button at the end of the bar, which is the right in a page of left to right, the left in one of right to left;
    // the popover under it, its end at the button's end.
    const end = direction === 'rtl' ? 'left' : 'right';
    expect(direction === 'rtl' ? boxes.button.right < 600 : boxes.button.left > 600, 'the button at the end of the bar').toBe(true);
    expect(Math.abs(boxes.over[end] - boxes.button[end]), `the popover's ${end} edge and the button's`).toBeLessThanOrEqual(1);
    expect(boxes.over.top).toBeGreaterThanOrEqual(boxes.button.bottom);
  });
}

test("the popover of Best available seats closes when a style of the host's hides its button, the focus in it or on the button going to the heading of the cart", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  const opener = page.locator('#picker .sp-best-open');
  const pop = page.locator('#picker .sp-best-pop');
  const heading = page.locator('#picker .sp-map-view .sp-cart .sp-heading');
  const hide = (): Promise<unknown> => page.addStyleTag({ content: '#picker .sp-best-open { display: none; }' });
  const unhide = (): Promise<void> =>
    page.evaluate(() => {
      for (const element of [...document.querySelectorAll('style')].filter((style) => (style.textContent ?? '').includes('.sp-best-open { display: none; }'))) element.parentNode?.removeChild(element);
    });
  await opener.click();
  await expect(pop.locator('.sp-best')).toBeVisible();
  await expect(pop.locator('select')).toBeFocused();
  // A host's layout with a button of its own for the form hides the bar's: the popover goes with it.
  await hide();
  await expect(pop).toBeHidden();
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await expect(heading).toBeFocused();
  // The button back: the popover stays closed until it is pressed.
  await unhide();
  await expect(opener).toBeVisible();
  await expect(pop).toBeHidden();
  await opener.click();
  await expect(pop.locator('.sp-best')).toBeVisible();
  // Closed by the Escape key, which gives the focus back to the button: hidden then, the button hands the focus to the
  // heading of the cart, not to the page.
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await expect(opener).toBeFocused();
  await hide();
  await expect(opener).toBeHidden();
  await expect(heading).toBeFocused();
  await unhide();
  // Open, with the focus on the button: the popover closes, and the focus goes to the heading of the cart.
  await opener.click();
  await expect(pop.locator('.sp-best')).toBeVisible();
  await opener.focus();
  await expect(opener).toBeFocused();
  await hide();
  await expect(pop).toBeHidden();
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await expect(heading).toBeFocused();
});

test("a host's own button that takes the focus and calls openBestAvailable, as the docs write it, gets the focus back from the popover after a click of the mouse, in WebKit too, which gives a clicked button no focus", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  await page.addStyleTag({ content: '#picker .sp-best-open { display: none; }' });
  await page.evaluate(() => {
    const own = document.createElement('button');
    own.type = 'button';
    own.id = 'host-best';
    own.textContent = 'Best seats';
    own.addEventListener('click', () => {
      own.focus();
      window.demo?.pickers[0]?.openBestAvailable();
    });
    document.querySelector('#picker')?.before(own);
  });
  const own = page.locator('#host-best');
  const pop = page.locator('#picker .sp-best-pop');
  await own.click();
  await expect(pop.locator('.sp-best')).toBeVisible();
  await expect(pop.locator('select')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await expect(own).toBeFocused();
});

test("on a busy page, where the browser drops the focus of the hidden Best available seats before the observer tells of its box, the focus goes to the heading of the cart all the same", async ({ page }) => {
  // The observers of the page speak only while the test lets them: as a busy page's observer speaks late, after the
  // browser has dropped the focus of an element a style takes off the page, in a task of its own.
  await page.addInitScript(() => {
    const Real = window.ResizeObserver;
    const held = { value: false };
    (window as unknown as { observersHeld: typeof held }).observersHeld = held;
    window.ResizeObserver = class extends Real {
      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          if (!held.value) callback(entries, observer);
        });
      }
    };
  });
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  const opener = page.locator('#picker .sp-best-open');
  const pop = page.locator('#picker .sp-best-pop');
  const heading = page.locator('#picker .sp-map-view .sp-cart .sp-heading');
  const held = (value: boolean): Promise<void> =>
    page.evaluate((now) => {
      (window as unknown as { observersHeld: { value: boolean } }).observersHeld.value = now;
    }, value);
  // Closed, the focus on the button.
  await opener.focus();
  await held(true);
  await page.addStyleTag({ content: '#picker .sp-best-open { display: none; }' });
  await expect(opener).toBeHidden();
  await expect(heading).toBeFocused();
  // Open, the focus on the button: the popover closes too.
  await held(false);
  await page.evaluate(() => {
    for (const element of [...document.querySelectorAll('style')].filter((style) => (style.textContent ?? '').includes('.sp-best-open { display: none; }'))) element.parentNode?.removeChild(element);
  });
  await expect(opener).toBeVisible();
  await opener.click();
  await expect(pop.locator('.sp-best')).toBeVisible();
  await opener.focus();
  await held(true);
  await page.addStyleTag({ content: '#picker .sp-best-open { display: none; }' });
  await expect(heading).toBeFocused();
  await expect(pop).toBeHidden();
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
});

for (const direction of ['ltr', 'rtl'] as const) {
  test.describe(`with a finger, 390 CSS pixels wide, on a page written ${direction === 'rtl' ? 'right to left' : 'left to right'}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test("once a tap zooms the map, Best available seats and Show the whole map take two rows of the bar, both at its end", async ({ page }) => {
      await page.addInitScript((dir) => {
        const set = (): boolean => {
          if (document.documentElement === null) return false;
          document.documentElement.dir = dir;
          return true;
        };
        if (!set()) new MutationObserver((_, observer) => set() && observer.disconnect()).observe(document, { childList: true });
      }, direction);
      await page.goto('/demo/?chart=theatre-50');
      await ready(page);
      await settledReads(page);
      expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches), 'a coarse pointer').toBe(false);
      const fit = page.locator('#picker .sp-overlay-end .sp-fit');
      // The bar's end, and each button's: the right in a page of left to right, the left in one of right to left.
      const end = direction === 'rtl' ? 'left' : 'right';
      const edges = async (): Promise<{ bar: number; best: number; fit: number; bestTop: number; fitTop: number }> => {
        const [bar, best, button] = await page.evaluate(() =>
          ['#picker .sp-overlay', '#picker .sp-overlay-end .sp-best-open', '#picker .sp-overlay-end .sp-fit'].map((selector) => {
            const box = document.querySelector(selector)?.getBoundingClientRect();
            return box === undefined ? undefined : { left: box.left, right: box.right, top: box.top };
          }),
        );
        if (bar === undefined || best === undefined || button === undefined) throw new Error('no bar');
        return { bar: bar[end], best: best[end], fit: button[end], bestTop: best.top, fitTop: button.top };
      };
      // At the fit, Best available seats alone, at the bar's end.
      await expect(fit).toBeHidden();
      const fitted = await edges();
      expect(Math.abs(fitted.best - fitted.bar), `Best available seats at the ${end} of the bar, at the fit`).toBeLessThanOrEqual(1);
      // One finger's tap on the stalls zooms the map: Show the whole map comes, on a row of its own, as both do not fit
      // on one at this width; each sits at the bar's end.
      const stalls = await find(page, STALLS, { x: 180, y: 300 });
      const box = await canvasOf(page).boundingBox();
      if (box === null) throw new Error('the canvas has no box');
      await page.touchscreen.tap(box.x + stalls.x, box.y + stalls.y);
      await expect(fit).toBeVisible();
      const zoomed = await edges();
      expect(zoomed.fitTop, 'two rows').toBeGreaterThan(zoomed.bestTop);
      expect(Math.abs(zoomed.best - zoomed.bar), `Best available seats at the ${end} of the bar, zoomed`).toBeLessThanOrEqual(1);
      expect(Math.abs(zoomed.fit - zoomed.bar), `Show the whole map at the ${end} of the bar, zoomed`).toBeLessThanOrEqual(1);
    });
  });
}

/**
 * Has the line of the foot hold more than it shows, by a style that squeezes it, so that it is a stop of Tab; puts the
 * focus on it; then takes the style away, so that it shows all it holds and stops being one, with the focus on it.
 */
async function lineStopsBeingAStop(page: Page): Promise<void> {
  await expect(line(page)).not.toHaveText('');
  const squeeze = await page.addStyleTag({ content: '#picker .sp-map-line { max-height: 4px !important; overflow: auto !important; }' });
  await expect(line(page)).toHaveAttribute('tabindex', '0');
  await line(page).focus();
  await expect(line(page)).toBeFocused();
  await squeeze.evaluate((element) => element.parentNode?.removeChild(element));
  await expect(line(page)).not.toHaveAttribute('tabindex', '0');
}

test("with a mouse, where the line of the foot stops being a stop of Tab with the focus on it, the zoom group's Show the whole map takes the focus, not the page", async ({ page }) => {
  await page.goto('/demo/?chart=theatre-50');
  await ready(page);
  await settledReads(page);
  expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches), 'a fine pointer').toBe(true);
  const box = await canvasOf(page).boundingBox();
  if (box === null) throw new Error('the canvas has no box');
  // A seat held, which the line names; the mouse then off the map, so that the line names the seat held, not one under it.
  await holdNear(page, STALLS, { x: box.width / 2, y: box.height / 2 });
  await page.mouse.move(0, 0);
  await lineStopsBeingAStop(page);
  await expect(page.locator('#picker .sp-map-foot .sp-zoom .sp-zoom-fit')).toBeFocused();
});

test.describe('with a finger, 390 CSS pixels wide, at the fit', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const hostHides of [false, true]) {
    test(`where the line of the foot stops being a stop of Tab with the focus on it, ${hostHides ? "with a style of the host's that hides Best available seats, the heading of the cart" : 'Best available seats'} takes the focus, not the page`, async ({ page }) => {
      await page.goto('/demo/?chart=theatre-50');
      await ready(page);
      await settledReads(page);
      expect(await page.evaluate(() => matchMedia('(pointer: fine)').matches), 'a coarse pointer').toBe(false);
      const fit = page.locator('#picker .sp-overlay-end .sp-fit');
      const opener = page.locator('#picker .sp-overlay-end .sp-best-open');
      // A finger's tap zooms the map to a finger's pitch, and a second one on a seat names it on the line (a wheelchair
      // space asks first: the question is declined). The bar's Show the whole map puts the map back at the fit, where
      // neither that button nor the zoom group is shown, and the line keeps its words.
      const stalls = await find(page, STALLS, { x: 180, y: 300 });
      const box = await canvasOf(page).boundingBox();
      if (box === null) throw new Error('the canvas has no box');
      await page.touchscreen.tap(box.x + stalls.x, box.y + stalls.y);
      await expect(fit).toBeVisible();
      await page.waitForTimeout(800);
      const seat = await find(page, STALLS, { x: box.width / 2, y: box.height / 2 });
      await page.touchscreen.tap(box.x + seat.x, box.y + seat.y);
      await expect(line(page)).not.toHaveText('');
      await page.waitForTimeout(600);
      const decline = page.getByRole('button', { name: text('wheelchair.cancel'), exact: true });
      if (await decline.isVisible()) await decline.click();
      await fit.tap();
      await expect(fit).toBeHidden();
      await expect(page.locator('#picker .sp-map-foot .sp-zoom')).toBeHidden();
      await page.waitForTimeout(600);
      if (hostHides) {
        await page.addStyleTag({ content: '#picker .sp-best-open { display: none; }' });
        await expect(opener).toBeHidden();
      } else {
        await expect(opener).toBeVisible();
      }
      await lineStopsBeingAStop(page);
      await expect(hostHides ? page.locator('#picker .sp-map-view .sp-cart .sp-heading') : opener).toBeFocused();
    });
  }
});
