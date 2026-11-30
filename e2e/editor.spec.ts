// The chart editor in real browsers, Chromium and WebKit, on the site's page
// `editor/`, as `npm run site:build` wrote it: a chart made with the keyboard
// alone and saved as a file, the draft offered again after a reload, and
// what axe finds.
//
// The keys: WebKit on macOS leaves buttons out of the order of Tab, as the
// system's setting does for Safari, unless Option is held. There the tests
// press Option and Tab, which a keyboard user of Safari presses; elsewhere
// Tab (as `list.spec.ts` does).

import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Chart, Problem } from '../src/format/index';

/**
 * The validator as the package built it: Node's loader of these tests refuses the way the format's sources read
 * their JSON, and the built file holds that JSON in itself. Its address is made at run time, so that the type check,
 * which runs before the build, does not look for it.
 */
async function builtFormat(): Promise<{ parseChart(text: string): { chart: Chart | null; problems: Problem[] } }> {
  return (await import(new URL('../dist/format.js', import.meta.url).href)) as { parseChart(text: string): { chart: Chart | null; problems: Problem[] } };
}

const DRAFT_KEY = 'open-seatmap.editor.draft';

/** The keys that move the focus forward, for this browser on this system. */
const forward = (browserName: string): string => (browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');

/** Presses `key` until `target` has the focus. */
async function tabTo(page: Page, key: string, target: Locator, most = 120): Promise<void> {
  for (let presses = 0; presses < most; presses += 1) {
    await page.keyboard.press(key);
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`${most} presses of ${key} did not reach ${String(target)}`);
}

/** Types `value` into the field that has the focus, in place of what it held. */
async function typeOver(page: Page, value: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(value);
}

/** Every error the page threw, collected from its first moment. */
function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

const seatsOf = (chart: Chart): number => chart.levels.reduce((sum, level) => sum + (level.sections ?? []).reduce((count, section) => count + section.rows.reduce((rows, row) => rows + row.seats.length, 0), 0), 0);

test('by keyboard alone: add a category, add a section of 3 curved rows of 10 with letter rows that skip I and number seats by 2, export, and the downloaded text is a valid chart with 30 seats whose rows are A, B, C and whose first row\'s seats are 1, 3, 5 … 19', async ({ page, browserName }) => {
  const errors = pageErrors(page);
  await page.goto('/editor/');
  const editor = page.locator('.se-editor');
  await expect(editor.getByRole('button', { name: 'Export' })).toHaveAttribute('aria-disabled', 'true');
  const key = forward(browserName);
  const tools = editor.getByRole('group', { name: 'Tools' });

  // A category, from the palette.
  await tabTo(page, key, tools.getByRole('button', { name: 'Categories' }));
  await page.keyboard.press('Enter');
  await tabTo(page, key, editor.getByLabel('Name of the new category'));
  await page.keyboard.type('Front');
  await page.keyboard.press('Enter');
  await expect(editor.getByLabel('Name of the category Front')).toBeVisible();

  // The section: every number by its field.
  await tabTo(page, key, tools.getByRole('button', { name: 'Section with rows' }));
  await page.keyboard.press('Enter');
  const form = editor.getByRole('form', { name: 'Add a section' });
  for (const [label, value] of [
    ['Number of rows', '3'],
    ['Seats in each row', '10'],
    ['Curvature', '900'],
    ['First row label', 'A'],
    ['Row letters to skip', 'I'],
    ['First seat label', '1'],
    ['Seat label step', '2'],
  ] as const) {
    await tabTo(page, key, form.getByLabel(label, { exact: true }));
    await typeOver(page, value);
  }
  await page.keyboard.press('Enter');
  await expect(editor.getByRole('region', { name: 'Selection' }).getByRole('heading')).toHaveText('Section: Section 1');

  // The new section is the selection: the palette gives it the category.
  await tabTo(page, key, tools.getByRole('button', { name: 'Categories' }));
  await page.keyboard.press('Enter');
  await tabTo(page, key, editor.getByRole('button', { name: 'Use Front for the selection' }));
  await page.keyboard.press('Enter');
  await expect(editor.getByRole('region', { name: 'Problems' })).toContainText('No problems: the chart is valid.');

  // Export, and the file it saves.
  const exportButton = editor.getByRole('button', { name: 'Export' });
  await expect(exportButton).toHaveAttribute('aria-disabled', 'false');
  const downloading = page.waitForEvent('download');
  await tabTo(page, key, exportButton);
  await page.keyboard.press('Enter');
  const download = await downloading;
  const path = await download.path();
  const text = readFileSync(path, 'utf8');
  const { chart, problems } = (await builtFormat()).parseChart(text);
  expect(problems).toEqual([]);
  if (chart === null) throw new Error('the file is not a chart');
  expect(seatsOf(chart)).toBe(30);
  const section = chart.levels[0]?.sections?.[0];
  expect(section?.rows.map((row) => row.label)).toEqual(['A', 'B', 'C']);
  expect(section?.rows[0]?.seats.map((seat) => seat.label)).toEqual(['1', '3', '5', '7', '9', '11', '13', '15', '17', '19']);
  // Curved: the middle of a row stands off the line from its first seat to its last.
  const first = section?.rows[0]?.seats ?? [];
  const [a, m, b] = [first[0], first[5], first[9]];
  if (a === undefined || m === undefined || b === undefined) throw new Error('the first row has not 10 seats');
  expect(Math.abs((b.x - a.x) * (m.y - a.y) - (b.y - a.y) * (m.x - a.x))).toBeGreaterThan(1);
  // The category added, and the section in it.
  const front = chart.categories.find((category) => category.name === 'Front');
  expect(section?.defaultCategory).toBe(front?.id);
  expect(download.suggestedFilename()).toMatch(/\.chart\.json$/);
  expect(errors).toEqual([]);
});

test('reloading the page offers the draft', async ({ page }) => {
  const errors = pageErrors(page);
  await page.goto('/editor/');
  const editor = page.locator('.se-editor');
  await editor.getByRole('group', { name: 'Tools' }).getByRole('button', { name: 'Section with rows' }).click();
  await editor.getByRole('button', { name: 'Add the section' }).click();
  await expect(editor.getByRole('region', { name: 'Problems' })).toContainText('No problems: the chart is valid.');
  // Kept a moment after the change.
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key) !== null, DRAFT_KEY)).toBe(true);
  await page.reload();
  const offer = page.getByRole('region', { name: 'Draft' });
  await expect(offer).toBeVisible();
  // Until it is restored, the editor shows the chart it was given.
  await expect(editor.getByRole('region', { name: 'On this level' }).getByRole('button', { name: 'Section: Section 1' })).toHaveCount(0);
  await offer.getByRole('button', { name: 'Restore the draft' }).click();
  await expect(offer).toHaveCount(0);
  await expect(editor.getByRole('region', { name: 'On this level' }).getByRole('button', { name: 'Section: Section 1' })).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Export' })).toHaveAttribute('aria-disabled', 'false');
  expect(errors).toEqual([]);
});

test('axe finds no WCAG 2.1 A or AA violation on the editor, with a section selected and a problem listed', async ({ page }) => {
  await page.goto('/editor/?chart=theatre-50');
  const editor = page.locator('.se-editor');
  await editor.getByRole('region', { name: 'On this level' }).getByRole('button', { name: 'Section: Stalls' }).click();
  await editor.getByLabel('Name of the section', { exact: true }).fill('Circle');
  await editor.getByRole('button', { name: 'Save the section' }).click();
  await expect(editor.getByRole('region', { name: 'Problems' }).getByRole('button')).toHaveCount(1);
  for (const name of ['Section with rows', 'Categories']) {
    await editor.getByRole('group', { name: 'Tools' }).getByRole('button', { name }).click();
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations.map((violation) => `${name}: ${violation.id}: ${violation.nodes.map((node) => String(node.target[0])).join(', ')}`)).toEqual([]);
  }
});

test('a refused field is marked invalid, described by its reason, given the focus, and the reason is said', async ({ page }) => {
  await page.goto('/editor/');
  const editor = page.locator('.se-editor');
  await editor.getByRole('group', { name: 'Tools' }).getByRole('button', { name: 'Section with rows' }).click();
  const form = editor.getByRole('form', { name: 'Add a section' });
  const rows = form.getByLabel('Number of rows', { exact: true });
  await rows.fill('');
  await form.getByRole('button', { name: 'Add the section' }).click();
  await expect(rows).toHaveAttribute('aria-invalid', 'true');
  await expect(rows).toHaveAccessibleDescription(/Number of rows: a number is needed/);
  await expect(rows).toBeFocused();
  await expect(editor.locator('[role="status"]')).toContainText('Number of rows: a number is needed');
});
