// @vitest-environment jsdom
// What a screen reader and a translation rely on: axe on the states a buyer
// meets, every word from the strings, and the direction of every label
// following its own text.

import axe from 'axe-core';
import { within } from '@testing-library/dom';
import { afterEach, describe, expect, it } from 'vitest';
import type { Chart } from '../../format/index';
import type { MockService } from '../../mock/index';
import { defaultStrings, formatString, STRING_KEYS } from '../strings';
import { fresh, ok, sample } from '../rig.test';
import { bracketed, cleanUp, listRig, liveRegions, type ListRig } from './list-rig.test';

afterEach(cleanUp);

const SECOND = 1000;
const CLUB = sample('club-12');
const PERSIAN = sample('club-12-fa');

/**
 * Rules this test does not run. Three are about a whole page, which a part of one cannot keep: the host's page has
 * the landmarks and the first heading. And the contrast of colours, which needs a page that is drawn: the document of
 * these tests draws nothing, and a test in a browser measures it.
 */
const PAGE_RULES = ['region', 'page-has-heading-one', 'landmark-one-main', 'color-contrast'];

/** What axe finds wrong in the list, as `rule: the first target` lines. */
async function violations(r: ListRig): Promise<string[]> {
  const rules = Object.fromEntries(PAGE_RULES.map((rule) => [rule, { enabled: false }]));
  let results: axe.AxeResults | undefined;
  const running = axe.run(r.container, { rules, resultTypes: ['violations'] }).then((done) => {
    results = done;
  });
  // axe waits on timers of its own, which run on the test's clock: it is moved a few milliseconds at a time.
  for (let steps = 0; steps < 200 && results === undefined; steps += 1) await r.advance(10);
  await running;
  if (results === undefined) throw new Error('axe did not finish');
  return results.violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${String(node.target[0])}`));
}

/** Every word of three letters or more, in lower case. */
const words = (value: string): string[] => (value.match(/\p{L}{3,}/gu) ?? []).map((word) => word.toLowerCase());

/** The words of the default English texts, without the names of their placeholders. */
const DEFAULT_WORDS = new Set(STRING_KEYS.flatMap((key) => words(String(defaultStrings[key]).replace(/\{[A-Za-z0-9_]+\}/g, ' '))));

/** Every word of the chart's own names and labels, which the list shows as they are. */
function chartWords(chart: Chart): Set<string> {
  const found: string[] = [...words(chart.name), ...chart.categories.flatMap((category) => words(category.name))];
  for (const level of chart.levels) {
    found.push(...words(level.name));
    for (const section of level.sections ?? []) {
      found.push(...words(section.name));
      for (const row of section.rows) found.push(...words(row.label), ...row.seats.flatMap((seat) => words(seat.label)));
    }
    for (const table of level.tables ?? []) found.push(...words(table.name), ...table.seats.flatMap((seat) => words(seat.label)));
    for (const area of level.areas ?? []) found.push(...words(area.name));
  }
  return new Set(found);
}

/** The words of the default texts that the list shows, in its text and in the names it gives: none, with every string replaced. */
function defaultWordsShown(r: ListRig, chart: Chart): string[] {
  const shown: string[] = [r.container.textContent ?? ''];
  for (const element of r.container.querySelectorAll('*')) {
    for (const name of ['aria-label', 'aria-valuetext', 'title', 'placeholder', 'alt']) shown.push(element.getAttribute(name) ?? '');
  }
  const own = chartWords(chart);
  // A key in brackets is the replacement itself.
  const text = shown.join(' ').replace(/\[[A-Za-z_.]+\]/g, ' ');
  return [...new Set(words(text))].filter((word) => DEFAULT_WORDS.has(word) && !own.has(word));
}

/** Every element of the list with text of its own, which is a label of something. */
const labels = (r: ListRig): HTMLElement[] =>
  [...r.container.querySelectorAll<HTMLElement>('*')].filter((element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== ''));

describe('accessibility', () => {
  it('with every string replaced by its own key in brackets, no default English word is in the document', async () => {
    const strings = bracketed();
    const r = await listRig({ chart: CLUB, picker: { strings } });
    await r.open('[section.name] Stalls');
    await r.open('Table 1');
    // A seat, a seat at the table and places: the cart with its countdown; the refusal of a companion seat in the status
    // region; and the question about a wheelchair space.
    await r.user.click(r.seat('S1-B-1'));
    await r.user.click(r.seat('T1-2'));
    await r.settle();
    r.store.requestPlaces('GA1', 1);
    await r.settle();
    expect(r.state().hold?.places).toHaveLength(1);
    await r.user.click(r.seat('S1-A-2'));
    expect(r.state().message?.key).toBe('companion.needsWheelchair');
    expect(defaultWordsShown(r, CLUB)).toEqual([]);
    await r.user.click(r.seat('S1-A-1'));
    expect(r.state().confirmation).not.toBeNull();
    expect(defaultWordsShown(r, CLUB)).toEqual([]);
    // The countdown said aloud, and a map whose seats cannot be chosen.
    await r.advance(300 * SECOND);
    expect(r.status()).toContain('[countdown.announce]');
    r.service.setState('closed');
    await r.advance(6 * SECOND);
    expect(r.state().selectable).toBe(false);
    expect(defaultWordsShown(r, CLUB)).toEqual([]);
    // The whole text is the host's: the bracket of every key that is shown, and nothing else.
    expect(r.container.textContent).toContain('[status.viewOnly]');

    const lost = await listRig({
      chart: CLUB,
      picker: { strings },
      setup: (service: MockService) => {
        service.failNext('readMap', { ok: false, code: 'NOT_FOUND' });
        return {};
      },
    });
    expect(lost.state().status).toBe('unavailable');
    expect(defaultWordsShown(lost, CLUB)).toEqual([]);
    // A map unavailable for good offers to try again, in the host's words too.
    const ended = await listRig({
      chart: CLUB,
      picker: { strings },
      setup: (service: MockService) => {
        service.failNext('readMap', { ok: false, code: 'BAD_REQUEST' });
        return {};
      },
    });
    expect(within(ended.container).getByRole('button', { name: '[status.retry]' })).toBeTruthy();
    expect(defaultWordsShown(ended, CLUB)).toEqual([]);

    const paying = await listRig({ chart: CLUB, picker: { strings }, setup: inPayment });
    await paying.open('[section.name] Stalls');
    await paying.user.click(paying.seat('S1-B-1'));
    await paying.settle();
    expect(paying.state().otherHold).not.toBeNull();
    expect(defaultWordsShown(paying, CLUB)).toEqual([]);
  });

  it('every label element has dir="auto"', async () => {
    const r = await listRig({ chart: PERSIAN });
    const persian = PERSIAN.levels[0]?.sections?.[0]?.name ?? '';
    await r.open(formatString(undefined, 'section.name', { name: persian }));
    await r.open('Table 1');
    await r.user.click(r.seat('S1-B-1'));
    await r.settle();
    r.store.requestPlaces('GA1', 1);
    await r.settle();
    await r.user.click(r.seat('S1-A-2'));
    const found = labels(r);
    expect(found.length).toBeGreaterThan(20);
    for (const element of found) expect(element.getAttribute('dir'), `${element.tagName} ${element.textContent}`).toBe('auto');
    // The Persian name is one of them, in its own direction, in the heading and in the cart.
    expect(found.some((element) => element.textContent?.includes(persian))).toBe(true);
    expect(within(r.container).getAllByText((content) => content.includes(persian)).length).toBeGreaterThanOrEqual(2);
  });

  it('what a heading button and a seat show reads as words, and their names hold those words in the same order', async () => {
    const r = await listRig();
    await r.open('Stalls');
    const words = (value: string): string => value.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    // A section's name with its free counts; a wheelchair space, whose label and flag are two parts.
    for (const control of [r.toggle('Stalls'), r.seat('S1-A-1')]) {
      const shown = words(control.textContent ?? '');
      expect(shown.split(' ').length, shown).toBeGreaterThan(2);
      expect(words(control.getAttribute('aria-label') ?? ''), shown).toContain(shown);
    }
  });

  it('exactly one live region in every state: the status region, and no other', async () => {
    const one = (r: ListRig, state: string): void => {
      const regions = liveRegions(r.container);
      expect(regions.map((region) => region.className), state).toEqual(['sp-status']);
    };
    const waiting = await listRig({ chart: CLUB, start: false });
    one(waiting, 'not started');
    waiting.store.start();
    one(waiting, 'loading');
    await waiting.settle();
    await waiting.open('Stalls');
    one(waiting, 'ready');
    await waiting.user.click(waiting.seat('S1-B-1'));
    await waiting.settle();
    one(waiting, 'holding');
    await waiting.user.click(waiting.seat('S1-A-1'));
    one(waiting, 'asking');
    await waiting.user.click(within(waiting.container).getByRole('button', { name: formatString(undefined, 'wheelchair.cancel') }));
    waiting.service.setState('closed');
    await waiting.advance(6 * SECOND);
    one(waiting, 'view-only');
    const lost = await listRig({
      chart: CLUB,
      setup: (service: MockService) => {
        service.failNext('readMap', { ok: false, code: 'NOT_FOUND' });
        return {};
      },
    });
    one(lost, 'unavailable, not yet');
    const ended = await listRig({
      chart: CLUB,
      setup: (service: MockService) => {
        service.failNext('readMap', { ok: false, code: 'BAD_REQUEST' });
        return {};
      },
    });
    one(ended, 'unavailable for good');
    const paying = await listRig({ chart: CLUB, setup: inPayment });
    await paying.open('Stalls');
    await paying.user.click(paying.seat('S1-B-1'));
    await paying.settle();
    one(paying, 'other hold');
  });

  it('axe finds no violation in the ready, holding, view-only and other-hold states', async () => {
    const r = await listRig({ chart: CLUB });
    await r.open('Stalls');
    await r.open('Table 1');
    expect(await violations(r), 'ready').toEqual([]);
    await r.user.click(r.seat('S1-B-1'));
    await r.settle();
    r.store.requestPlaces('GA1', 1);
    await r.settle();
    expect(r.state().hold?.seats).toHaveLength(1);
    expect(await violations(r), 'holding').toEqual([]);
    await r.user.click(r.seat('S1-A-1'));
    expect(r.state().confirmation).not.toBeNull();
    expect(await violations(r), 'asking').toEqual([]);
    await r.user.click(within(r.container).getByRole('button', { name: formatString(undefined, 'wheelchair.cancel') }));
    r.service.setState('paused_admissions');
    await r.advance(6 * SECOND);
    expect(r.state().selectable).toBe(false);
    expect(await violations(r), 'view-only').toEqual([]);

    const paying = await listRig({ chart: CLUB, setup: inPayment });
    await paying.open('Stalls');
    await paying.user.click(paying.seat('S1-B-1'));
    await paying.settle();
    expect(paying.state().otherHold).not.toBeNull();
    expect(await violations(paying), 'other hold').toEqual([]);
  });

  it('axe finds no violation where the map is unavailable: not yet, for good, and after Try again meets NOT_FOUND', async () => {
    const refusing = (...codes: string[]) => (service: MockService): Record<string, never> => {
      for (const code of codes) service.failNext('readMap', { ok: false, code });
      return {};
    };
    const notYet = await listRig({ chart: CLUB, setup: refusing('NOT_FOUND') });
    expect(notYet.state().retrying).toBeDefined();
    expect(await violations(notYet), 'unavailable, not yet').toEqual([]);

    const forGood = await listRig({ chart: CLUB, setup: refusing('BAD_REQUEST', 'NOT_FOUND') });
    expect(forGood.state().status).toBe('unavailable');
    expect(forGood.state().retrying).toBeUndefined();
    expect(await violations(forGood), 'unavailable for good').toEqual([]);
    await forGood.user.click(within(forGood.container).getByRole('button', { name: formatString(undefined, 'status.retry') }));
    await forGood.settle();
    expect(forGood.state().retrying).toBeDefined();
    expect(forGood.container.querySelector('.sp-notice')).toBe(document.activeElement);
    expect(await violations(forGood), 'after Try again meets NOT_FOUND').toEqual([]);
  });
});

/** The buyer has a hold in payment from another window: the first tap here is refused, and the other hold is shown. */
async function inPayment(service: MockService): Promise<Record<string, never>> {
  service.lock(ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())).holdId);
  return {};
}
