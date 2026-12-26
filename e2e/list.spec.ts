// The list mode in real browsers, Chromium and WebKit, on the pages of the
// built site: what the tests of the list in a document of jsdom cannot see.
// A purchase by keyboard alone; what axe finds; the content security policy
// of the embed page; the width of a phone and of a long name; two windows of
// one buyer; other buyers; the levels of a chart; and what a screen reader
// and the eye are given: the one live region, a line said twice, the
// browser's own message for a number out of range, the size of every
// control, the focus ring, forced colours and the contrast of a taken seat.
//
// Every word a test expects is a text of the strings, as the list says it
// with the defaults, or a name of the chart the page shows. (The arena is not
// imported here: the format's code reads its JSON in a way Node's loader of
// the tests refuses. Its one name a test needs is read from the page.)
//
// The keys: WebKit on macOS leaves buttons out of the order of Tab, as the
// system's setting does for Safari, unless Option is held. There the tests
// press Option and Tab, which a keyboard user of Safari presses; elsewhere
// Tab.
//
// Every page is opened in its list mode, `?view=list`; a page opens on the
// map otherwise, and the map has tests of its own (`map.spec.ts`).

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Chart } from '../src/format/index';
import { formatString, type StringKey } from '../src/picker/strings';

declare global {
  interface Window {
    /** What the page's content security policy refused, as a test heard it. */
    violations?: string[];
    /** Each time the list put lines into its status region: the nodes put in, and their texts. */
    sayings?: { nodes: Node[]; text: string }[];
    /** How many times an input was found invalid. */
    invalids?: number;
    /** At each frame from the page's start: where the heading button of section 101 is, and whether the cart says it is empty. */
    placeTops?: { top: number; settled: boolean }[];
  }
}

const text = (key: StringKey, vars: Record<string, string | number> = {}): string => formatString(undefined, key, vars);
const join = (...parts: string[]): string => parts.join(text('text.separator'));
const escaped = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A seat's name as the list says it: section, row, seat, then what follows (flags, state). */
const seatName = (section: string, row: string, seat: string, ...rest: string[]): string =>
  join(text('section.name', { name: section }), text('row.name', { name: row }), text('seat.name', { name: seat }), ...rest);

// The arena's seats: `S101-R2-1` is section 101, its second row (labelled B), seat 1. The last row, R15, has the
// wheelchair spaces (seats 1 and 2) and their companion seats (3 and 4); the other rows have no flagged seat.
const BALCONY = JSON.parse(readFileSync(new URL('../spec/v1/samples/balcony-2-levels.chart.json', import.meta.url), 'utf8')) as Chart;

/** The keys that move the focus forward and back, for this browser on this system. */
function keysOf(browserName: string): { forward: string; back: string } {
  const option = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+' : '';
  return { forward: `${option}Tab`, back: `${option}Shift+Tab` };
}

/** Presses `key` until the focus is on an element that matches `selector`. */
async function pressUntil(page: Page, key: string, selector: string, most = 60): Promise<void> {
  for (let presses = 0; presses < most; presses += 1) {
    await page.keyboard.press(key);
    if (await page.evaluate((wanted) => document.activeElement?.matches(wanted) === true, selector)) return;
  }
  throw new Error(`${most} presses of ${key} did not reach ${selector}`);
}

const message = (list: Locator): Locator => list.locator('[role="status"] .sp-message');
/** What the list itself said last in its status region, beside the store's message: a line each. */
const said = (list: Locator): Locator => list.locator('[role="status"] .sp-said > *');
const seat = (list: Locator, seatId: string): Locator => list.locator(`button[data-seat="${seatId}"]`);
const toggle = (list: Locator, placeId: string): Locator => list.locator(`button[data-place="${placeId}"]`);

/**
 * Waits for a picker to be settled: the places of the chart shown, and the store done with its first look for the
 * buyer's hold, which the cart says by being empty. A test acts on a page that no answer still to come changes.
 */
async function settled(list: Locator): Promise<void> {
  await expect(list.locator('button[data-place]').first()).toBeVisible({ timeout: 20_000 });
  await expect(list.getByText(text('cart.empty'), { exact: true })).toBeVisible();
}

/** A page of the site in its list mode. */
const listed = (address: string): string => `${address}${address.includes('?') ? '&' : '?'}view=list`;

/** Goes to a page of the site in its list mode and waits for its picker to be settled. */
async function visit(page: Page, address: string, picker = '#picker'): Promise<Locator> {
  await page.goto(listed(address));
  const list = page.locator(picker);
  await settled(list);
  return list;
}

/** Opens a section with a click on its heading button, and waits for its first seat. */
async function open(list: Locator, placeId: string, first: string): Promise<void> {
  await toggle(list, placeId).click();
  await expect(seat(list, first)).toBeVisible();
}

/** Holds a seat with a click, and waits for it to be the buyer's. */
async function hold(list: Locator, seatId: string): Promise<void> {
  await seat(list, seatId).click();
  await expect(seat(list, seatId)).toHaveClass(/sp-seat--yours/);
}

/** The hold calls the page's mock was sent, by method. */
const writes = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window.demo?.service.calls ?? []).map((call) => call.method).filter((method) => ['createHold', 'changeHold', 'releaseHold'].includes(method)));

/** Seconds from a text of `countdown.time` with the defaults, `9:58`. */
const secondsOf = (clock: string): number => {
  const [minutes, seconds] = clock.split(':').map(Number);
  return (minutes ?? NaN) * 60 + (seconds ?? NaN);
};

/** The contrast ratio of two colours in the form `rgb(r, g, b)`, as WCAG 2.1 defines it. */
function contrast(one: string, other: string): number {
  const luminance = (color: string): number => {
    const channels = (color.match(/\d+(?:\.\d+)?/g) ?? []).slice(0, 3).map(Number);
    if (channels.length !== 3) throw new Error(`not a colour: ${color}`);
    const [r, g, b] = channels.map((value) => {
      const unit = value / 255;
      return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a) as [number, number];
  return (light + 0.05) / (dark + 0.05);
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

test('a purchase by keyboard alone', async ({ page, browserName }) => {
  const { forward, back } = keysOf(browserName);
  const list = await visit(page, '/demo/');
  // The name of the arena's category UPPER, as the form offers it: the chart's own name, with no price.
  const upper = (await list.locator('select.sp-select option[value="UPPER"]').textContent()) ?? '';
  expect(upper).not.toBe('');

  // To the heading button of section 101, which opens it.
  await pressUntil(page, forward, 'button[data-place="S101"]');
  await page.keyboard.press('Enter');
  await expect(toggle(list, 'S101')).toHaveAttribute('aria-expanded', 'true');
  await expect(message(list)).toHaveText('');
  // That its seats are on their way is said, once; they are shown once its taken seats are read.
  await expect(said(list)).toHaveText([text('status.loading')]);
  await expect(seat(list, 'S101-R1-1')).toBeVisible();

  // The first seat of the section is the one of it in the order of Tab; the arrows go from seat to seat.
  await page.keyboard.press(forward);
  await expect(seat(list, 'S101-R1-1')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(seat(list, 'S101-R2-1')).toBeFocused();
  await expect(said(list)).toHaveText([text('status.loading')]);

  // Two seats held with Space: each is said once it is the buyer's, and the time left is shown.
  await page.keyboard.press('Space');
  await expect(said(list)).toHaveText([seatName('101', 'B', '1', text('seat.yours'))]);
  await expect(message(list)).toHaveText('');
  const timer = list.getByRole('timer', { name: text('countdown.label') });
  await expect(timer).toHaveText(/^\d+:\d\d$/);
  await page.keyboard.press('ArrowUp');
  await expect(seat(list, 'S101-R1-1')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(said(list)).toHaveText([seatName('101', 'A', '1', text('seat.yours'))]);
  await expect(message(list)).toHaveText('');
  await expect(list.locator('.sp-cart li')).toHaveCount(2);

  // The best two of the upper tier, from the form before the places: the category by its name's first letter, the
  // number with the arrow, Enter.
  await pressUntil(page, back, 'select.sp-select');
  await page.keyboard.type(upper.slice(0, 1));
  await expect(list.locator('select.sp-select')).toHaveValue('UPPER');
  await page.keyboard.press(forward);
  const quantity = list.getByLabel(text('best.quantity'), { exact: true });
  await expect(quantity).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(quantity).toHaveValue('2');
  await page.keyboard.press('Enter');
  const best = new RegExp(`${escaped(join(upper, text('seat.yours')))}$`);
  await expect(said(list)).toHaveText([best, best]);
  await expect(list.locator('.sp-cart li')).toHaveCount(4);

  // Everything given up from the cart, after the places.
  await pressUntil(page, forward, 'button.sp-release', 200);
  await expect(page.locator('button.sp-release')).toHaveText(text('cart.release'));
  await page.keyboard.press('Enter');
  await expect(said(list)).toHaveText([text('cart.empty')]);
  await expect(message(list)).toHaveText('');
  await expect(list.locator('.sp-cart li')).toHaveCount(0);
  await expect(timer).toBeHidden();
  expect(await writes(page)).toEqual(['createHold', 'changeHold', 'changeHold', 'releaseHold']);
});

test("the places do not move when the store's first look for the buyer's hold is answered", async ({ page }) => {
  await page.addInitScript(() => {
    window.placeTops = [];
    const look = (): void => {
      const button = document.querySelector('#picker button[data-place="S101"]');
      const empty = document.querySelector('#picker .sp-empty');
      if (button !== null) {
        const settled = empty !== null && empty.getClientRects().length > 0 && getComputedStyle(empty).visibility === 'visible';
        window.placeTops?.push({ top: button.getBoundingClientRect().top, settled });
      }
      if ((window.placeTops?.length ?? 0) < 600) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const list = await visit(page, '/demo/');
  await expect(list.getByText(text('cart.empty'), { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.placeTops?.filter((frame) => frame.settled).length ?? 0)).toBeGreaterThan(5);
  const frames = (await page.evaluate(() => window.placeTops)) ?? [];
  // The heading button was drawn before the look was answered, and it is where it was drawn first, frame after frame.
  expect(frames.filter((frame) => !frame.settled).length).toBeGreaterThan(0);
  expect([...new Set(frames.map((frame) => frame.top))]).toEqual([frames[0]?.top]);
});

test("the React component's box takes the height of its container, the list scrolling inside, and a class of the host's wins over it", async ({ page }) => {
  await visit(page, '/demo/');
  // The box as the component draws it, with picker.css as the page loads it: the class, no inline style of its own.
  const sizes = await page.evaluate(() => {
    const container = document.createElement('div');
    container.style.height = '300px';
    const box = document.createElement('div');
    box.className = 'sp-picker';
    const tall = document.createElement('div');
    tall.className = 'sp-list';
    tall.style.height = '2000px';
    box.append(tall);
    container.append(box);
    document.body.append(container);
    // The host's rule comes before picker.css, so that it wins by weight, and not by coming last.
    const style = document.createElement('style');
    style.textContent = '.host-box { height: 120px; }';
    document.head.prepend(style);
    const filled = { height: box.getBoundingClientRect().height, overflow: getComputedStyle(box).overflowY, scrolls: box.scrollHeight > box.clientHeight };
    box.classList.add('host-box');
    const hosted = box.getBoundingClientRect().height;
    container.remove();
    style.remove();
    return { ...filled, hosted };
  });
  expect(sizes).toEqual({ height: 300, overflow: 'auto', scrolls: true, hosted: 120 });
});

for (const font of FONTS) {
  test(`in the React component's box no control's focus ring is cut on any side, a control flush with the box's left edge included${font.name}`, async ({ page, browserName }) => {
    await inFont(page, font.family);
    const { forward } = keysOf(browserName);
    const list = await visit(page, '/react/?chart=balcony-2-levels', '#seats');
    // Every section open and a seat held: every kind of control is drawn. Each section is opened once the one before
    // shows its seats, so that what is measured is every section open and drawn. (A section on its way keeps the height
    // of its rows, so their coming moves no heading below it: a spec of its own holds that.)
    for (const button of await list.locator('button[data-place]').all()) {
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(list.locator('.sp-loading')).toHaveCount(0);
    }
    await hold(list, 'SL-B-3');
    // The ring of a control that has the focus of the keyboard: how far it reaches outside the control.
    await page.locator('h1').click();
    await pressUntil(page, forward, '#seats button[data-place="SL"]');
    const ring = await page.evaluate(() => {
      const active = document.activeElement as Element;
      const style = getComputedStyle(active);
      return { visible: active.matches(':focus-visible'), reach: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset) };
    });
    expect(ring.visible).toBe(true);
    expect(ring.reach).toBeGreaterThan(0);
    /** The sides on which a control's ring would be cut by the box, which clips at the edge of its padding. */
    const cutOf = (reach: number, only: 'all' | 'active') =>
      list.evaluate(
        (root, [far, which]) => {
          const box = root.querySelector('.sp-picker') as HTMLElement;
          const outer = box.getBoundingClientRect();
          const port = { left: outer.left + box.clientLeft, top: outer.top + box.clientTop, right: outer.left + box.clientLeft + box.clientWidth, bottom: outer.top + box.clientTop + box.clientHeight };
          const content = port.left + parseFloat(getComputedStyle(box).paddingLeft);
          // The controls, and what the list may put the focus on itself (the cart's heading, the question).
          const controls = which === 'active' ? [document.activeElement as Element] : [...box.querySelectorAll('button, input, select, [tabindex]')];
          const cut: string[] = [];
          let flush = 0;
          let measured = 0;
          // The controls the view does not hide: each is to have a box, and be measured.
          const shown = controls.filter((element) => element.closest('[hidden]') === null).length;
          for (const control of controls.filter((element) => element.getClientRects().length > 0)) {
            measured += 1;
            const edge = control.getBoundingClientRect();
            if (Math.abs(edge.left - content) < 0.5) flush += 1;
            // Above and below, only for a control in view: one that is scrolled away is not seen at all.
            const seen = edge.top >= port.top && edge.bottom <= port.bottom;
            const sides = [
              edge.left - (far as number) < port.left - 0.01 ? 'left' : '',
              edge.right + (far as number) > port.right + 0.01 ? 'right' : '',
              seen && edge.top - (far as number) < port.top - 0.01 ? 'top' : '',
              seen && edge.bottom + (far as number) > port.bottom + 0.01 ? 'bottom' : '',
            ].filter((side) => side !== '');
            if (sides.length > 0) cut.push(`${control.tagName.toLowerCase()} ${(control.getAttribute('aria-label') ?? control.textContent ?? '').slice(0, 40)}: ${sides.join(' ')}`);
          }
          return { shown, measured, flush, cut };
        },
        [reach, only] as const,
      );
    // At rest, every control there is. Every section is still open and every seat of the chart drawn: a section closed
    // or loading again is said as such here, not as a short count. Each control the view does not hide is measured,
    // and they are at least the chart's seats, so that an empty box cannot pass.
    const seatsOfChart = BALCONY.levels.flatMap((level) => level.sections ?? []).flatMap((section) => section.rows.flatMap((row) => row.seats)).length;
    await expect(list.locator('button[data-place][aria-expanded="false"]')).toHaveCount(0);
    await expect(list.locator('.sp-loading')).toHaveCount(0);
    await expect(list.locator('button[data-seat]')).toHaveCount(seatsOfChart);
    const still = await cutOf(ring.reach, 'all');
    expect(still.measured).toBe(still.shown);
    expect(still.measured).toBeGreaterThanOrEqual(seatsOfChart);
    expect(still.flush).toBeGreaterThan(0);
    expect(still.cut).toEqual([]);
    // With the keyboard: each stop of the box in turn, scrolled into view by the browser, shows the whole of its ring.
    const cut: string[] = [];
    let stops = 0;
    let scrolled = 0;
    for (; stops < 40; stops += 1) {
      if (!(await page.evaluate(() => document.querySelector('#seats .sp-picker')?.contains(document.activeElement) === true))) break;
      cut.push(...(await cutOf(ring.reach, 'active')).cut);
      scrolled = Math.max(scrolled, await list.locator('.sp-picker').evaluate((box) => box.scrollTop));
      await page.keyboard.press(forward);
    }
    // The stops of the box from its first heading button on, and far enough down that the box scrolled to show them.
    expect(stops).toBeGreaterThan(5);
    expect(scrolled).toBeGreaterThan(0);
    expect(cut).toEqual([]);
    // Scrolled to the nearest edge of the box, as a browser may scroll the focus into view: from the top to the last
    // control, and from the bottom to the first. The room is kept at the edge too.
    for (const end of ['last', 'first'] as const) {
      const moved = await list.evaluate((root, which) => {
        const box = root.querySelector('.sp-picker') as HTMLElement;
        // Not the foot's: it stays in sight at the bottom of the box, so that no scroll ever brings its controls to it.
        const controls = [...box.querySelectorAll<HTMLElement>('button, input, select')].filter((element) => element.getClientRects().length > 0 && element.closest('.sp-foot') === null);
        const control = which === 'last' ? controls[controls.length - 1] : controls[0];
        box.scrollTop = which === 'last' ? 0 : box.scrollHeight;
        const before = box.scrollTop;
        control?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        control?.focus({ preventScroll: true });
        return box.scrollTop !== before;
      }, end);
      expect(moved, end).toBe(true);
      expect((await cutOf(ring.reach, 'active')).cut, end).toEqual([]);
    }
  });
}

test('axe finds no WCAG 2.1 A or AA violation on the demo in list mode', async ({ page }) => {
  const list = await visit(page, '/demo/');
  await open(list, 'S101', 'S101-R1-1');
  await hold(list, 'S101-R1-1');
  const scan = async (): Promise<{ id: string; targets: string[] }[]> => {
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    return results.violations.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(' ')) }));
  };
  // A section open, a seat held and its countdown shown.
  expect(await scan()).toEqual([]);
  // The question before a wheelchair space is held, open.
  await seat(list, 'S101-R15-1').click();
  await expect(list.locator('.sp-question')).toBeVisible();
  expect(await scan()).toEqual([]);
});

// Where the map is unavailable: not yet (NOT_FOUND, which the store reads again by itself five seconds later), for good
// (BAD_REQUEST on that read, with a way to try again), and after Try again meets NOT_FOUND (the focus on the notice).
// The page's mock refuses the next reads of the map with these codes, in turn; the map is read at every third poll,
// within six seconds. The NOT_FOUNDs that follow keep the map not available for long enough to scan it.
for (const { state, codes, tryAgain } of [
  { state: 'not yet', codes: ['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'], tryAgain: false },
  { state: 'for good', codes: ['NOT_FOUND', 'BAD_REQUEST'], tryAgain: false },
  { state: 'after Try again meets NOT_FOUND', codes: ['NOT_FOUND', 'BAD_REQUEST', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'], tryAgain: true },
]) {
  test(`axe finds no WCAG 2.1 A or AA violation on the demo in list mode where the map is unavailable, ${state}`, async ({ page }) => {
    const list = await visit(page, '/demo/?chart=theatre-50');
    await page.evaluate((all) => {
      for (const code of all) window.demo?.service.failNext('readMap', { ok: false, code });
    }, codes);
    const retry = list.getByRole('button', { name: text('status.retry'), exact: true });
    await expect(message(list)).toHaveText(text(state === 'not yet' ? 'code.NOT_FOUND' : 'code.BAD_REQUEST'), { timeout: 20_000 });
    if (tryAgain) {
      await retry.click();
      await expect(message(list)).toHaveText(text('code.NOT_FOUND'));
      await expect(list.locator('.sp-notice')).toBeFocused();
    }
    // Try again is offered only for good.
    await expect(retry).toHaveCount(state === 'for good' ? 1 : 0);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(' ')) }))).toEqual([]);
    // Scanned while it was so.
    await expect(message(list)).toHaveText(text(state === 'for good' ? 'code.BAD_REQUEST' : 'code.NOT_FOUND'));
  });
}

test('the embed page raises no securitypolicyviolation event while a seat is held and released', async ({ page }) => {
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener('securitypolicyviolation', (event) => window.violations?.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  const list = await visit(page, '/embed/');
  // The picker's styles are loaded: a seat has the border picker.css gives it.
  await open(list, 'S101', 'S101-R1-1');
  expect(await seat(list, 'S101-R1-1').evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe('2px');
  await hold(list, 'S101-R1-1');
  await expect(list.locator('.sp-cart li')).toHaveCount(1);
  await list.locator('button.sp-release').click();
  await expect(list.locator('.sp-cart li')).toHaveCount(0);
  await expect(said(list)).toHaveText([text('cart.empty')]);
  expect(await page.evaluate(() => window.violations)).toEqual([]);
  // The policy is in force, and the listener hears it: a style element of the page's own is refused.
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = 'main { outline: 1px solid; }';
    document.head.append(style);
  });
  await expect.poll(() => page.evaluate(() => window.violations?.length)).toBe(1);
});

test('at 320 CSS pixels the list has no horizontal scroll with the Persian sample club-12-fa, nor with a section renamed to a label of 100 code points', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const long = 'W'.repeat(100);
  expect([...long]).toHaveLength(100);
  // The Persian name of the first section, and the long one in its place; with each, the Latin name of the second.
  for (const [address, names, rightToLeft] of [
    ['/demo/?chart=club-12-fa', ['نیم‌طبقه', 'Circle'], true],
    [`/demo/?chart=club-12-fa&rename=${encodeURIComponent(long)}`, [long, 'Circle'], false],
  ] as const) {
    const list = await visit(page, address);
    // Every section and table open, and a seat held, so that every kind of label is drawn.
    for (const button of await list.locator('button[data-place]').all()) await button.click();
    await expect(list.locator('.sp-loading')).toHaveCount(0);
    await hold(list, 'S1-B-1');
    for (const name of names) await expect(list.locator('.sp-section-name', { hasText: name })).toHaveCount(1);
    const widths = await page.evaluate(() => {
      const root = document.scrollingElement as Element;
      return { scroll: root.scrollWidth, client: root.clientWidth };
    });
    expect(widths.scroll, address).toBeLessThanOrEqual(widths.client);
    // Every label takes its direction from its own text: from the first letter of it, where it has one.
    const labels = await list.evaluate((root) =>
      [...root.querySelectorAll('[dir="auto"]')]
        .filter((element) => element.getClientRects().length > 0)
        .map((element) => ({ text: element.textContent ?? '', direction: getComputedStyle(element).direction, right: element.getBoundingClientRect().right })),
    );
    const lettered = labels.filter((label) => /\p{L}/u.test(label.text));
    expect(lettered.length).toBeGreaterThan(10);
    for (const label of lettered) {
      const first = label.text.match(/\p{L}/u)?.[0] ?? '';
      expect(label.direction, label.text).toBe(/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(first) ? 'rtl' : 'ltr');
      expect(label.right, label.text).toBeLessThanOrEqual(widths.client);
    }
    // With the Persian name, the labels that begin with it read from right to left: the heading, the cart. A row is
    // named by `row.name`, `Row …`, which begins in English with the defaults, so it reads from left to right.
    expect(lettered.some((label) => label.direction === 'rtl')).toBe(rightToLeft);
  }
});

test("on the two-picker page, after Pay in the first, a tap in the second shows the countdown of the first's hold and its release button, and after the release the second can hold", async ({ page }) => {
  await page.goto(listed('/two/'));
  const first = page.locator('#first');
  const second = page.locator('#second');
  await settled(first);
  await settled(second);
  await open(first, 'S101', 'S101-R1-1');
  await hold(first, 'S101-R1-1');
  await page.locator('#first-pay').click();
  await expect(page.locator('#first-note')).not.toHaveText('');
  const payment = await page.evaluate(async () => {
    const held = window.demo?.pickers[0]?.getHold();
    const read = held === undefined || held === null ? undefined : await window.demo?.service.adapter('buyer').readHold(held.holdId);
    return read?.ok === true ? { state: read.value.state, left: read.value.expiresAt - read.value.now } : null;
  });
  expect(payment?.state).toBe('locked');

  await open(second, 'S101', 'S101-R1-1');
  await seat(second, 'S101-R1-5').click();
  await expect(message(second)).toHaveText(text('code.HOLD_IN_PAYMENT'));
  const other = second.getByRole('group', { name: text('other.heading') });
  await expect(other).toBeVisible();
  const clock = other.getByRole('timer', { name: text('countdown.label') });
  await expect(clock).toHaveText(/^\d+:\d\d$/);
  // The time of the first window's hold, as the service gave it when the payment began, less the seconds since.
  const shown = secondsOf((await clock.textContent()) ?? '');
  expect(shown).toBeLessThanOrEqual(payment?.left ?? -1);
  expect(shown).toBeGreaterThan((payment?.left ?? 0) - 15);
  const release = other.getByRole('button', { name: text('other.release') });
  await expect(release).toBeVisible();
  expect(await second.locator('.sp-cart li').count()).toBe(0);

  await release.click();
  await expect(other).toBeHidden();
  await seat(second, 'S101-R1-5').click();
  await expect(seat(second, 'S101-R1-5')).toHaveClass(/sp-seat--yours/);
  await expect(said(second)).toHaveText([seatName('101', 'A', '5', text('seat.yours'))]);
  await expect(second.locator('.sp-cart li')).toHaveCount(1);
});

test('on the two-picker page, a section drawn in the first leaves the focus on the seat of the second that has it', async ({ page }) => {
  await page.goto(listed('/two/'));
  const first = page.locator('#first');
  const second = page.locator('#second');
  await settled(first);
  await settled(second);
  await open(second, 'S101', 'S101-R1-1');
  await seat(second, 'S101-R1-5').focus();
  await expect(seat(second, 'S101-R1-5')).toBeFocused();
  // The first opens the same section by a click of the script, which moves no focus: its rows are drawn, its own
  // S101-R1-5 among them.
  await toggle(first, 'S101').evaluate((button: HTMLElement) => button.click());
  await expect(seat(first, 'S101-R1-5')).toBeVisible();
  await expect(seat(second, 'S101-R1-5')).toBeFocused();
});

test('with ?others=on a refused seat is announced and shown taken', async ({ page }) => {
  const list = await visit(page, '/demo/?others=on');
  await open(list, 'S101', 'S101-R1-1');
  // A seat of section 101 that another buyer took, and that the list still shows as free, pressed in the same turn of
  // the page as it is found: the page runs one thing at a time, so the list cannot learn of the seat between the two,
  // and the press reaches the service, which refuses it. That is why the press is a click of the script here, and not
  // a key: a key pressed by Playwright comes in a later turn, when the list may have learned of the seat already. The
  // keys are the two keyboard tests'.
  const found = await page.waitForFunction(
    () => {
      for (const seatId of [...(window.demo?.othersTook ?? [])].reverse()) {
        if (!seatId.startsWith('S101-') || /-R15-[1-4]$/.test(seatId)) continue;
        const button = document.querySelector<HTMLButtonElement>(`#picker button[data-seat="${seatId}"]`);
        if (button?.classList.contains('sp-seat--free') !== true) continue;
        button.focus();
        button.click();
        return seatId;
      }
      return null;
    },
    undefined,
    { timeout: 30_000 },
  );
  const seatId = (await found.jsonValue()) as string;
  await expect(message(list)).toHaveText(text('code.SEAT_NOT_AVAILABLE'));
  await expect(seat(list, seatId)).toHaveClass(/sp-seat--taken/);
  const taken = new RegExp(`${escaped(join(text('seat.taken')))}$`);
  await expect(seat(list, seatId)).toHaveAttribute('aria-label', taken);
  await expect(said(list).last()).toHaveText(taken);
  await expect(list.locator('.sp-cart li')).toHaveCount(0);
  // The press reached the service, which refused it: the list had not learned yet that the seat was gone.
  const sent = await page.evaluate((id) => (window.demo?.service.calls ?? []).filter((call) => call.method === 'createHold' && JSON.stringify(call.args[0]).includes(id)), seatId);
  expect(sent).toHaveLength(1);
});

test('with ?chart=balcony-2-levels the list has the two level headings and a seat of the balcony can be held by keyboard', async ({ page, browserName }) => {
  const { forward } = keysOf(browserName);
  const list = await visit(page, '/demo/?chart=balcony-2-levels');
  const levels = BALCONY.levels.map((level) => text('level.name', { name: level.name }));
  expect(levels).toHaveLength(2);
  for (const name of levels) await expect(list.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
  const balcony = BALCONY.levels[1]?.sections?.[0];
  if (balcony === undefined) throw new Error('the sample has no section on its second level');
  const first = balcony.rows[0]?.seats[0];
  if (first === undefined) throw new Error('the section has no seat');
  await pressUntil(page, forward, `button[data-place="${balcony.id}"]`);
  await page.keyboard.press('Enter');
  await expect(seat(list, first.id)).toBeVisible();
  await page.keyboard.press(forward);
  await expect(seat(list, first.id)).toBeFocused();
  await page.keyboard.press('Space');
  await expect(said(list)).toHaveText([seatName(balcony.name, balcony.rows[0]?.label ?? '', first.label, text('seat.yours'))]);
  await expect(list.locator('.sp-cart li')).toHaveCount(1);
});

test('the countdown is not a live region, and the status region is the only one', async ({ page, browserName }) => {
  const list = await visit(page, '/demo/');
  await open(list, 'S101', 'S101-R1-1');
  await hold(list, 'S101-R1-1');
  const timer = list.getByRole('timer', { name: text('countdown.label') });
  await expect(timer).toHaveText(/^\d+:\d\d$/);
  const live = await page.evaluate(() => [...document.querySelectorAll('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]')].map((element) => element.className));
  expect(live).toEqual(['sp-status']);
  await expect(timer).toHaveAttribute('aria-live', 'off');
  expect(await timer.evaluate((element) => element.closest('[aria-live]:not([aria-live="off"]), [role="status"]') === null)).toBe(true);
  if (browserName === 'chromium') {
    // What the browser hands a screen reader: one node that is live, the status region.
    const cdp = await page.context().newCDPSession(page);
    const tree = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: { role?: { value?: string }; properties?: { name: string; value: { value?: unknown } }[] }[] };
    const livelyNodes = tree.nodes.filter((node) => node.properties?.some((property) => property.name === 'live' && property.value.value !== 'off'));
    expect(livelyNodes.map((node) => node.role?.value)).toEqual(['status']);
    expect(tree.nodes.some((node) => node.role?.value === 'timer')).toBe(true);
  }
});

test('a line said twice in a row reaches the status region as a new node both times', async ({ page }) => {
  const list = await visit(page, '/demo/');
  await page.evaluate(() => window.demo?.service.takeAsOther(['S101-R1-1']));
  await open(list, 'S101', 'S101-R1-1');
  await expect(seat(list, 'S101-R1-1')).toHaveClass(/sp-seat--taken/);
  await list.locator('[role="status"] .sp-said').evaluate((region) => {
    window.sayings = [];
    new MutationObserver((records) => {
      for (const record of records) if (record.addedNodes.length > 0) window.sayings?.push({ nodes: [...record.addedNodes], text: [...record.addedNodes].map((node) => node.textContent).join('\n') });
    }).observe(region, { childList: true });
  });
  // A press on a seat that is taken changes nothing: each press is answered, the second and the third alike. The seat
  // is aria-disabled, which a click of Playwright's waits on for ever, so it is pressed as a keyboard user does.
  await seat(list, 'S101-R1-1').focus();
  for (let presses = 1; presses <= 3; presses += 1) {
    await page.keyboard.press('Space');
    await expect.poll(() => page.evaluate(() => window.sayings?.length)).toBe(presses);
  }
  const outcome = await page.evaluate(() => {
    const [, second, third] = window.sayings ?? [];
    return {
      texts: [second?.text, third?.text],
      fresh: second !== undefined && third !== undefined && third.nodes.every((node) => !second.nodes.includes(node)),
      inRegion: third?.nodes.every((node) => node.isConnected && node.parentElement?.closest('[role="status"]') !== null),
    };
  });
  const name = seatName('101', 'A', '1', text('seat.taken'));
  expect(outcome.texts[0]).toBe(outcome.texts[1]);
  const lines = outcome.texts[1]?.split('\n') ?? [];
  expect(lines[lines.length - 1]).toBe(name);
  expect(outcome.fresh).toBe(true);
  expect(outcome.inRegion).toBe(true);
});

test("a number out of range in the best-available form shows the browser's own message, and nothing is sent", async ({ page }) => {
  const list = await visit(page, '/demo/');
  const quantity = list.getByLabel(text('best.quantity'), { exact: true });
  await quantity.evaluate((input) => {
    window.invalids = 0;
    input.addEventListener('invalid', () => {
      window.invalids = (window.invalids ?? 0) + 1;
    });
  });
  const most = Number(await quantity.getAttribute('max'));
  expect(most).toBeGreaterThan(0);
  await quantity.fill(String(most + 91));
  await quantity.press('Enter');
  await expect.poll(() => page.evaluate(() => window.invalids)).toBeGreaterThan(0);
  const validity = await quantity.evaluate((input: HTMLInputElement) => ({ overflow: input.validity.rangeOverflow, message: input.validationMessage }));
  expect(validity.overflow).toBe(true);
  expect(validity.message).not.toBe('');
  // The button too.
  await list.getByRole('button', { name: text('best.submit') }).click();
  // Nothing is sent, now or a moment later; nothing is held, and the list says nothing.
  await page.waitForTimeout(500);
  expect(await writes(page)).toEqual([]);
  await expect(list.locator('.sp-cart li')).toHaveCount(0);
  await expect(message(list)).toHaveText('');
  await expect(said(list)).toHaveCount(0);
});

test('at a phone width every seat button and control is at least 44 by 44 CSS pixels', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const list = await visit(page, '/demo/');
  await open(list, 'S101', 'S101-R1-1');
  await hold(list, 'S101-R1-1');
  // The question before a wheelchair space, open, so that its two answers are measured too.
  await seat(list, 'S101-R15-1').click();
  await expect(list.locator('.sp-question')).toBeVisible();
  const measured = await list.evaluate((root) =>
    [...root.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')]
      .filter((element) => element.getClientRects().length > 0)
      .map((element) => {
        const box = element.getBoundingClientRect();
        return { what: `${element.tagName.toLowerCase()}.${element.className} ${element.getAttribute('aria-label') ?? element.textContent ?? ''}`.slice(0, 80), width: box.width, height: box.height };
      }),
  );
  expect(measured.length).toBeGreaterThan(300);
  expect(measured.filter((control) => control.width < 44 || control.height < 44)).toEqual([]);
});

test('the focused seat has a visible focus ring', async ({ page, browserName }) => {
  const { forward, back } = keysOf(browserName);
  const list = await visit(page, '/demo/');
  await toggle(list, 'S101').focus();
  await page.keyboard.press('Enter');
  await expect(seat(list, 'S101-R1-1')).toBeVisible();
  await page.keyboard.press(forward);
  const first = seat(list, 'S101-R1-1');
  await expect(first).toBeFocused();
  const ring = await first.evaluate((element) => {
    const style = getComputedStyle(element);
    return { visible: element.matches(':focus-visible'), style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor, background: getComputedStyle(element).backgroundColor };
  });
  expect(ring).toMatchObject({ visible: true, style: 'solid', width: '3px' });
  expect(contrast(ring.color, ring.background)).toBeGreaterThanOrEqual(3);
  // And on the screen: the seat and its surroundings look otherwise with the focus than without it.
  const box = await first.boundingBox();
  if (box === null) throw new Error('the seat has no box');
  const clip = { x: Math.max(0, box.x - 6), y: Math.max(0, box.y - 6), width: box.width + 12, height: box.height + 12 };
  const focused = await page.screenshot({ clip });
  await page.keyboard.press(back);
  await expect(first).not.toBeFocused();
  const unfocused = await page.screenshot({ clip });
  expect(focused.equals(unfocused)).toBe(false);
});

test("under forced colours the taken seat and the buyer's seat are told apart", async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Playwright emulates forced colours in Chromium only');
  await page.emulateMedia({ forcedColors: 'active' });
  const list = await visit(page, '/demo/');
  expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
  await page.evaluate(() => window.demo?.service.takeAsOther(['S101-R1-3']));
  await open(list, 'S101', 'S101-R1-1');
  await hold(list, 'S101-R2-1');
  await expect(seat(list, 'S101-R1-3')).toHaveClass(/sp-seat--taken/);
  const look = (seatId: string) =>
    seat(list, seatId).evaluate((element) => {
      const style = getComputedStyle(element);
      return { border: style.borderTopStyle, color: style.borderTopColor, line: style.textDecorationLine, weight: style.fontWeight };
    });
  const [free, taken, yours] = [await look('S101-R2-2'), await look('S101-R1-3'), await look('S101-R2-1')];
  expect(free.border).toBe('solid');
  expect(taken).toMatchObject({ border: 'dashed', line: 'line-through' });
  expect(yours).toMatchObject({ border: 'double', weight: '700' });
  // The colours the system gives each: the buyer's seat in the colour of a selection, the taken one greyed.
  expect(yours.color).not.toBe(free.color);
  expect(taken.color).not.toBe(free.color);
  expect(taken.color).not.toBe(yours.color);
});

test("under forced colours the mark of a wheelchair space keeps its figure, and the list's key is drawn in the system's colours, as the seats are", async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Playwright emulates forced colours in Chromium only');
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
  const list = await visit(page, '/demo/?chart=theatre-50');
  await open(list, 'S1', 'S1-A-1');
  await hold(list, 'S1-B-3');
  // The mark before the space's number: its disc in the button's text colour, its figure cut out in the button's own.
  const mark = await seat(list, 'S1-A-1').evaluate((element) => {
    const style = getComputedStyle(element);
    return { text: style.color, ground: style.backgroundColor, fills: [...element.querySelectorAll('.sp-seat-glyph path')].map((path) => getComputedStyle(path).fill).filter((fill) => fill !== 'none') };
  });
  expect(mark.text).not.toBe(mark.ground);
  expect(mark.fills).toEqual([mark.text, mark.ground]);
  // The key: every colour it paints is one of the system's, never the theme's; the buyer's mark in the colour of the
  // buyer's seat, and a wheelchair space's disc and figure in the list's text and ground, as the map's key draws them.
  const key = await list.locator('.sp-list > .sp-legend').evaluate((legend) => {
    const probe = document.createElement('span');
    probe.style.setProperty('forced-color-adjust', 'none');
    document.body.append(probe);
    const system = ['Canvas', 'CanvasText', 'Highlight', 'GrayText'].map((colour) => {
      probe.style.setProperty('color', colour);
      return getComputedStyle(probe).color;
    });
    probe.remove();
    const owner = getComputedStyle(legend.closest('.sp-list') as Element);
    const items = [...legend.querySelectorAll('.sp-legend-item')].map((item) => ({
      words: item.textContent ?? '',
      fills: [...item.querySelectorAll('path')].map((path) => getComputedStyle(path).fill).filter((fill) => fill !== 'none'),
      paints: [...item.querySelectorAll('path')].flatMap((path) => [getComputedStyle(path).fill, getComputedStyle(path).stroke]).filter((paint) => paint !== 'none'),
    }));
    return { system, text: owner.color, ground: owner.backgroundColor, items };
  });
  const yours = await seat(list, 'S1-B-3').evaluate((element) => getComputedStyle(element).borderTopColor);
  const entry = (words: string) => key.items.find((item) => item.words === words);
  for (const item of key.items) for (const paint of item.paints) expect(key.system, `${item.words}: ${paint}`).toContain(paint);
  expect(entry(text('seat.yours'))?.fills[0]).toBe(yours);
  expect(entry(text('seat.wheelchair'))?.fills).toEqual([key.text, key.ground]);
});

test('the border of a taken seat has a contrast of at least 3:1 against its background', async ({ page }) => {
  const list = await visit(page, '/demo/');
  await page.evaluate(() => window.demo?.service.takeAsOther(['S101-R1-3']));
  await open(list, 'S101', 'S101-R1-1');
  await expect(seat(list, 'S101-R1-3')).toHaveClass(/sp-seat--taken/);
  const colours = await seat(list, 'S101-R1-3').evaluate((element) => ({
    border: getComputedStyle(element).borderTopColor,
    seat: getComputedStyle(element).backgroundColor,
    list: getComputedStyle(element.closest('.sp-list') as Element).backgroundColor,
  }));
  expect(contrast(colours.border, colours.seat), JSON.stringify(colours)).toBeGreaterThanOrEqual(3);
  expect(contrast(colours.border, colours.list), JSON.stringify(colours)).toBeGreaterThanOrEqual(3);
});

test("the list's key keeps the gap of the list's parts below Best available seats, the form shown or hidden, and the map's key in its foot keeps none", async ({ page }) => {
  const list = await visit(page, '/demo/?chart=theatre-50');
  const row = list.locator('.sp-best-row');
  // The gap between the key and what is shown above it: the form, or the row where the form is hidden.
  const gap = (): Promise<{ margin: string; gap: number }> =>
    list.locator('.sp-list > .sp-legend').evaluate((key) => {
      const form = key.parentElement?.querySelector(':scope > .sp-best') as HTMLElement;
      const above = form.hidden ? (key.parentElement?.querySelector(':scope > .sp-best-row') as HTMLElement) : form;
      return { margin: getComputedStyle(key).marginTop, gap: key.getBoundingClientRect().top - above.getBoundingClientRect().bottom };
    });
  const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  const shown = await gap();
  expect(shown.margin).toBe(`${0.75 * rem}px`);
  expect(shown.gap).toBeGreaterThanOrEqual(0.75 * rem - 0.5);
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  const hidden = await gap();
  expect(hidden.gap, JSON.stringify(hidden)).toBeGreaterThanOrEqual(0.75 * rem - 0.5);
  // The map's key sits in the row of its foot, with no margin of its own.
  await page.goto('/demo/?chart=theatre-50');
  const foot = page.locator('#picker .sp-map-foot .sp-legend');
  await expect(foot).toBeVisible({ timeout: 20_000 });
  expect(await foot.evaluate((key) => getComputedStyle(key).marginTop)).toBe('0px');
});

test('with ?split=on a section whose read gets no answer stays open, says so, and shows its seats once a read is answered', async ({ page }) => {
  const list = await visit(page, '/demo/?split=on&section-failures=3');
  await toggle(list, 'S101').click();
  await expect(list.locator('.sp-loading')).toHaveText(text('status.loading'));
  // The three sends of the open got no answer: the code's text is said, and the section stays open.
  await expect(message(list)).toHaveText(text('code.NETWORK'));
  await expect(toggle(list, 'S101')).toHaveAttribute('aria-expanded', 'true');
  // The poll reads it again, a while later, and is answered.
  await expect(seat(list, 'S101-R1-1')).toBeVisible({ timeout: 20_000 });
  await expect(message(list)).toHaveText('');
  const reads = await page.evaluate(() => (window.demo?.service.calls ?? []).filter((call) => call.method === 'readChartSection').map((call) => call.args[1]));
  expect(reads.length).toBeGreaterThanOrEqual(4);
  expect(new Set(reads)).toEqual(new Set(['S101']));
});

test("with the reads of a section's taken seats failing, the list shows it loading, with no seat to press, until a read is answered", async ({ page }) => {
  const list = await visit(page, '/demo/?chart=theatre-50');
  await page.evaluate(() => {
    window.demo?.service.takeAsOther(['S1-B-3']);
    for (let at = 0; at < 2; at += 1) window.demo?.service.failNext('readSectionTaken', { ok: false, code: 'NETWORK' });
  });
  await toggle(list, 'S1').click();
  await expect(toggle(list, 'S1')).toHaveAttribute('aria-expanded', 'true');
  await expect(list.locator('.sp-loading')).toHaveText(text('status.loading'));
  await page.waitForTimeout(1_000);
  expect(await list.locator('button[data-seat]').count()).toBe(0);
  expect(await writes(page)).toEqual([]);
  // The poll reads it again, and is answered: the seats, the one another buyer took as taken.
  await expect(seat(list, 'S1-B-3')).toBeVisible({ timeout: 20_000 });
  await expect(seat(list, 'S1-B-3')).toHaveClass(/sp-seat--taken/);
  await expect(list.locator('.sp-loading')).toHaveCount(0);
  expect(await writes(page)).toEqual([]);
});

/** The top of an element from the top of the document, in CSS pixels: what a scroll of the page does not change. */
const topOf = (locator: Locator): Promise<number> => locator.evaluate((element) => element.getBoundingClientRect().top + window.scrollY);

/**
 * Whether an element is on the screen, and clear of the foot of its view (above its top, where the foot has a height).
 * A browser scrolls a control that took the keyboard's focus into view at a frame of its own, WebKit some frames after
 * the key on a busy machine: a test asks this until it holds, and fails where it never does.
 */
const clearOfFoot = (page: Page, locator: Locator): Promise<{ onScreen: boolean; clear: boolean }> =>
  locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const foot = element.closest('.sp-list')?.querySelector(':scope > .sp-foot')?.getBoundingClientRect();
    return { onScreen: box.top >= -0.5 && box.bottom <= window.innerHeight + 0.5, clear: foot === undefined || foot.height === 0 || box.bottom <= foot.top + 0.5 };
  });

/** Waits for `count` frames of the page: where a test checks that nothing moved, it lets a browser's late scroll come first. */
const frames = (page: Page, count: number): Promise<void> =>
  page.evaluate((left) => new Promise<void>((done) => {
    const step = (rest: number): void => {
      if (rest <= 0) done();
      else requestAnimationFrame(() => step(rest - 1));
    };
    step(left);
  }), count);

test("at a phone's width a hold moves none of the list's rows of seats", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  const list = await visit(page, '/demo/?chart=theatre-50');
  await open(list, 'S1', 'S1-A-1');
  // Rows A, B and C of the stalls: the form above them, the cart, which grows, and the foot's line of the hold below.
  const rows = [0, 1, 2].map((index) => list.locator('.sp-row').nth(index));
  const tops = await Promise.all(rows.map(topOf));
  for (const [count, seatId] of ['S1-B-3', 'S1-B-4', 'S1-B-5'].entries()) {
    await seat(list, seatId).click();
    await expect(seat(list, seatId)).toHaveClass(/sp-seat--yours/);
    await expect(list.locator('.sp-cart li')).toHaveCount(count + 1);
    await expect(list.locator('.sp-foot .sp-summary-count')).toHaveText(text('cart.count', { count: count + 1 }));
    expect(await Promise.all(rows.map(topOf)), seatId).toEqual(tops);
  }
});

for (const font of FONTS) {
  test(`a section's seats coming once its taken seats are read move nothing below it, at a desktop's width and at a phone's, where the key takes two lines: to the pixel for a whole chart, and for a split chart within the line of the prices its index does not give${font.name}`, async ({ page }) => {
    await inFont(page, font.family);
    for (const [width, split] of [[null, false], [null, true], [390, false], [390, true]] as const) {
      if (width !== null) await page.setViewportSize({ width, height: 844 });
      const list = await visit(page, `/demo/?chart=theatre-50${split ? '&split=on' : ''}`);
      // At a phone's width the key is more than one line: an entry that came with the section's read would move it.
      if (width !== null) expect(await list.locator('.sp-list > .sp-legend').evaluate((key) => key.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(key).lineHeight))).toBe(true);
      // From inside the page, at every frame from the press on the stalls' heading for a second and a half: where the
      // circle's heading is in the document, whether the stalls show that they are loading, and how many of their
      // seats are drawn. The mock answers each read after 80 ms, the section's document first where the chart is split.
      const frames = await page.evaluate(async () => {
        const stalls = document.querySelector('#picker button[data-place="S1"]') as HTMLButtonElement;
        const circle = document.querySelector('#picker button[data-place="S2"]') as HTMLElement;
        const seen: { top: number; loading: boolean; seats: number; unseen: boolean }[] = [];
        stalls.click();
        const end = performance.now() + 1_500;
        while (performance.now() < end) {
          // The rows it keeps meanwhile are not seen.
          const unseen = [...document.querySelectorAll('#picker .sp-row--reserve')].every((row) => getComputedStyle(row).visibility === 'hidden');
          seen.push({ top: circle.getBoundingClientRect().top + window.scrollY, loading: document.querySelector('#picker .sp-loading') !== null, seats: document.querySelectorAll('#picker button[data-seat^="S1-"]').length, unseen });
          await new Promise((done) => requestAnimationFrame(done));
        }
        return seen;
      });
      const first = frames[0];
      const last = frames[frames.length - 1];
      if (first === undefined || last === undefined) throw new Error('no frame');
      // Seen on its way, and then with its thirty seats.
      expect(frames.some((frame) => frame.loading && frame.seats === 0), `width ${width ?? 'desktop'}, split ${split}`).toBe(true);
      expect(last, `width ${width ?? 'desktop'}, split ${split}`).toMatchObject({ loading: false, seats: 30 });
      expect(frames.every((frame) => frame.unseen), `width ${width ?? 'desktop'}, split ${split}`).toBe(true);
      // A whole chart: the rows it keeps are its own, and nothing moves. A split chart: the rows its index gives are
      // as tall as its own, the mark of a flag standing on the line of its seat's number, but by the line of a price
      // (0.75rem at a line height of 1.4: 16.8 px at this size of text), in each row with a seat that shows one.
      const priced = split ? await list.locator('[data-place="S1"]').locator('xpath=ancestor::section[1]').locator('.sp-row:has(.sp-seat-price)').count() : 0;
      const most = priced * 16.8 + (split ? 0.5 : 0);
      for (const frame of frames) expect(Math.abs(frame.top - first.top), `width ${width ?? 'desktop'}, split ${split}: ${JSON.stringify(frame)}`).toBeLessThanOrEqual(most);
    }
  });
}

test('from the List button, the first control of the best-seats form is at most three presses of Tab away, on the arena', async ({ page, browserName }) => {
  const { forward } = keysOf(browserName);
  const list = await visit(page, '/demo/');
  const select = list.locator('select.sp-select');
  await expect(select).toBeVisible();
  await list.getByRole('button', { name: text('view.list'), exact: true }).focus();
  let presses = 0;
  while (presses < 3 && !(await select.evaluate((element) => element === document.activeElement))) {
    await page.keyboard.press(forward);
    presses += 1;
  }
  await expect(select).toBeFocused();
  expect(presses).toBeLessThanOrEqual(3);
});

for (const font of FONTS) {
  test(`while seats are held, a line in the foot shows how many and the time left, its button takes the focus to the cart, and a control with the focus stays clear of the foot${font.name}`, async ({ page, browserName }) => {
    await inFont(page, font.family);
    const { forward } = keysOf(browserName);
    await page.setViewportSize({ width: 412, height: 915 });
    const list = await visit(page, '/demo/?chart=theatre-50');
    await open(list, 'S1', 'S1-A-1');
    await open(list, 'S2', 'S2-D-1');
    const summary = list.locator('.sp-foot .sp-summary');
    await expect(summary).toBeHidden();
    await seat(list, 'S1-B-3').click();
    await expect(summary).toBeVisible();
    await expect(summary.locator('.sp-summary-count')).toHaveText(text('cart.count', { count: 1 }));
    // The time left, as the cart shows it, in one moment.
    const times = await list.evaluate((picker) => [...picker.querySelectorAll('.sp-cart [role="timer"], .sp-summary .sp-timer')].map((timer) => timer.textContent));
    expect(times).toHaveLength(2);
    expect(times[0]).toMatch(/^\d+:\d\d$/);
    expect(times[1]).toBe(times[0]);
    // Where the text is wider than a line holds (a narrow phone, a wide font), the line wraps: nothing of it is cut,
    // all of it is on the screen, and the margin the controls keep is the foot's real height, the line's included.
    await expect
      .poll(() =>
        summary.evaluate((line) => {
          const edge = (line.closest('.sp-foot') as HTMLElement).getBoundingClientRect();
          const whole = [...line.children]
            .filter((part) => part.getClientRects().length > 0)
            .every((part) => {
              // Its box in the foot and on the screen, and its words inside its box.
              const box = part.getBoundingClientRect();
              const inside = part.scrollWidth <= part.clientWidth + 1 && part.scrollHeight <= part.clientHeight + 1;
              return inside && box.top >= edge.top - 0.5 && box.bottom <= edge.bottom + 0.5 && box.left >= edge.left - 0.5 && box.right <= edge.right + 0.5 && box.bottom <= window.innerHeight + 0.5;
            });
          const margin = (line.closest('.sp-list') as HTMLElement).style.getPropertyValue('--sp-foot-height');
          return { whole, margin: margin === `${Math.ceil(edge.height)}px` };
        }),
      )
      .toEqual({ whole: true, margin: true });
    // Tab from the Circle's heading to its first seat, just below the view: it lands clear of the foot and its line.
    await toggle(list, 'S2').focus();
    await page.evaluate(() => {
      const row = document.querySelector('#picker button[data-seat="S2-D-1"]') as HTMLElement;
      window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY - window.innerHeight + 4);
    });
    await page.keyboard.press(forward);
    await expect(seat(list, 'S2-D-1')).toBeFocused();
    expect((await list.locator('.sp-foot').boundingBox())?.height ?? 0).toBeGreaterThan(40);
    // Where the browser puts it, once it has scrolled it into view: WebKit does that at a frame of its own.
    await expect.poll(() => clearOfFoot(page, seat(list, 'S2-D-1'))).toEqual({ onScreen: true, clear: true });
    // The button, pressed with the keyboard: the cart's heading has the focus, in sight above the foot. The button is in
    // the foot, always in sight: taking the focus scrolls nothing, also after the frames in which a browser would.
    const scrolled = await page.evaluate(() => window.scrollY);
    await summary.getByRole('button', { name: text('cart.heading') }).focus();
    await frames(page, 4);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    await page.keyboard.press('Enter');
    const heading = list.locator('.sp-cart .sp-heading');
    await expect(heading).toBeFocused();
    await expect.poll(() => clearOfFoot(page, heading)).toEqual({ onScreen: true, clear: true });
  });
}

test('a control that takes the keyboard focus is never under the foot: with nothing in it, with a refusal, and with the question', async ({ page, browserName }) => {
  const { forward } = keysOf(browserName);
  await page.setViewportSize({ width: 412, height: 915 });
  const list = await visit(page, '/demo/?chart=theatre-50');
  await open(list, 'S1', 'S1-A-1');
  await open(list, 'S2', 'S2-D-1');
  const foot = list.locator('.sp-foot');
  /**
   * Tabs from the Circle's heading to its first seat, row D lying just below the view at the start, and steps down
   * to the last row: each seat that has the focus is measured.
   */
  const check = async (state: string): Promise<number> => {
    await toggle(list, 'S2').focus();
    await page.evaluate(() => {
      const row = document.querySelector('#picker button[data-seat="S2-D-1"]') as HTMLElement;
      window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY - window.innerHeight + 4);
    });
    const footHeight = (await foot.boundingBox())?.height ?? 0;
    for (const key of [forward, 'ArrowDown']) {
      await page.keyboard.press(key);
      const focused = page.locator('#picker button[data-seat]:focus');
      await expect(focused).toHaveCount(1);
      const seatId = (await focused.getAttribute('data-seat')) ?? '';
      expect(seatId, state).toBe(key === forward ? 'S2-D-1' : 'S2-E-1');
      // Where the browser puts it, once it has scrolled it into view: WebKit does that at a frame of its own.
      await expect.poll(() => clearOfFoot(page, seat(list, seatId)), { message: `${state}: ${seatId} on the screen and clear of the foot` }).toEqual({ onScreen: true, clear: true });
    }
    // Back to row D, so that the next Tab lands there again: a row with another below it, not the end of the page.
    await page.keyboard.press('ArrowUp');
    return footHeight;
  };
  expect(await check('nothing in the foot')).toBe(0);
  // A refusal: the companion seat without its wheelchair space.
  await seat(list, 'S1-A-2').click();
  await expect(message(list)).toHaveText(text('companion.needsWheelchair'));
  expect(await check('a refusal')).toBeGreaterThan(60);
  // The question before a wheelchair space is held, open; the focus is moved on from it.
  await seat(list, 'S1-A-1').click();
  await expect(list.locator('.sp-question')).toBeVisible();
  expect(await check('the question')).toBeGreaterThan(150);
});

/** Sets the size of text on the root element as soon as there is one, before the page's picker is mounted. */
async function textSize(page: Page, size: string): Promise<void> {
  await page.addInitScript((value) => {
    const set = (): boolean => {
      if (document.documentElement === null) return false;
      document.documentElement.style.fontSize = value;
      return true;
    };
    if (!set()) new MutationObserver((_, observer) => set() && observer.disconnect()).observe(document, { childList: true });
  }, size);
}

/** The box of the first line of an element's text, as the browser lays it out; `null` where it has none. */
const firstLine = (locator: Locator): Promise<{ top: number; bottom: number } | null> =>
  locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const line = [...range.getClientRects()].find((rect) => rect.height > 0);
    return line === undefined ? null : { top: line.top, bottom: line.bottom };
  });

// A phone with text at twice its size, and a desktop of 1280 by 1024 at a zoom of 400% (WCAG's reflow case).
for (const view of [
  { width: 412, height: 915, size: '200%' },
  { width: 320, height: 256, size: '100%' },
] as const) {
  test(`at ${view.width} by ${view.height} with text at ${view.size}, the foot takes at most 40% of the view's height and scrolls inside, the question opens with its first line in sight, and a control with the focus stays clear of the foot`, async ({ page, browserName }) => {
    const { forward } = keysOf(browserName);
    await page.setViewportSize({ width: view.width, height: view.height });
    await textSize(page, view.size);
    const list = await visit(page, '/demo/?chart=theatre-50');
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(view.size === '200%' ? '32px' : '16px');
    await open(list, 'S1', 'S1-A-1');
    await open(list, 'S2', 'S2-D-1');
    // A seat held: the line of the hold is in the foot from now on.
    await hold(list, 'S1-B-3');
    const foot = list.locator('.sp-foot');
    const most = view.height * 0.4;
    /** The foot's box, and whether what it holds is taller than it. */
    const footBox = (): Promise<{ top: number; bottom: number; height: number; scrolls: boolean }> =>
      foot.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom, height: box.height, scrolls: element.scrollHeight > element.clientHeight + 1 };
      });
    /** From the Circle's heading, Tab to its first seat, row D lying just below the view, then down a row: each is on the screen and clear of the foot. */
    const clear = async (state: string): Promise<void> => {
      await toggle(list, 'S2').focus();
      await page.evaluate(() => {
        const row = document.querySelector('#picker button[data-seat="S2-D-1"]') as HTMLElement;
        window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY - window.innerHeight + 4);
      });
      for (const key of [forward, 'ArrowDown']) {
        await page.keyboard.press(key);
        const focused = page.locator('#picker button[data-seat]:focus');
        await expect(focused).toHaveCount(1);
        const seatId = key === forward ? 'S2-D-1' : 'S2-E-1';
        expect(await focused.getAttribute('data-seat'), state).toBe(seatId);
        await expect.poll(() => clearOfFoot(page, seat(list, seatId)), { message: `${state}: ${seatId} on the screen and clear of the foot` }).toEqual({ onScreen: true, clear: true });
        expect((await footBox()).height, `${state}: the foot`).toBeLessThanOrEqual(most + 0.5);
      }
      await page.keyboard.press('ArrowUp');
    };

    // A refusal: its message and the line of the hold are more than 40% of the view, and what does not fit scrolls.
    await seat(list, 'S1-A-2').click();
    await expect(message(list)).toHaveText(text('companion.needsWheelchair'));
    const refused = await footBox();
    expect(refused.height).toBeLessThanOrEqual(most + 0.5);
    expect(refused.scrolls).toBe(true);
    expect(await foot.evaluate((element) => getComputedStyle(element).overflowY)).toBe('auto');
    await clear('a refusal');

    // The question, asked by a press on the wheelchair space: when it opens, its first line is in sight, in the foot and
    // on the screen, and the page has not moved the rows under the finger to show the rest of it.
    const wheelchair = seat(list, 'S1-A-1');
    await wheelchair.scrollIntoViewIfNeeded();
    // The buyer has scrolled the foot to its end, to the line of the hold: the question opens above what is in sight.
    await foot.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const rows = (): Promise<number[]> => list.locator('.sp-row').evaluateAll((all) => all.map((row) => row.getBoundingClientRect().top));
    const still = await rows();
    const pressed = await wheelchair.boundingBox();
    if (pressed === null) throw new Error('no box');
    await page.mouse.click(pressed.x + pressed.width / 2, pressed.y + pressed.height / 2);
    const question = list.locator('.sp-question');
    await expect(question).toBeVisible();
    await expect(question).toBeFocused();
    // Measured after the frames in which a browser would scroll the page to a focus.
    await frames(page, 4);
    expect(await rows(), 'the rows as the question opens').toEqual(still);
    const first = await firstLine(question.locator('.sp-question-text'));
    const asked = await footBox();
    if (first === null) throw new Error('the question has no line');
    expect(asked.height).toBeLessThanOrEqual(most + 0.5);
    expect(asked.scrolls).toBe(true);
    expect(first.top, 'the first line, at the foot').toBeGreaterThanOrEqual(Math.max(0, asked.top) - 0.5);
    expect(first.bottom, 'the first line, at the foot').toBeLessThanOrEqual(Math.min(view.height, asked.bottom) + 0.5);
    // The foot's own controls, each scrolled into sight inside it by the keyboard: the whole of its focus ring with it.
    for (const name of [text('wheelchair.confirm'), text('wheelchair.cancel'), text('cart.heading')]) {
      await page.keyboard.press(forward);
      const control = foot.getByRole('button', { name, exact: true });
      await expect(control).toBeFocused();
      // Once the browser has scrolled it into sight inside the foot, at a frame of its own.
      const ring = (): Promise<{ ringed: boolean; cut: string[]; onScreen: boolean }> =>
        control.evaluate((element) => {
          const style = getComputedStyle(element);
          const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
          const port = element.closest('.sp-foot') as HTMLElement;
          const outer = port.getBoundingClientRect();
          const inner = { left: outer.left + port.clientLeft, top: outer.top + port.clientTop, right: outer.left + port.clientLeft + port.clientWidth, bottom: outer.top + port.clientTop + port.clientHeight };
          const edge = element.getBoundingClientRect();
          const cut = [
            edge.left - reach < inner.left - 0.01 ? 'left' : '',
            edge.right + reach > inner.right + 0.01 ? 'right' : '',
            edge.top - reach < inner.top - 0.01 ? 'top' : '',
            edge.bottom + reach > inner.bottom + 0.01 ? 'bottom' : '',
          ].filter((side) => side !== '');
          return { ringed: reach > 0, cut, onScreen: edge.top >= 0 && edge.bottom <= window.innerHeight };
        });
      await expect.poll(ring, { message: name }).toEqual({ ringed: true, cut: [], onScreen: true });
    }
    await clear('the question');
  });
}

test('at 320 by 256, a message with no hold that the foot cannot show whole makes the foot a stop of Tab, named, which the keyboard scrolls to its end, and no stop once it fits', async ({ page, browserName }) => {
  const { forward } = keysOf(browserName);
  await page.setViewportSize({ width: 320, height: 256 });
  const list = await visit(page, '/demo/?chart=theatre-50');
  await open(list, 'S1', 'S1-A-1');
  // A refusal, and no hold: the foot holds the message alone, more than it shows, with no control in it.
  await seat(list, 'S1-A-2').click();
  await expect(message(list)).toHaveText(text('companion.needsWheelchair'));
  const foot = list.locator('.sp-foot');
  expect(await foot.evaluate((element) => element.scrollHeight > element.clientHeight + 1)).toBe(true);
  expect(await foot.evaluate((element) => [...element.querySelectorAll('button, input, select')].filter((control) => control.getClientRects().length > 0).length)).toBe(0);
  await expect(list.getByRole('group', { name: text('status.messages'), exact: true })).toHaveClass(/\bsp-foot\b/);
  await expect(foot).toHaveAttribute('tabindex', '0');
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target.join(' ')) }))).toEqual([]);
  // Tab reaches it, after the places and the cart; its focus ring is drawn inside it, whole at the screen's bottom.
  await toggle(list, 'S1').focus();
  await pressUntil(page, forward, '#picker .sp-foot', 20);
  const ring = await foot.evaluate((element) => {
    const style = getComputedStyle(element);
    return { visible: element.matches(':focus-visible'), reach: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset), width: parseFloat(style.outlineWidth) };
  });
  expect(ring.visible).toBe(true);
  expect(ring.width).toBeGreaterThan(0);
  expect(ring.reach).toBeLessThanOrEqual(0);
  // End scrolls it to the end of the message, Home back to its top, and the arrows down (WebKit moves from the second
  // press of an arrow on a box that has just taken the focus; End, Home and Page Down move from the first).
  const scrolled = (): Promise<number> => foot.evaluate((element) => element.scrollTop);
  await page.keyboard.press('End');
  await expect.poll(() => foot.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Home');
  await expect.poll(scrolled).toBe(0);
  // The arrows scroll it down. WebKit scrolls by an arrow while it is held, from its next frame, and moves from the
  // second press on a box that has just taken the focus: a press over before that frame, as on a loaded machine,
  // moves nothing. So the second is held until the box has moved.
  await expect(foot).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.down('ArrowDown');
  await expect.poll(scrolled).toBeGreaterThan(0);
  await page.keyboard.up('ArrowDown');
  // A taller view, where the foot shows the whole message: no longer a stop, nor named, and the focus on the cart's
  // heading, as where any control that had it goes away.
  await page.setViewportSize({ width: 320, height: 915 });
  await expect.poll(() => foot.evaluate((element) => [element.getAttribute('tabindex'), element.getAttribute('aria-label')])).toEqual([null, null]);
  await expect(list.locator('.sp-cart .sp-heading')).toBeFocused();
});

test("in the React component's box, with its bottom and its foot below the screen's edge, the question that opens is scrolled into sight", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  const list = await visit(page, '/react/?chart=theatre-50', '#seats');
  await open(list, 'S1', 'S1-A-1');
  // The wheelchair space near the top of the box, the page at its top: the box's bottom, where the foot is, is below.
  const wheelchair = seat(list, 'S1-A-1');
  await list.locator('.sp-picker').evaluate((box) => {
    const target = box.querySelector('button[data-seat="S1-A-1"]') as HTMLElement;
    box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - 40;
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  const pressed = await wheelchair.boundingBox();
  const box = await list.locator('.sp-picker').boundingBox();
  if (pressed === null || box === null) throw new Error('no box');
  expect(pressed.y + pressed.height).toBeLessThan(480);
  expect(box.y + box.height).toBeGreaterThan(480 + 50);
  await page.mouse.click(pressed.x + pressed.width / 2, pressed.y + pressed.height / 2);
  const question = list.locator('.sp-question');
  await expect(question).toBeFocused();
  // Once the page is scrolled, at a frame of the browser's own.
  await expect
    .poll(async () => {
      const first = await firstLine(question.locator('.sp-question-text'));
      return first !== null && first.top >= 0 && first.bottom <= 480;
    })
    .toBe(true);
});

test('Tab pressed right after a section is opened goes on to the next heading, and the status region says once that its seats are loading', async ({ page, browserName }) => {
  const { forward } = keysOf(browserName);
  const list = await visit(page, '/demo/?chart=theatre-50');
  await toggle(list, 'S1').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press(forward);
  await expect(toggle(list, 'S2')).toBeFocused();
  await expect(said(list)).toHaveText([text('status.loading')]);
  // The seats come, and nothing more is said of them.
  await expect(seat(list, 'S1-A-1')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(said(list)).toHaveText([text('status.loading')]);
});
