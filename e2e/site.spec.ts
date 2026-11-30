// The site as a stranger meets it, in Chromium and WebKit: every page
// answers with one heading of the first rank; every link of the first page
// stays in the site or goes to the repository; the schema is served at the
// address that is its `$id`; the demonstration's panel makes the mock answer
// any one code, and says what the picker shows for it; no page asks another
// host for anything; the page of a chart shown with no server holds nothing
// and makes no hold call; and the README links what a contributor reads.

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SERVICE_CODES } from '../src/picker/codes';
import { defaultStrings, type StringKey } from '../src/picker/strings';

/** The repository: the one address outside the site that a page links to. */
const REPOSITORY = 'https://github.com/open-seatmap/open-seatmap';

/** Every page of the site. The benchmark's own page runs by itself once loaded; its heading is read at once. */
const PAGES = ['/', '/demo/', '/two/', '/embed/', '/react/', '/editor/', '/bench/', '/bench/calibrate/', '/view/'];

const read = (path: string): Buffer => readFileSync(new URL(`../${path}`, import.meta.url));
const codeText = (code: string): string => {
  const value = defaultStrings[`code.${code}` as StringKey];
  if (typeof value !== 'string') throw new Error(`the text of ${code} is not a text`);
  return value;
};

/** The addresses a page asks for, from its opening on. */
function requestsOf(page: Page): string[] {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  return asked;
}

test('every page answers, with one heading of the first rank', async ({ page }) => {
  for (const path of PAGES) {
    const answer = await page.goto(path);
    expect(answer?.status(), path).toBe(200);
    await expect(page.locator('h1'), path).toHaveCount(1);
    await expect(page.locator('h1'), path).not.toHaveText('');
  }
  // An address of no page is not answered with another page in its place, which would pass the loop above for a page
  // that is not there.
  expect((await page.goto('/no-such-page/'))?.status()).toBe(404);
});

test('every link of the first page is a page of the site that answers, or goes to the repository', async ({ page, request, baseURL }) => {
  await page.goto('/');
  const links = await page.locator('a[href]').evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).href));
  expect(links.length).toBeGreaterThan(10);
  const site = new URL('/', baseURL).origin;
  let inside = 0;
  let toRepository = 0;
  for (const link of links) {
    const url = new URL(link);
    if (url.origin === site) {
      const answer = await request.get(url.pathname + url.search);
      expect(answer.status(), link).toBe(200);
      inside += 1;
    } else {
      expect(link === REPOSITORY || link.startsWith(`${REPOSITORY}/`), link).toBe(true);
      toRepository += 1;
    }
  }
  expect(inside).toBeGreaterThan(5);
  expect(toRepository).toBeGreaterThan(5);
});

test('the schema is served at the address that is its $id, as the file of spec/v1/ is', async ({ request }) => {
  const answer = await request.get('/spec/v1/chart.schema.json');
  expect(answer.status()).toBe(200);
  const served = await answer.body();
  const file = read('spec/v1/chart.schema.json');
  expect(served.equals(file)).toBe(true);
  // The site is published at the folder its `$id` names, and serves the schema at that path under it.
  const id = (JSON.parse(file.toString('utf8')) as { $id: string }).$id;
  expect(id.endsWith('/spec/v1/chart.schema.json')).toBe(true);
});

test("the demonstration's panel, set to each code a service answers, shows that code's default text, and makes the mock answer it", async ({ page }) => {
  await page.goto('/demo/?view=list&chart=theatre-50');
  const panel = page.getByRole('group', { name: 'Make the mock refuse' });
  const code = panel.getByLabel('Code');
  const shows = panel.locator('#code-text');
  expect(SERVICE_CODES.length).toBe(17);
  for (const name of SERVICE_CODES) {
    await code.selectOption(name);
    await expect(shows, name).toHaveText(codeText(name));
  }
  // And the mock answers it: the next hold made is refused with that code, and the picker says its text.
  await code.selectOption('SEAT_NOT_AVAILABLE');
  await panel.getByRole('button', { name: 'Refuse the next call' }).click();
  await expect(page.locator('#code-note')).toHaveText('The next hold to be made is refused with SEAT_NOT_AVAILABLE.');
  const list = page.locator('#picker');
  // Once the picker is settled: the places shown, and its first look for the buyer's hold done.
  await expect(list.getByText(defaultStrings['cart.empty'] as string, { exact: true })).toBeVisible();
  await list.locator('button[data-place="S1"]').click();
  // A seat with no flag: a wheelchair space is held only after a question.
  await list.locator('button[data-seat="S1-B-3"]').click();
  await expect(list.locator('[role="status"] .sp-message')).toHaveText(codeText('SEAT_NOT_AVAILABLE'));
  const sent = await page.evaluate(() => (window as unknown as { demo: { service: { calls: { method: string }[] } } }).demo.service.calls.filter((made) => made.method === 'createHold').length);
  expect(sent).toBe(1);
});

test('no page asks a host other than its own for anything', async ({ page, baseURL }) => {
  const own = new URL('/', baseURL).host;
  // The benchmark's page among them: it starts its sequence once loaded, and is left half a second into it.
  for (const path of PAGES) {
    const asked = requestsOf(page);
    await page.goto(path, { waitUntil: 'load' });
    await expect(page.locator('h1')).toHaveCount(1);
    // A moment for what a page asks for after its load: a picker's first reads go to the mock, in the page.
    await page.waitForTimeout(500);
    const elsewhere = asked.filter((address) => !address.startsWith('data:') && !address.startsWith('blob:') && new URL(address).host !== own);
    expect(elsewhere, path).toEqual([]);
    page.removeAllListeners('request');
  }
});

test('the page of a chart shown with no server shows mixed-floor, and a press on a seat holds nothing and makes no hold call', async ({ page }) => {
  await page.goto('/view/?view=list');
  const list = page.locator('#picker');
  await expect(list.locator('button[data-place="S1"]')).toBeVisible({ timeout: 20_000 });
  await expect(list.locator('button[data-place="S1"]')).toContainText('Front rows');
  await expect(list.locator('button[data-place="T1"]')).toContainText('Table 1');
  await list.locator('button[data-place="S1"]').click();
  const first = list.locator('button[data-seat="S1-1-1"]');
  await expect(first).toBeVisible();
  const before = await first.getAttribute('class');
  // A seat of the view mode cannot be chosen, and says so (`aria-disabled`): the press is made all the same.
  await expect(first).toHaveAttribute('aria-disabled', 'true');
  await first.click({ force: true });
  await page.waitForTimeout(500);
  await expect(first).toHaveAttribute('class', before ?? '');
  await expect(list.locator('.sp-seat--yours, .sp-seat--pending')).toHaveCount(0);
  const calls = await page.evaluate(() => (window as unknown as { demo: { service: { calls: { method: string }[] } } }).demo.service.calls.map((call) => call.method));
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.filter((method) => /hold/i.test(method))).toEqual([]);
  // The seats the page shows as taken are taken, and drawn so; the one beside them is free.
  const taken = await page.evaluate(() => (window as unknown as { demo: { othersTook: string[] } }).demo.othersTook);
  expect(taken).toEqual(['S1-1-5', 'S1-1-6', 'T2-1', 'T2-2']);
  for (const seatId of ['S1-1-5', 'S1-1-6']) await expect(list.locator(`button[data-seat="${seatId}"]`)).toHaveClass(/sp-seat--taken/);
  await expect(list.locator('button[data-seat="S1-1-4"]')).not.toHaveClass(/sp-seat--taken/);
});

test('the README links what a contributor reads, and each is there', () => {
  const readme = read('README.md').toString('utf8');
  for (const path of ['CONTRIBUTING.md', 'SECURITY.md', 'docs/versioning.md']) {
    expect(readme, path).toContain(`](${path})`);
    expect(read(path).length, path).toBeGreaterThan(200);
  }
});
