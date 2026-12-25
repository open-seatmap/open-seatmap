// @vitest-environment jsdom
// The list: a purchase by keyboard and screen reader, drawn from the store on
// the mock. What it draws for each state of the store, and what each control
// asks of the store. The keys and the focus are in `keyboard.test.ts`; the
// checks of accessibility and of the texts in `a11y.test.ts`.

import { readFileSync } from 'node:fs';
import { URL as NodeUrl } from 'node:url';
import { within } from '@testing-library/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateChart, type Chart } from '../../format/index';
import type { AdapterResult, Hold, SeatingAdapter } from '../adapter';
import type { MockService } from '../../mock/index';
import { markSvg, type MarkColours } from '../canvas/marks';
import type { PickerState, PickerStore } from '../store';
import { formatString, type StringKey } from '../strings';
import { BALCONY, HALL, MIXED, T0S, THEATRE, deferred, failing, flagged, fresh, heldBack, ids, ok, override, rig, sample } from '../rig.test';
import { applyTheme } from './apply-theme';
import { cleanUp, heard, listRig, liveRegions, regionChanges, said, shown, type ListRig } from './list-rig.test';
import { mountListView } from './list-view';

afterEach(cleanUp);

const SECOND = 1000;
const text = (key: StringKey, vars: Record<string, string | number> = {}): string => formatString(undefined, key, vars);
const WRITES = ['createHold', 'changeHold', 'releaseHold'];
const writes = (r: ListRig): string[] => r.calls().filter((call) => WRITES.includes(call.method)).map((call) => call.method);
const CIRCLE = ['D', 'E'].flatMap((row) => Array.from({ length: 10 }, (_, index) => `S2-${row}-${index + 1}`));

/** The headings of one level, by the text of `level.name`. */
const levelHeadings = (r: ListRig, starts: string): HTMLElement[] =>
  within(r.container).queryAllByRole('heading').filter((heading) => (heading.textContent ?? '').startsWith(starts));

/** The heading buttons of the sections and tables inside an element, by the first part of their names. */
const placesIn = (element: HTMLElement): string[] =>
  [...element.querySelectorAll('button[data-place]')].map((button) => (button.getAttribute('aria-label') ?? '').split(', ')[0] ?? '');

/** The part of the list that a heading heads. */
const under = (heading: HTMLElement): HTMLElement => {
  const parent = heading.parentElement;
  if (parent === null) throw new Error('a heading with no parent');
  return parent;
};

const cart = (r: ListRig): HTMLElement => under(within(r.container).getByRole('heading', { name: text('cart.heading') }));

/** A copy of a chart with some of its names changed: section, table, area and level names, row and seat labels, by id. The copy is valid, or this throws. */
function renamed(chart: Chart, names: Record<string, string>): Chart {
  const made = structuredClone(chart);
  const name = (item: { id: string; name: string }): void => {
    item.name = names[item.id] ?? item.name;
  };
  const labelled = (item: { id: string; label: string }): void => {
    item.label = names[item.id] ?? item.label;
  };
  for (const level of made.levels) {
    name(level);
    for (const section of level.sections ?? []) {
      name(section);
      for (const row of section.rows) {
        labelled(row);
        row.seats.forEach(labelled);
      }
    }
    for (const table of level.tables ?? []) name(table);
    for (const area of level.areas ?? []) name(area);
  }
  const problem = validateChart(made)[0];
  if (problem !== undefined) throw new Error(`the renamed chart is not valid: ${problem.rule} at ${problem.path}`);
  return made;
}

/** An adapter whose holds print other texts than the chart's names, and may hold a seat no section has. */
const printing = (section: (seat: string) => string, ghost = false) => (inner: SeatingAdapter): SeatingAdapter => {
  const answer = async (result: Promise<AdapterResult<Hold>>): Promise<AdapterResult<Hold>> => {
    const made = await result;
    if (!made.ok) return made;
    const seats = made.value.seats.map((seat) => ({ ...seat, section: section(seat.section) }));
    if (ghost) seats.push({ seatId: 'GHOST-1', section: 'Nowhere', row: 'Z', seat: '1', category: 'B' });
    return { ok: true, value: { ...made.value, seats } };
  };
  return override(inner, {
    createHold: (request, options) => answer(inner.createHold(request, options)),
    changeHold: (id, request, options) => answer(inner.changeHold(id, request, options)),
    readHold: (id) => answer(inner.readHold(id)),
  });
};

describe('the levels, the sections, the tables and the standing areas', () => {
  it('a section with 0 free can be opened', async () => {
    const r = await listRig();
    r.service.takeAsOther(CIRCLE);
    // The next read of availability.
    await r.advance(2 * SECOND);
    const circle = r.toggle('Circle');
    expect(circle.getAttribute('aria-label')).toBe('Circle, Band B, 0 free');
    expect(circle.disabled).toBe(false);
    expect(circle.getAttribute('aria-disabled')).toBeNull();
    expect(circle.getAttribute('aria-expanded')).toBe('false');
    await r.open('Circle');
    expect(circle.getAttribute('aria-expanded')).toBe('true');
    expect(r.calls('readSectionTaken').map((call) => call.args[0])).toEqual(['S2']);
    expect(r.seat('S2-D-1').getAttribute('aria-label')).toBe('Circle, Row D, Seat 1, Taken');
    // The button names the part of the list it opens, which holds the seats.
    const body = document.getElementById(circle.getAttribute('aria-controls') ?? '');
    expect(body?.contains(r.seat('S2-E-10'))).toBe(true);
    expect(body?.contains(circle)).toBe(false);
    // Closing it asks the store to forget it, and its seats leave the list.
    await r.user.click(circle);
    expect(circle.getAttribute('aria-expanded')).toBe('false');
    expect(r.container.querySelector('button[data-seat]')).toBeNull();
  });

  it('a section opened before its seats are read says the loading line once, and once again when its seats go back to loading', async () => {
    let fail = true;
    const r = await listRig({ wrap: failing('readSectionTaken', 'NETWORK', () => fail) });
    const lines = heard(r);
    await r.open('Stalls');
    // The polls come and go while the reads fail: the line is said once.
    await r.advance(6 * SECOND);
    expect(lines()).toEqual([text('status.loading')]);
    fail = false;
    await r.advance(10 * SECOND);
    expect(r.seat('S1-B-3')).toBeDefined();
    expect(lines()).toEqual([text('status.loading')]);
    // The store stops reading it (as another view of the store may close it): back to loading, and said once more.
    r.store.closeSection('S1');
    await r.advance(5 * SECOND);
    expect(lines()).toEqual([text('status.loading'), text('status.loading')]);
  });

  it('a section whose seats go back to loading hands the focus to its heading, and names no seat it no longer shows', async () => {
    const r = await listRig({ mock: { latencyMs: 50 } });
    r.toggle('Stalls').click();
    await r.advance(200);
    r.seat('S1-C-5').focus();
    // Pressed, and before the answer comes the store stops reading the section, as another view of the store may.
    r.seat('S1-B-3').click();
    r.seat('S1-C-5').focus();
    r.store.closeSection('S1');
    await r.settle();
    expect(document.activeElement).toBe(r.toggle('Stalls'));
    expect(r.container.querySelector('button[data-seat]')).toBeNull();
    await r.advance(500);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    // What the seat's button said before it went (being held) is not said of it now.
    expect(said(r).filter((line) => line.includes(text('seat.name', { name: '3' })))).toEqual([]);
  });

  /**
   * What makes the rows of a place as tall as they are: each row's name, and each seat's classes (a taken seat's box
   * is a free one's) and words. A place on its way draws them unseen; it is to be the same once its seats are read.
   */
  const rowsShape = (body: Element): { name: string; seats: string[] }[] =>
    [...body.querySelectorAll(':scope > .sp-row')].map((row) => ({
      name: row.querySelector('.sp-row-label')?.textContent ?? '',
      seats: [...row.querySelectorAll('.sp-seat')].map((seat) =>
        [[...seat.classList].sort().join(' ').replace('sp-seat--taken', 'sp-seat--free'), ...[...seat.children].map((part) => `${part.className}:${part.textContent}`)].join('|'),
      ),
    }));

  it('an open section whose taken seats are not known keeps the rows it will show, unseen, out of reach and no seats, so that their coming changes no height', async () => {
    let fail = true;
    const r = await listRig({ wrap: failing('readSectionTaken', 'NETWORK', () => fail) });
    r.service.takeAsOther(['S1-B-3']);
    await r.open('Stalls');
    await r.advance(3 * SECOND);
    const body = r.container.querySelector<HTMLElement>(`#${r.toggle('Stalls').getAttribute('aria-controls') ?? ''}`);
    if (body === null) throw new Error('no body');
    expect(body.querySelector('.sp-loading')?.textContent).toBe(text('status.loading'));
    const reserved = rowsShape(body);
    // The stalls' rows: A with the wheelchair space and the companion seat, B and C.
    expect(reserved.map((row) => row.name)).toEqual(['Row A', 'Row B', 'Row C']);
    expect(reserved.every((row) => row.seats.length === 10)).toBe(true);
    // Unseen, out of a screen reader's reach and the keyboard's, and no seat: nothing to press.
    for (const row of body.querySelectorAll('.sp-row')) {
      expect(row.classList.contains('sp-row--reserve')).toBe(true);
      expect(row.getAttribute('aria-hidden')).toBe('true');
      expect(row.hasAttribute('inert')).toBe(true);
    }
    for (const seat of body.querySelectorAll('.sp-seat')) {
      expect(seat.hasAttribute('data-seat')).toBe(false);
      expect(seat.getAttribute('tabindex')).toBe('-1');
    }
    expect(within(body).queryAllByRole('button')).toEqual([]);
    // Read at last: the same rows, seen.
    fail = false;
    await r.advance(10 * SECOND);
    expect(body.querySelector('.sp-loading')).toBeNull();
    expect(body.querySelector('.sp-row--reserve')).toBeNull();
    expect(rowsShape(body)).toEqual(reserved);
  });

  it("a seat of the hold keeps its own box in the rows its section keeps while it goes back to loading", async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-4'));
    await r.settle();
    expect(r.seat('S1-B-4').classList.contains('sp-seat--yours')).toBe(true);
    const body = r.container.querySelector<HTMLElement>(`#${r.toggle('Stalls').getAttribute('aria-controls') ?? ''}`);
    if (body === null) throw new Error('no body');
    const shown = rowsShape(body);
    // The store no longer keeps its taken seats: on its way again, its rows kept, the buyer's seat as the buyer's.
    r.store.closeSection('S1');
    await r.settle();
    expect(body.querySelector('.sp-row--reserve')).not.toBeNull();
    expect(rowsShape(body)).toEqual(shown);
  });

  it("a section of a split chart not read yet keeps the rows its index gives, numbered seats with no flags, and its own rows once its document is read", async () => {
    let failSection = true;
    let failTaken = true;
    const r = await listRig({
      mock: { split: true },
      wrap: (inner) => failing('readSectionTaken', 'NETWORK', () => failTaken)(failing('readChartSection', 'NETWORK', () => failSection)(inner)),
    });
    const lines = heard(r);
    await r.open('Stalls');
    await r.advance(3 * SECOND);
    const body = r.container.querySelector<HTMLElement>(`#${r.toggle('Stalls').getAttribute('aria-controls') ?? ''}`);
    if (body === null) throw new Error('no body');
    expect(body.querySelector('.sp-loading')).not.toBeNull();
    // From the index: the rows' names and numbers of seats, the seats numbered, and no flags: row A's wheelchair space
    // and companion seat are not known yet.
    const numbered = Array.from({ length: 10 }, (_, index) => `sp-seat sp-seat--free|sp-seat-label:${index + 1}`);
    expect(rowsShape(body)).toEqual([
      { name: 'Row A', seats: numbered },
      { name: 'Row B', seats: numbered },
      { name: 'Row C', seats: numbered },
    ]);
    // The section's document read, its taken seats not yet: its own rows, still unseen, the flags of row A among them;
    // then seen.
    failSection = false;
    await r.advance(10 * SECOND);
    expect(body.querySelector('.sp-row--reserve')).not.toBeNull();
    const own = rowsShape(body);
    expect(own[0]?.seats.slice(0, 2)).toEqual([
      `sp-seat sp-seat--free|sp-seat-label:1|sp-seat-flag:${text('seat.wheelchair')}`,
      `sp-seat sp-seat--free|sp-seat-label:2|sp-seat-flag:${text('seat.companion')}`,
    ]);
    failTaken = false;
    await r.advance(10 * SECOND);
    expect(body.querySelector('.sp-row--reserve')).toBeNull();
    expect(rowsShape(body)).toEqual(own);
    // The loading line was said once, for both.
    expect(lines().filter((line) => line === text('status.loading'))).toEqual([text('status.loading')]);
  });

  it('an open section whose taken seats are not known shows that it is loading and no seat, until they are read', async () => {
    let fail = true;
    const r = await listRig({ wrap: failing('readSectionTaken', 'NETWORK', () => fail) });
    r.service.takeAsOther(['S1-B-3']);
    await r.open('Stalls');
    await r.advance(3 * SECOND);
    // Open, and nothing of its seats: no button to press, so no hold the service would refuse.
    expect(r.toggle('Stalls').getAttribute('aria-expanded')).toBe('true');
    expect(r.container.querySelector('button[data-seat]')).toBeNull();
    expect(r.container.querySelector('.sp-loading')?.textContent).toBe(text('status.loading'));
    expect(writes(r)).toEqual([]);
    // Read at last: the seats, the one another buyer took among them as taken.
    fail = false;
    await r.advance(10 * SECOND);
    expect(r.container.querySelector('.sp-loading')).toBeNull();
    expect(r.seat('S1-B-3').getAttribute('aria-label')).toMatch(new RegExp(`${text('seat.taken')}$`));
    expect(r.seat('S1-B-4').getAttribute('aria-label')).toMatch(new RegExp(`${text('seat.free')}$`));
    // And when the store no longer keeps them (it was started again), the seats go until they are read again.
    fail = true;
    r.store.stop();
    r.store.start();
    await r.advance(3 * SECOND);
    expect(r.toggle('Stalls').getAttribute('aria-expanded')).toBe('true');
    expect(r.container.querySelector('button[data-seat]')).toBeNull();
  });

  it('balcony-2-levels shows two level headings, "Stalls" before "Balcony", each a heading element, with its own two sections under it', async () => {
    const r = await listRig({ chart: BALCONY });
    const headings = levelHeadings(r, 'Level:');
    expect(headings.map((heading) => heading.textContent)).toEqual(['Level: Stalls', 'Level: Balcony']);
    for (const heading of headings) expect(heading.tagName).toBe('H2');
    const [stalls, balcony] = headings as [HTMLElement, HTMLElement];
    expect(stalls.compareDocumentPosition(balcony) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(placesIn(under(stalls))).toEqual(['Stalls Left', 'Stalls Right']);
    expect(placesIn(under(balcony))).toEqual(['Balcony Left', 'Balcony Right']);
    // A section's heading is one level below its level's.
    expect(r.toggle('Balcony Left').parentElement?.tagName).toBe('H3');
  });

  it('theatre-50, of one level, shows no level heading', async () => {
    const r = await listRig();
    expect(levelHeadings(r, 'Level:')).toEqual([]);
    expect(r.container.textContent).not.toContain('Auditorium');
    expect(placesIn(r.container)).toEqual(['Stalls', 'Circle']);
    expect(r.toggle('Stalls').parentElement?.tagName).toBe('H2');
  });

  it('mixed-floor lists its section, its three tables and its standing area under one level', async () => {
    const r = await listRig({ chart: MIXED });
    expect(levelHeadings(r, 'Level:')).toEqual([]);
    expect(placesIn(r.container)).toEqual(['Front rows', 'Table 1', 'Table 2', 'Table 3']);
    const standing = under(within(r.container).getByRole('heading', { name: 'Standing floor' }));
    expect(within(standing).getByRole('spinbutton', { name: `Standing floor ${text('area.quantity')}` })).toBeTruthy();
    expect(within(standing).getByRole('button', { name: text('area.submit') })).toBeTruthy();
    expect(standing.textContent).toContain(text('section.free', { count: 150 }));
    // In the order of the chart: the section, the tables, the area.
    const last = r.toggle('Table 3');
    expect(last.compareDocumentPosition(standing) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('with level.name replaced by its key in brackets no level\'s heading shows a default English word', async () => {
    const r = await listRig({ chart: BALCONY, picker: { strings: { 'level.name': '[level.name] {name}' } } });
    const headings = levelHeadings(r, '[level.name]');
    expect(headings.map((heading) => heading.textContent)).toEqual(['[level.name] Stalls', '[level.name] Balcony']);
    expect(levelHeadings(r, 'Level')).toEqual([]);
    expect(r.container.textContent).not.toContain('Level');
  });
});

describe('the name of a seat', () => {
  it('the first seat\'s name is its section, row and seat, its flags and its state, in the default strings, and holds the price text when categoryText gives one', async () => {
    const r = await listRig();
    await r.open('Stalls');
    expect(r.seat('S1-A-1').getAttribute('aria-label')).toBe('Stalls, Row A, Seat 1, Wheelchair space, Free');
    expect(within(r.container).getByRole('button', { name: 'Stalls, Row A, Seat 1, Wheelchair space, Free' })).toBe(r.seat('S1-A-1'));
    expect(r.seat('S1-A-2').getAttribute('aria-label')).toBe('Stalls, Row A, Seat 2, Companion seat, Free');
    // Flags are words that are seen too, never a colour alone.
    expect(r.seat('S1-A-1').textContent).toContain(text('seat.wheelchair'));

    const priced = await listRig({ picker: { categoryText: { A: { name: 'Front', price: '40.00 EUR' } } } });
    await priced.open('Stalls');
    expect(priced.seat('S1-A-1').getAttribute('aria-label')).toBe('Stalls, Row A, Seat 1, 40.00 EUR, Wheelchair space, Free');
    expect(priced.toggle('Stalls').getAttribute('aria-label')).toBe('Stalls, Front, 40.00 EUR, 30 free');
  });

  it('a seat\'s price is that of its own category, else its row\'s, else the section\'s or the table\'s', async () => {
    const r = await listRig({ chart: MIXED, picker: { categoryText: { A: { price: '10.00' }, B: { price: '20.00' }, P: { price: '30.00' }, R: { price: '5.00' } } } });
    await r.open('Front rows');
    await r.open('Table 1');
    // Row 1 is of P; its seat 8 is of A, its own.
    expect(r.seat('S1-1-3').getAttribute('aria-label')).toBe('Front rows, Row Row 1, Seat 3, 30.00, Free');
    expect(r.seat('S1-1-8').getAttribute('aria-label')).toBe('Front rows, Row Row 1, Seat 8, 10.00, Free');
    // Row 2 has none: the section's A; its seat 8 is R, with a restricted view.
    expect(r.seat('S1-2-1').getAttribute('aria-label')).toBe('Front rows, Row Row 2, Seat 1, 10.00, Free');
    expect(r.seat('S1-2-8').getAttribute('aria-label')).toBe('Front rows, Row Row 2, Seat 8, 5.00, Restricted view, Free');
    // A table has no row: T1-1 is P of its own, the others the table's B.
    expect(r.seat('T1-1').getAttribute('aria-label')).toBe('Table 1, Seat Seat 1, 30.00, Free');
    expect(r.seat('T1-2').getAttribute('aria-label')).toBe('Table 1, Seat Seat 2, 20.00, Free');
  });

  it('a row is a group named by its row name, and holds its seats', async () => {
    const r = await listRig();
    await r.open('Stalls');
    const row = within(r.container).getByRole('group', { name: text('row.name', { name: 'A' }) });
    expect([...row.querySelectorAll('button[data-seat]')].map((seat) => seat.getAttribute('data-seat'))).toEqual(Array.from({ length: 10 }, (_, index) => `S1-A-${index + 1}`));
    expect(within(r.container).getAllByRole('group', { name: /^Row / })).toHaveLength(3);
  });

  it('a section is named by its own name: hall-50 has no "Section Section 1"', async () => {
    const r = await listRig({ chart: HALL });
    expect(placesIn(r.container)).toEqual(['Section 1', 'Section 2']);
    await r.open('Section 1');
    expect(r.seat('S1-A-3').getAttribute('aria-label')).toBe('Section 1, Row A, Seat 3, Free');
  });

  it('the separator of the parts of a name and the form of the clock are texts a host can give', async () => {
    const r = await listRig({ picker: { strings: { 'text.separator': ' / ', 'countdown.time': '{minutes} min {seconds} s' }, categoryText: { A: { price: '40.00' } } } });
    await r.open('Stalls');
    expect(r.seat('S1-A-1').getAttribute('aria-label')).toBe('Stalls / Row A / Seat 1 / 40.00 / Wheelchair space / Free');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    expect(within(cart(r)).getByRole('listitem').querySelector('[data-text]')?.textContent).toBe('Stalls / Row B / Seat 3 / Band A / 40.00');
    expect(within(r.container).getByRole('option', { name: 'Band A / 40.00' })).toBeTruthy();
    expect(within(cart(r)).getByRole('timer').textContent).toBe('10 min 00 s');
  });

  it('text only: a name, a host\'s text and a category text that look like markup make no element, and are shown as they are', async () => {
    const markup = '<img src=x onerror=alert(1)>';
    const chart = renamed(THEATRE, { S1: markup, 'S1-A': '<b>A</b>' });
    const r = await listRig({ chart, picker: { strings: { 'companion.needsWheelchair': '<img src=x onerror=alert(2)>' }, categoryText: { A: { name: '<i>Front</i>', price: '<img src=x onerror=alert(3)>' } } } });
    await r.open(markup);
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    await r.user.click(r.seat('S1-A-2'));
    expect(r.container.querySelectorAll('img, b, i, script')).toHaveLength(0);
    expect(r.toggle(markup).textContent).toContain(markup);
    expect(within(r.container).getByRole('group', { name: 'Row <b>A</b>' })).toBeTruthy();
    expect(within(cart(r)).getByRole('listitem').querySelector('[data-text]')?.textContent).toBe(`${markup}, Row B, Seat 3, <i>Front</i>, <img src=x onerror=alert(3)>`);
    expect(r.status()).toContain('<img src=x onerror=alert(2)>');
  });

  it('a seat with both flags is named as the wheelchair space it is', async () => {
    const r = await listRig({ chart: flagged(THEATRE, { 'S1-C-1': ['wheelchair', 'companion'], 'S1-C-2': ['wheelchair', 'companion'], 'S1-C-4': ['companion'] }) });
    await r.open('Stalls');
    expect(r.seat('S1-C-1').getAttribute('aria-label')).toBe('Stalls, Row C, Seat 1, Wheelchair space, Free');
    expect(r.seat('S1-C-4').getAttribute('aria-label')).toBe('Stalls, Row C, Seat 4, Companion seat, Free');
  });
});

describe('what the buyer asks for', () => {
  it('best available for 2 in category B holds two seats of the Circle', async () => {
    const r = await listRig();
    const form = within(r.container).getByRole('form', { name: text('best.heading') });
    await r.user.selectOptions(within(form).getByLabelText(text('best.category')), 'Band B');
    const quantity = within(form).getByLabelText(text('best.quantity'));
    await r.user.clear(quantity);
    await r.user.type(quantity, '2');
    await r.user.click(within(form).getByRole('button', { name: text('best.submit') }));
    await r.settle();
    expect(r.calls('createHold').map((call) => call.args[0])).toEqual([{ bestAvailable: { category: 'B', quantity: 2 } }]);
    const held = r.state().hold?.seats ?? [];
    expect(held).toHaveLength(2);
    for (const seat of held) expect(seat.section).toBe('Circle');
    expect(within(cart(r)).getAllByRole('listitem').map((item) => item.textContent?.startsWith('Circle, Row '))).toEqual([true, true]);
  });

  it('the best-available form asks for wheelchair spaces among the seats with a number of its own', async () => {
    const r = await listRig();
    const form = within(r.container).getByRole('form', { name: text('best.heading') });
    await r.user.selectOptions(within(form).getByLabelText(text('best.category')), 'Band A');
    const quantity = within(form).getByLabelText(text('best.quantity'));
    await r.user.clear(quantity);
    await r.user.type(quantity, '2');
    const spaces = within(form).getByLabelText(text('best.wheelchair'));
    await r.user.clear(spaces);
    await r.user.type(spaces, '1');
    await r.user.click(within(form).getByRole('button', { name: text('best.submit') }));
    await r.settle();
    expect(r.calls('createHold').map((call) => call.args[0])).toEqual([{ bestAvailable: { category: 'A', quantity: 2, accessible: { wheelchair: 1 } } }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
  });

  it('a standing request for 3 on hall-50 holds 3 places', async () => {
    const r = await listRig({ chart: HALL });
    const standing = under(within(r.container).getByRole('heading', { name: 'Standing' }));
    const quantity = within(standing).getByRole('spinbutton');
    await r.user.clear(quantity);
    await r.user.type(quantity, '3');
    await r.user.click(within(standing).getByRole('button', { name: text('area.submit') }));
    await r.settle();
    expect(r.calls('createHold').map((call) => call.args[0])).toEqual([{ places: { areaId: 'GA1', quantity: 3 } }]);
    expect(r.state().hold?.places).toEqual([{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 3 }]);
    expect(within(cart(r)).getByRole('listitem').textContent).toContain(`Standing, ${text('cart.places', { count: 3 })}`);
    // Its remove button asks for none.
    await r.user.click(within(cart(r)).getByRole('button', { name: new RegExp(`^${text('cart.remove')} Standing`) }));
    await r.settle();
    expect(r.state().hold).toBeNull();
  });

  it('a tap on a wheelchair space shows the question with its two answers, takes the focus, and the yes holds the seat', async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-A-1'));
    expect(r.state().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    const question = within(r.container).getByRole('group', { name: text('wheelchair.notice') });
    expect(document.activeElement).toBe(question);
    expect(writes(r)).toEqual([]);
    await r.user.click(within(question).getByRole('button', { name: text('wheelchair.confirm') }));
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    expect(within(r.container).queryByRole('group', { name: text('wheelchair.notice') })).toBeNull();
    // The buyer is back on the seat they asked about.
    expect(document.activeElement).toBe(r.seat('S1-A-1'));
  });

  it('the no to the question sends nothing and gives the focus back to the seat', async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-A-1'));
    const question = within(r.container).getByRole('group', { name: text('wheelchair.notice') });
    await r.user.click(within(question).getByRole('button', { name: text('wheelchair.cancel') }));
    await r.settle();
    expect(r.state().confirmation).toBeNull();
    expect(writes(r)).toEqual([]);
    expect(document.activeElement).toBe(r.seat('S1-A-1'));
  });

  it('while a hold has seats the foot shows one line of it: how many, the time left as the cart shows it, and a button to the cart', async () => {
    const r = await listRig();
    await r.open('Stalls');
    const summary = r.container.querySelector<HTMLElement>('.sp-foot > .sp-summary');
    if (summary === null) throw new Error('no line of the hold in the foot');
    const cartTime = (): string => r.container.querySelector('.sp-cart [role="timer"]')?.textContent ?? '';
    const time = (): string => summary.querySelector('.sp-timer')?.textContent ?? '';
    const count = (): string => summary.querySelector('.sp-summary-count')?.textContent ?? '';
    expect(summary.hidden).toBe(true);
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    expect(summary.hidden).toBe(false);
    expect(count()).toBe(text('cart.count', { count: 1 }));
    expect(time()).toBe(cartTime());
    expect(time()).toMatch(/^\d+:\d\d$/);
    // The cart's is the timer: the line's time is its text, no second timer of the same name.
    expect(summary.querySelector('[role="timer"]')).toBeNull();
    // It ticks with the cart's countdown, and the status region says nothing of the ticks.
    const before = time();
    const changes = regionChanges(r);
    await r.advance(3 * SECOND);
    expect(time()).not.toBe(before);
    expect(time()).toBe(cartTime());
    expect(changes()).toBe(0);
    expect(liveRegions(r.container).some((region) => region.contains(summary))).toBe(false);
    expect(liveRegions(summary)).toEqual([]);
    await r.user.click(r.seat('S1-B-4'));
    await r.settle();
    expect(count()).toBe(text('cart.count', { count: 2 }));
    // Its button takes the focus to the cart.
    const go = within(summary).getByRole('button', { name: text('cart.heading') });
    await r.user.click(go);
    expect(document.activeElement).toBe(r.container.querySelector('.sp-cart .sp-heading'));
    // Gone with the hold.
    await r.user.click(within(r.container).getByRole('button', { name: text('cart.release') }));
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(summary.hidden).toBe(true);
  });

  it("the line of the hold is in the foot's height from the draw that shows it", async () => {
    const r = await listRig();
    await r.open('Stalls');
    const root = r.container.querySelector<HTMLElement>('.sp-list');
    const foot = r.container.querySelector<HTMLElement>('.sp-foot');
    const summary = foot?.querySelector<HTMLElement>('.sp-summary');
    if (root === null || foot === null || summary === null || summary === undefined) throw new Error('no view');
    foot.getBoundingClientRect = () => {
      const height = summary.hidden ? 0 : 60;
      return { top: 700, bottom: 700 + height, left: 0, right: 400, width: 400, height, x: 0, y: 700, toJSON: () => ({}) } as DOMRect;
    };
    // After each draw of the view, which is the store's first listener: the margin with the line, wherever it shows.
    const seen: string[] = [];
    const stop = r.store.subscribe(() => {
      if (!summary.hidden) seen.push(root.style.getPropertyValue('--sp-foot-height'));
    });
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    stop();
    expect(summary.hidden).toBe(false);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((height) => height !== '60px')).toEqual([]);
  });

  it('the line of the hold counts the places of a standing area with the seats', async () => {
    const r = await listRig({ chart: sample('club-12') });
    r.store.requestPlaces('GA1', 2);
    await r.settle();
    expect(r.state().hold?.places?.[0]?.quantity).toBe(2);
    const summary = r.container.querySelector<HTMLElement>('.sp-foot > .sp-summary');
    expect(summary?.hidden).toBe(false);
    expect(summary?.querySelector('.sp-summary-count')?.textContent).toBe(text('cart.count', { count: 2 }));
    // Its words count tickets, not seats: the two here are places to stand.
    expect(summary?.querySelector('.sp-summary-count')?.textContent).toBe('Tickets held: 2');
  });

  it('a live hold whose only place has a quantity of 0 holds nothing: it is not read, and no line of the hold is shown', async () => {
    const zero: Hold = { holdId: 'hold-zero', state: 'active', version: 0, expiresAt: T0S + 600, now: T0S, seats: [], places: [{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 0 }] };
    const r = await listRig({ wrap: (inner) => ({ ...inner, readCurrentHold: async () => ({ ok: true as const, value: zero }) }) });
    await r.settle();
    // The store does not take it as the buyer's hold: a hold that holds nothing is no answer it can read.
    expect(r.state().hold).toBeNull();
    const summary = r.container.querySelector<HTMLElement>('.sp-foot > .sp-summary');
    if (summary === null) throw new Error('no line of the hold in the foot');
    expect(summary.hidden).toBe(true);
    expect(summary.querySelector('.sp-summary-count')?.textContent).toBe('');
  });

  it('the line of the hold counts the places held more than 0 times, beside a place of 0', async () => {
    const some: Hold = { holdId: 'hold-some', state: 'active', version: 0, expiresAt: T0S + 600, now: T0S, seats: [], places: [{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 0 }, { areaId: 'GA1', area: 'Standing', category: 'A', quantity: 2 }] };
    const r = await listRig({ wrap: (inner) => ({ ...inner, readCurrentHold: async () => ({ ok: true as const, value: some }) }) });
    await r.settle();
    expect(r.state().hold?.holdId).toBe('hold-some');
    const summary = r.container.querySelector<HTMLElement>('.sp-foot > .sp-summary');
    expect(summary?.hidden).toBe(false);
    expect(summary?.querySelector('.sp-summary-count')?.textContent).toBe('Tickets held: 2');
  });

  it('while the foot holds more than it shows and has no control of its own, it is a stop of Tab itself, named, and stops being one once it fits or has a control', async () => {
    const r = await listRig();
    await r.open('Stalls');
    const foot = r.container.querySelector<HTMLElement>('.sp-foot');
    const summary = foot?.querySelector<HTMLElement>('.sp-summary');
    const heading = r.container.querySelector<HTMLElement>('.sp-cart .sp-heading');
    if (foot === null || summary === null || summary === undefined || heading === null) throw new Error('no view');
    // What the foot holds: 130 px for a message, 60 for the line of the hold; it shows at most 100 of it.
    const holds = (): number => ((foot.querySelector('.sp-message')?.textContent ?? '') === '' ? 0 : 130) + (summary.hidden ? 0 : 60);
    Object.defineProperty(foot, 'scrollHeight', { get: holds, configurable: true });
    Object.defineProperty(foot, 'clientHeight', { get: () => Math.min(100, holds()), configurable: true });
    const stop = (): { tabindex: string | null; name: string | null } => ({ tabindex: foot.getAttribute('tabindex'), name: foot.getAttribute('aria-label') });
    const none = { tabindex: null, name: null };
    expect(stop()).toEqual(none);
    // A refusal with no hold: more than the foot shows, and nothing in it takes the focus.
    await r.user.click(r.seat('S1-A-2'));
    expect(holds()).toBe(130);
    expect(stop()).toEqual({ tabindex: '0', name: text('status.messages') });
    expect(within(r.container).getByRole('group', { name: text('status.messages') })).toBe(foot);
    // The buyer is on it when a hold comes, by the store's own call: the line's button is a control of the foot's, and
    // the focus goes to the cart's heading.
    foot.focus();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(summary.hidden).toBe(false);
    expect(stop()).toEqual(none);
    expect(document.activeElement).toBe(heading);
    // A refusal with the hold: more than the foot shows, and the line's button to scroll it with.
    await r.user.click(r.seat('S1-A-2'));
    expect(holds()).toBe(190);
    expect(stop()).toEqual(none);
  });

  it("a notice shown in the foot, which only the view itself puts the focus on, is no control of the foot's: a foot that holds more than it shows is still a stop of Tab", async () => {
    const r = await listRig();
    const foot = r.container.querySelector<HTMLElement>('.sp-foot');
    const notice = foot?.querySelector<HTMLElement>('.sp-notice');
    if (foot === null || notice === null || notice === undefined) throw new Error('no view');
    const holds = (): number => (notice.hidden ? 0 : 130);
    Object.defineProperty(foot, 'scrollHeight', { get: holds, configurable: true });
    Object.defineProperty(foot, 'clientHeight', { get: () => Math.min(100, holds()), configurable: true });
    // Holds paused: seats cannot be chosen, which the notice says, with no hold and no button.
    r.service.setState('paused_holds');
    await r.advance(6 * SECOND);
    expect(r.state().selectable).toBe(false);
    expect(notice.hidden).toBe(false);
    expect(notice.getAttribute('tabindex')).toBe('-1');
    expect([foot.getAttribute('tabindex'), foot.getAttribute('aria-label')]).toEqual(['0', text('status.messages')]);
    r.forget();
  });

  it('the question, when it opens, is scrolled to the top of the foot, which scrolls inside itself, and is left where the buyer scrolls it after', async () => {
    const r = await listRig();
    await r.open('Stalls');
    const foot = r.container.querySelector<HTMLElement>('.sp-foot');
    const question = foot?.querySelector<HTMLElement>('.sp-question');
    if (foot === null || question === null || question === undefined) throw new Error('no view');
    // The foot at 600 of the view, 100 tall; the question 150 down what it holds, wherever the foot is scrolled to.
    const box = (top: number, height: number): DOMRect => ({ top, bottom: top + height, left: 0, right: 400, width: 400, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    foot.getBoundingClientRect = () => box(600, 100);
    question.getBoundingClientRect = () => box(600 + 150 - foot.scrollTop, 240);
    // The buyer had scrolled the foot a little; a host's style gives the foot a border of 2 px at its top.
    foot.scrollTop = 30;
    Object.defineProperty(foot, 'clientTop', { value: 2 });
    // What holds the foot is scrolled to it the least it takes: nothing, where it is in the view.
    const toFoot: unknown[] = [];
    foot.scrollIntoView = (options?: boolean | ScrollIntoViewOptions) => {
      toFoot.push(options);
    };
    await r.user.click(r.seat('S1-A-1'));
    expect(question.hidden).toBe(false);
    expect(document.activeElement).toBe(question);
    // Its top at the top of what the foot shows, inside its border, with the room of a focus ring above it, from
    // wherever the foot was scrolled to.
    expect(foot.scrollTop).toBe(150 - 2 - 6);
    expect(toFoot).toEqual([{ block: 'nearest', inline: 'nearest' }]);
    // The buyer scrolls the foot: the draws that follow, a tick of the countdown among them, leave it there.
    foot.scrollTop = 20;
    await r.advance(2 * SECOND);
    r.store.openSection('S2');
    await r.settle();
    expect(r.state().confirmation?.seatId).toBe('S1-A-1');
    expect(foot.scrollTop).toBe(20);
    // Nor does the question's closing scroll the foot.
    await r.user.click(within(question).getByRole('button', { name: text('wheelchair.cancel') }));
    await r.settle();
    expect(question.hidden).toBe(true);
    expect(foot.scrollTop).toBe(20);
    expect(toFoot).toHaveLength(1);
  });

  it("the Escape key on the wheelchair question answers no, as its second button does: the question closes, nothing is held, the host's own question is not asked, and the key is taken, so that a host's listener sees it prevented", async () => {
    let hostAsked = 0;
    const r = await listRig({
      picker: {
        confirmAccessibleRequest: () => {
          hostAsked += 1;
          return true;
        },
      },
    });
    await r.open('Stalls');
    const question = r.container.querySelector<HTMLElement>('.sp-question');
    if (question === null) throw new Error('no question');
    // A host's own listener of the key, as a step back is: it hears whether the key was taken.
    const host: boolean[] = [];
    const listen = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') host.push(event.defaultPrevented);
    };
    document.addEventListener('keydown', listen);
    try {
      await r.user.click(r.seat('S1-A-1'));
      expect(question.hidden).toBe(false);
      expect(document.activeElement).toBe(question);
      expect(r.state().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
      await r.user.keyboard('{Escape}');
      await r.settle();
      expect(question.hidden).toBe(true);
      expect(r.state().confirmation).toBeNull();
      expect(r.state().awaitingHost).toBeNull();
      expect(r.state().hold).toBeNull();
      expect(writes(r)).toEqual([]);
      expect(hostAsked).toBe(0);
      expect(host).toEqual([true]);
      expect(document.activeElement).toBe(r.seat('S1-A-1'));
      // Asked again: another key in it is no answer, Tab moves to its first answer, and the Escape key there is the same no.
      await r.user.click(r.seat('S1-A-1'));
      expect(document.activeElement).toBe(question);
      await r.user.tab();
      expect(document.activeElement).toBe(within(question).getByRole('button', { name: text('wheelchair.confirm') }));
      await r.user.keyboard('{ArrowDown}');
      await r.settle();
      expect([question.hidden, r.state().confirmation, host]).toEqual([false, { kind: 'wheelchair', seatId: 'S1-A-1' }, [true]]);
      await r.user.keyboard('{Escape}');
      await r.settle();
      expect([question.hidden, r.state().confirmation, r.state().hold, hostAsked, host]).toEqual([true, null, null, 0, [true, true]]);
      expect(writes(r)).toEqual([]);
      // The question closed, the key on the seat is the host's.
      await r.user.keyboard('{Escape}');
      expect(host).toEqual([true, true, false]);
    } finally {
      document.removeEventListener('keydown', listen);
    }
  });

  it("the Escape key on the wheelchair question once it has closed, while the host's own question is open after its yes, is not taken and withdraws nothing: the host's yes still holds the seat", async () => {
    const answer = deferred<boolean>();
    const r = await listRig({ picker: { confirmAccessibleRequest: () => answer.promise } });
    await r.open('Stalls');
    const question = r.container.querySelector<HTMLElement>('.sp-question');
    if (question === null) throw new Error('no question');
    await r.user.click(r.seat('S1-A-1'));
    await r.user.click(within(question).getByRole('button', { name: text('wheelchair.confirm') }));
    await r.settle();
    expect(question.hidden).toBe(true);
    expect(r.state().awaitingHost).toEqual({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
    // A key on the closed question, where a page left the focus on it.
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    question.dispatchEvent(event);
    await r.settle();
    expect(event.defaultPrevented).toBe(false);
    expect(r.state().awaitingHost).toEqual({ kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' });
    answer.resolve(true);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
  });

  it("the foot's new height is the controls' scroll margin as soon as the view draws it, before any observer says so", async () => {
    const r = await listRig();
    await r.open('Stalls');
    const root = r.container.querySelector<HTMLElement>('.sp-list');
    const foot = r.container.querySelector<HTMLElement>('.sp-foot');
    if (root === null || foot === null) throw new Error('no view');
    // The foot as tall as what it shows: the question, or else a message.
    const question = foot.querySelector<HTMLElement>('.sp-question');
    const heightOf = (): number => (question !== null && !question.hidden ? 200 : (foot.querySelector('.sp-message')?.textContent ?? '') === '' ? 0 : 150);
    foot.getBoundingClientRect = () => ({ top: 700, bottom: 700 + heightOf(), left: 0, right: 400, width: 400, height: heightOf(), x: 0, y: 700, toJSON: () => ({}) }) as DOMRect;
    // The refusal's message makes the foot taller: a key pressed now scrolls with the margin of the foot as it is.
    await r.user.click(r.seat('S1-A-2'));
    expect(r.status()).toContain(text('companion.needsWheelchair'));
    expect(root.style.getPropertyValue('--sp-foot-height')).toBe('150px');
    // So does the question, drawn in the same moment as the rest of the foot: here asked by the host's own call, which
    // the list draws once.
    r.store.toggleSeat('S1-A-1');
    expect(question?.hidden).toBe(false);
    expect(root.style.getPropertyValue('--sp-foot-height')).toBe('200px');
    r.unmount();
    expect(root.style.getPropertyValue('--sp-foot-height')).toBe('');
  });

  it('a tap the store refuses is answered in the status region with the refusal\'s text', async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-A-2'));
    expect(r.status()).toContain(text('companion.needsWheelchair'));
    expect(writes(r)).toEqual([]);
  });
});

describe('the cart', () => {
  it('the cart\'s remove button changes the hold and Release seats ends it', async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.user.click(r.seat('S1-B-4'));
    await r.settle();
    const items = within(cart(r)).getAllByRole('listitem');
    expect(items.map((item) => item.querySelector('[data-text]')?.textContent)).toEqual(['Stalls, Row B, Seat 3, Band A', 'Stalls, Row B, Seat 4, Band A']);
    // A hold that is active says nothing of a payment, nor of being empty.
    expect(shown(cart(r))).not.toContain(text('code.HOLD_LOCKED'));
    expect(shown(cart(r))).not.toContain(text('cart.empty'));
    r.forget();
    const remove = within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Stalls, Row B, Seat 3, Band A` });
    await r.user.click(remove);
    await r.settle();
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 1, remove: { seats: ['S1-B-3'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
    expect(within(cart(r)).getAllByRole('listitem')).toHaveLength(1);
    // The focus does not fall out of the list with the item that went: it goes to the item that is left.
    expect(document.activeElement).toBe(within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Stalls, Row B, Seat 4, Band A` }));
    await r.user.click(within(cart(r)).getByRole('button', { name: text('cart.release') }));
    await r.settle();
    expect(r.calls('releaseHold')).toHaveLength(1);
    expect(r.state().hold).toBeNull();
    expect(within(cart(r)).queryAllByRole('listitem')).toEqual([]);
    expect(shown(cart(r))).toContain(text('cart.empty'));
  });

  it('Release seats is enabled in view-only when a hold exists', async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    r.service.setState('paused_holds');
    // The map is read at every third poll.
    await r.advance(6 * SECOND);
    expect(r.state().selectable).toBe(false);
    expect(shown(r.container)).toContain(text('status.viewOnly'));
    for (const seat of r.container.querySelectorAll('button[data-seat]')) expect(seat.getAttribute('aria-disabled')).toBe('true');
    const release = within(cart(r)).getByRole('button', { name: text('cart.release') });
    expect(release.hasAttribute('disabled')).toBe(false);
    expect(release.getAttribute('aria-disabled')).toBeNull();
    r.forget();
    await r.user.click(release);
    await r.settle();
    expect(writes(r)).toEqual(['releaseHold']);
    expect(r.state().hold).toBeNull();
  });

  it('the other-hold panel releases the other hold', async () => {
    let other = '';
    const r = await listRig({
      setup: async (service: MockService) => {
        other = ok(await service.adapter('buyer-1').createHold({ seats: ['S1-C-1', 'S1-C-2'] }, fresh())).holdId;
        service.lock(other);
        return {};
      },
    });
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    const panel = under(within(r.container).getByRole('heading', { name: text('other.heading') }));
    expect(within(panel).getByRole('timer').textContent).toBe('10:00');
    expect(r.status()).toContain(text('code.HOLD_IN_PAYMENT'));
    r.forget();
    await r.user.click(within(panel).getByRole('button', { name: text('other.release') }));
    await r.settle();
    expect(r.calls('releaseHold').map((call) => call.args[0])).toEqual([other]);
    expect(within(r.container).queryByRole('heading', { name: text('other.heading') })).toBeNull();
    // The panel that had the focus is hidden: the focus is on the heading of the cart.
    expect(document.activeElement).toBe(within(r.container).getByRole('heading', { name: text('cart.heading') }));
  });

  it('a hold that arrives locked is shown with its seats, and nothing is sent', async () => {
    const r = await listRig({
      current: true,
      setup: async (service: MockService) => {
        service.lock(ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3', 'S1-B-4'] }, fresh())).holdId);
        return {};
      },
    });
    await r.settle();
    expect(r.state().hold?.state).toBe('locked');
    expect(within(cart(r)).getAllByRole('listitem')).toHaveLength(2);
    expect(shown(cart(r))).toContain(text('code.HOLD_LOCKED'));
    expect(writes(r)).toEqual([]);
    for (const remove of within(cart(r)).getAllByRole('button', { name: new RegExp(`^${text('cart.remove')} `) })) expect(remove.getAttribute('aria-disabled')).toBe('true');
    await r.user.click(within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Stalls, Row B, Seat 3, Band A` }));
    await r.settle();
    expect(writes(r)).toEqual([]);
    expect(r.status()).toContain(text('code.HOLD_LOCKED'));
  });

  it('where a hold to resume cannot be read, the cart offers to start again, which releases it by its id', async () => {
    let holdId = '';
    const r = await listRig({
      wrap: failing('readHold', 'NETWORK'),
      setup: async (service: MockService) => {
        holdId = ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())).holdId;
        return { resumeHoldId: holdId };
      },
    });
    // The three sends of the read.
    await r.advance(2 * SECOND);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(true);
    expect(r.status()).toContain(text('code.NETWORK'));
    // No hold is shown, and none is said to be empty while it is being read.
    expect(shown(cart(r))).not.toContain(text('cart.empty'));
    const again = within(cart(r)).getByRole('button', { name: text('hold.startAgain') });
    r.forget();
    await r.user.click(again);
    await r.settle();
    expect(r.calls('releaseHold').map((call) => call.args[0])).toEqual([holdId]);
    expect(within(cart(r)).queryByRole('button', { name: text('hold.startAgain') })).toBeNull();
    expect(document.activeElement).toBe(within(r.container).getByRole('heading', { name: text('cart.heading') }));
  });

  it('on a split chart the cart removes a seat of a section that is not open, by opening the section the store found it in, whatever the hold prints', async () => {
    const r = await listRig({
      mock: { split: true },
      wrap: printing((section) => section.toUpperCase()),
      setup: async (service: MockService) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S2-D-1', 'S2-D-2'] }, fresh())).holdId }),
    });
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S2-D-1', 'S2-D-2']);
    expect(r.state().sections.S2).toBeUndefined();
    expect(r.state().holdSections).toEqual({ 'S2-D-1': 'S2', 'S2-D-2': 'S2' });
    r.forget();
    await r.user.click(within(cart(r)).getByRole('button', { name: `${text('cart.remove')} CIRCLE, Row D, Seat 1, Band B` }));
    await r.settle();
    expect(r.calls('readChartSection').map((call) => call.args[1])).toEqual(['S2']);
    expect(r.toggle('Circle').getAttribute('aria-expanded')).toBe('true');
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 0, remove: { seats: ['S2-D-1'] } }]);
    expect(ids(r.state().hold)).toEqual(['S2-D-2']);
  });

  it('a seat of the hold that no section has says so when its remove button is pressed, and nothing is sent', async () => {
    const r = await listRig({ wrap: printing((section) => section, true) });
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['GHOST-1', 'S1-B-3']);
    expect(r.state().holdSections['GHOST-1']).toBeUndefined();
    r.forget();
    await r.user.click(within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Nowhere, Row Z, Seat 1, Band B` }));
    await r.settle();
    expect(writes(r)).toEqual([]);
    expect(said(r)).toEqual([text('cart.notFound')]);
  });

  it('Remove on a seat of a section that is not loaded, while seats cannot be chosen, says why and opens nothing', async () => {
    const r = await listRig({
      mock: { split: true },
      setup: async (service: MockService) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S2-D-1', 'S2-D-2'] }, fresh())).holdId }),
    });
    await r.settle();
    r.service.setState('paused_holds');
    await r.advance(6 * SECOND);
    expect(r.state().selectable).toBe(false);
    r.forget();
    await r.user.click(within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Circle, Row D, Seat 1, Band B` }));
    await r.settle();
    expect(said(r)).toEqual([text('state.paused_holds')]);
    expect(r.calls('readChartSection')).toEqual([]);
    expect(r.toggle('Circle').getAttribute('aria-expanded')).toBe('false');
    expect(writes(r)).toEqual([]);
  });

  it('a removal that waits for a section that cannot be read: a press says it waits and asks again, and the seat is removed once the section can be had', async () => {
    let down = false;
    const reads: string[] = [];
    const r = await listRig({
      mock: { split: true },
      wrap: (inner) =>
        override(inner, {
          readChartSection: async (map, id) => {
            reads.push(id);
            return down ? { ok: false, code: 'NETWORK' } : (inner.readChartSection?.(map, id) ?? { ok: false, code: 'NOT_FOUND' });
          },
        }),
      setup: async (service: MockService) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S2-D-1', 'S2-D-2'] }, fresh())).holdId }),
    });
    await r.settle();
    expect(r.state().holdSections).toEqual({ 'S2-D-1': 'S2', 'S2-D-2': 'S2' });
    down = true;
    reads.length = 0;
    const remove = (): HTMLElement => within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Circle, Row D, Seat 1, Band B` });
    await r.user.click(remove());
    expect(said(r)).toEqual([text('status.loading')]);
    // The three sends of the read, and the store's message.
    await r.advance(1700);
    expect(reads).toEqual(['S2', 'S2', 'S2']);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    expect(ids(r.state().hold)).toEqual(['S2-D-1', 'S2-D-2']);
    // A second press asks again at once, and says why it waits.
    await r.user.click(remove());
    expect(reads).toHaveLength(4);
    expect(said(r)).toEqual([text('code.NETWORK'), text('status.loading')]);
    // The section can be had again: read at the next poll, and the removal is made.
    down = false;
    await r.advance(4 * SECOND);
    expect(r.state().sections.S2?.id).toBe('S2');
    expect(ids(r.state().hold)).toEqual(['S2-D-2']);
  });

  it('in view-only the remove buttons and the two submit buttons are aria-disabled, Release is not, and a press on one says why', async () => {
    const r = await listRig({ chart: HALL });
    await r.open('Section 1');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    r.service.setState('paused_holds');
    await r.advance(6 * SECOND);
    expect(r.state().selectable).toBe(false);
    const remove = within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Section 1, Row B, Seat 3, Floor` });
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    const form = within(r.container).getByRole('form', { name: text('best.heading') });
    expect(within(form).getByRole('button', { name: text('best.submit') }).getAttribute('aria-disabled')).toBe('true');
    const standing = under(within(r.container).getByRole('heading', { name: 'Standing' }));
    expect(within(standing).getByRole('button', { name: text('area.submit') }).getAttribute('aria-disabled')).toBe('true');
    expect(within(cart(r)).getByRole('button', { name: text('cart.release') }).getAttribute('aria-disabled')).toBeNull();
    r.forget();
    await r.user.click(remove);
    await r.settle();
    expect(writes(r)).toEqual([]);
    expect(said(r)).toEqual([text('state.paused_holds')]);
    await r.user.click(within(form).getByRole('button', { name: text('best.submit') }));
    expect(said(r)).toEqual([text('state.paused_holds')]);
    await r.user.click(within(standing).getByRole('button', { name: text('area.submit') }));
    expect(said(r)).toEqual([text('state.paused_holds')]);
    expect(writes(r)).toEqual([]);
  });

  it('a cart item holds the category\'s name and price, and the remove buttons of an active hold are not disabled', async () => {
    const r = await listRig({ picker: { categoryText: { A: { price: '40.00' } } } });
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    expect(within(cart(r)).getByRole('listitem').querySelector('[data-text]')?.textContent).toBe('Stalls, Row B, Seat 3, Band A, 40.00');
    expect(within(cart(r)).getByRole('button', { name: /^Remove / }).getAttribute('aria-disabled')).toBeNull();
  });

  it('between the release and the new hold of a swap the cart shows no empty state, and the focus stays on the seat', async () => {
    const r = await listRig({ mock: { latencyMs: 100 }, picker: { maxSeats: 1 } });
    await r.user.click(r.toggle('Stalls'));
    await r.advance(300);
    await r.user.click(r.seat('S1-B-3'));
    await r.advance(300);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    r.forget();
    // The seat held is given up and the one beside it chosen, before anything of either is sent: at the limit, the
    // store releases the hold and then makes a new one.
    r.seat('S1-B-3').focus();
    await r.user.keyboard(' ');
    await r.user.keyboard('{ArrowRight}');
    await r.user.keyboard(' ');
    const seat = r.seat('S1-B-4');
    let gap = false;
    for (let step = 0; step < 20; step += 1) {
      await r.advance(50);
      if (r.state().hold === null) gap = true;
      expect(shown(cart(r))).not.toContain(text('cart.empty'));
      expect(document.activeElement).toBe(seat);
    }
    expect(gap).toBe(true);
    expect(writes(r)).toEqual(['releaseHold', 'createHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
  });
});

describe('the status region and the countdown', () => {
  it('the status region speaks at 300, 120, 60 and 30 seconds, and at the end; the countdown is a timer that is not live', async () => {
    const r = await listRig();
    await r.open('Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    const timer = within(cart(r)).getByRole('timer', { name: text('countdown.label') });
    expect(timer.getAttribute('aria-live')).toBe('off');
    expect(timer.closest('[aria-live="polite"], [aria-live="assertive"], [role="status"], [role="alert"]')).toBeNull();
    expect(timer.textContent).toBe('10:00');
    const said = (time: string): string => text('countdown.announce', { time });
    await r.advance(299 * SECOND);
    expect(timer.textContent).toBe('5:01');
    expect(r.status()).not.toContain(said('5:00'));
    await r.advance(SECOND);
    expect(r.status()).toContain(said('5:00'));
    // Nothing more until the next mark: the region is not told every second.
    await r.advance(179 * SECOND);
    expect(r.status()).toContain(said('5:00'));
    await r.advance(SECOND);
    expect(r.status()).toContain(said('2:00'));
    await r.advance(60 * SECOND);
    expect(r.status()).toContain(said('1:00'));
    await r.advance(30 * SECOND);
    expect(r.status()).toContain(said('0:30'));
    await r.advance(30 * SECOND);
    expect(r.state().hold).toBeNull();
    expect(r.status()).toContain(text('countdown.ended'));
  });

  it('a map unavailable for good offers a way to try again, which starts the store again', async () => {
    const r = await listRig({
      setup: (service: MockService) => {
        service.failNext('readMap', { ok: false, code: 'BAD_REQUEST' });
        return {};
      },
    });
    expect(r.state().status).toBe('unavailable');
    expect(r.state().retrying).toBeUndefined();
    expect(r.status()).toContain(text('code.BAD_REQUEST'));
    // Nothing can be asked for without a map: the best-available form is not shown.
    expect(within(r.container).queryByRole('form', { name: text('best.heading') })).toBeNull();
    await r.user.click(within(r.container).getByRole('button', { name: text('status.retry') }));
    await r.settle();
    expect(r.state().status).toBe('ready');
    expect(placesIn(r.container)).toEqual(['Stalls', 'Circle']);
    expect(within(r.container).getByRole('form', { name: text('best.heading') })).toBeTruthy();
    expect(within(r.container).queryByRole('button', { name: text('status.retry') })).toBeNull();
    expect(document.activeElement).toBe(within(r.container).getByRole('heading', { name: text('cart.heading') }));
  });

  it('while the store reads a map answered NOT_FOUND again by itself, no way to try again is offered; once it stops for good, it is', async () => {
    const r = await listRig({
      setup: (service: MockService) => {
        service.failNext('readMap', { ok: false, code: 'NOT_FOUND' });
        service.failNext('readMap', { ok: false, code: 'BAD_REQUEST' });
        return {};
      },
    });
    expect(r.state().status).toBe('unavailable');
    expect(r.state().retrying).toBeDefined();
    expect(r.status()).toContain(text('code.NOT_FOUND'));
    expect(within(r.container).queryByRole('button', { name: text('status.retry') })).toBeNull();
    // The store's read five seconds after is refused for good: now the buyer may try again.
    await r.advance(5000);
    expect(r.state().retrying).toBeUndefined();
    expect(within(r.container).getByRole('button', { name: text('status.retry') })).toBeTruthy();
  });

  it('Try again that meets NOT_FOUND: the button goes, the focus stays in the list, and the map is shown by itself once it is had', async () => {
    const r = await listRig({
      setup: (service: MockService) => {
        service.failNext('readMap', { ok: false, code: 'BAD_REQUEST' });
        service.failNext('readMap', { ok: false, code: 'NOT_FOUND' });
        return {};
      },
    });
    await r.user.click(within(r.container).getByRole('button', { name: text('status.retry') }));
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    expect(r.state().retrying).toBeDefined();
    expect(within(r.container).queryByRole('button', { name: text('status.retry') })).toBeNull();
    expect(r.container.contains(document.activeElement)).toBe(true);
    await r.advance(5000);
    expect(r.state().status).toBe('ready');
    expect(placesIn(r.container)).toEqual(['Stalls', 'Circle']);
    expect(document.activeElement).toBe(within(r.container).getByRole('heading', { name: text('cart.heading') }));
  });

  it('a section that was open before the store was started again is open in the store again, and the focus is back on its seat', async () => {
    const r = await listRig();
    await r.open('Stalls');
    r.seat('S1-B-3').focus();
    r.store.stop();
    r.forget();
    r.store.start();
    await r.settle();
    expect(r.calls('readSectionTaken').map((call) => call.args[0])).toEqual(['S1']);
    expect(r.toggle('Stalls').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(r.seat('S1-B-3'));
  });

  it('a seat the buyer left before the chart came back does not take the focus back', async () => {
    const r = await listRig();
    await r.open('Stalls');
    r.seat('S1-B-3').focus();
    r.store.stop();
    r.store.start();
    // While the map loads again, the buyer goes on to another control.
    const release = within(cart(r)).getByRole('button', { name: text('cart.release') });
    release.focus();
    await r.settle();
    expect(r.toggle('Stalls').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(release);
  });

  it('a section whose seats the store hands over anew is drawn again, and the focus stays on the same seat', async () => {
    const r = await rig();
    const container = document.createElement('div');
    document.body.append(container);
    const handed: { state?: PickerState } = {};
    const listeners: (() => void)[] = [];
    const store: PickerStore = {
      ...r.store,
      getState: () => handed.state ?? r.store.getState(),
      subscribe: (listener) => {
        listeners.push(listener);
        return r.store.subscribe(listener);
      },
    };
    const unmount = mountListView(container, store, { adapter: r.window });
    container.querySelector<HTMLButtonElement>('button[data-place]')?.click();
    await r.settle();
    const before = container.querySelector<HTMLButtonElement>('button[data-seat="S1-B-3"]');
    before?.focus();
    const now = r.store.getState();
    handed.state = { ...now, sections: { ...now.sections, S1: structuredClone(now.sections.S1) } };
    for (const listener of listeners) listener();
    const after = container.querySelector<HTMLButtonElement>('button[data-seat="S1-B-3"]');
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    expect(document.activeElement).toBe(after);
    unmount();
    r.store.stop();
  });

  it('a section that closes with the focus on one of its seats hands the focus to its heading button', async () => {
    const r = await listRig();
    await r.open('Stalls');
    r.seat('S1-B-3').focus();
    // A click that does not move the focus, as a host's own control may make.
    r.toggle('Stalls').click();
    expect(r.toggle('Stalls').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(r.toggle('Stalls'));
  });
});

describe('mounting and unmounting', () => {
  it('applyTheme sets a custom property for each field the host gave, and none for the others, which the stylesheet decides', () => {
    const element = document.createElement('div');
    applyTheme(element, { text: '#000000', seatFree: '#111111', focusRing: '', categoryColors: { A: '#222222' } });
    expect(element.style.getPropertyValue('--sp-text')).toBe('#000000');
    expect(element.style.getPropertyValue('--sp-seat-free')).toBe('#111111');
    const names = [...element.style].filter((name) => name.startsWith('--sp-')).sort();
    expect(names).toEqual(['--sp-seat-free', '--sp-text']);
  });

  it('unmount gives the container back the inline values it had before the list was mounted', async () => {
    const r = await rig();
    const container = document.createElement('div');
    document.body.append(container);
    container.style.setProperty('--sp-text', 'rgb(1, 2, 3)');
    const unmount = mountListView(container, r.store, { adapter: r.window, theme: { text: '#000000', background: '#ffffff' } });
    expect(container.style.getPropertyValue('--sp-text')).toBe('#000000');
    expect(container.style.getPropertyValue('--sp-background')).toBe('#ffffff');
    unmount();
    expect(container.style.getPropertyValue('--sp-text')).toBe('rgb(1, 2, 3)');
    expect(container.style.getPropertyValue('--sp-background')).toBe('');
    r.store.stop();
  });

  it('unmount with the focus in the list gives the focus back to what had it when the list was mounted', async () => {
    const r = await rig();
    const opener = document.createElement('button');
    const container = document.createElement('div');
    document.body.append(opener, container);
    opener.focus();
    const unmount = mountListView(container, r.store, { adapter: r.window });
    container.querySelector<HTMLButtonElement>('button[data-place]')?.click();
    await r.settle();
    container.querySelector<HTMLButtonElement>('button[data-seat]')?.focus();
    expect(container.contains(document.activeElement)).toBe(true);
    unmount();
    expect(document.activeElement).toBe(opener);
    r.store.stop();
  });

  it('picker.css styles nothing outside the picker: every selector is under .sp-list, but the React component\'s own box', () => {
    const css = readFileSync(new NodeUrl('../picker.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...css.matchAll(/([^{};]+)\{/g)].map((match) => (match[1] ?? '').trim()).filter((prelude) => !prelude.startsWith('@') && !/^(?:from|to|\d+%)$/.test(prelude));
    expect(selectors.length).toBeGreaterThan(20);
    // The box the component draws the list in, and nothing else: of no weight, so that a host's class wins over it.
    const own: string[] = selectors.filter((prelude) => prelude === ':where(.sp-picker)');
    expect(own).toHaveLength(1);
    for (const prelude of selectors.filter((other) => !own.includes(other))) for (const selector of prelude.split(',')) expect(selector.trim(), prelude).toMatch(/^\.sp-list(?![\w-])/);
  });

  it('unmount removes every listener and node', async () => {
    const r = await rig();
    const container = document.createElement('div');
    document.body.append(container);
    let live = 0;
    const store: PickerStore = {
      ...r.store,
      subscribe: (listener) => {
        live += 1;
        const end = r.store.subscribe(listener);
        return () => {
          live -= 1;
          end();
        };
      },
    };
    const toggles = vi.spyOn(store, 'toggleSeat');
    const added: { target: EventTarget; options: unknown }[] = [];
    const original = EventTarget.prototype.addEventListener;
    const spy = vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (this: EventTarget, type, listener, options) {
      added.push({ target: this, options });
      original.call(this, type, listener, options);
    });
    const unmount = mountListView(container, store, { adapter: r.window, theme: { text: '#000000' } });
    spy.mockRestore();
    expect(live).toBe(1);
    expect(added.length).toBeGreaterThan(0);
    const toggle = container.querySelector<HTMLButtonElement>('button[data-place]');
    toggle?.click();
    await r.settle();
    const seat = container.querySelector<HTMLButtonElement>('button[data-seat]');
    expect(seat).not.toBeNull();
    unmount();
    expect(container.childNodes).toHaveLength(0);
    expect(live).toBe(0);
    expect(container.style.getPropertyValue('--sp-text')).toBe('');
    // Every listener was added with a signal, and every signal is aborted.
    for (const { options } of added) expect((options as { signal?: AbortSignal } | undefined)?.signal?.aborted).toBe(true);
    // A node that was kept from before answers nothing, and the store's changes draw nothing.
    seat?.click();
    seat?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(toggles).not.toHaveBeenCalled();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(container.childNodes).toHaveLength(0);
    r.store.stop();
  });
});

describe('the headers of the places, the seats and the top of the list', () => {
  /** The names 0.2.0's list gave these seats, free, in the default texts. */
  const NAME_AT_V0_2_0: Record<string, string> = {
    'S1-A-1': 'Stalls, Row A, Seat 1, Wheelchair space, Free',
    'S1-A-2': 'Stalls, Row A, Seat 2, Companion seat, Free',
    'S1-B-3': 'Stalls, Row B, Seat 3, Free',
  };

  /** The accessible name of a button of the document, as the queries of testing-library compute it. */
  function accessibleName(element: HTMLElement): string {
    let name: string | undefined;
    within(document.body).getByRole('button', {
      name: (computed, found) => {
        if (found === element) name = computed;
        return found === element;
      },
    });
    if (name === undefined) throw new Error('no name');
    return name;
  }

  /** What an SVG draws, element by element: its name, its attributes and the colours set through its style. */
  const drawn = (svg: Element | null): unknown[] =>
    [...(svg?.children ?? [])].map((child) => ({
      tag: child.tagName,
      attributes: Object.fromEntries([...child.attributes].map((attribute) => [attribute.name, attribute.value])),
    }));

  it('a section header is one button with aria-expanded, holding the name and "Band A · $25.00 · Free: 22"', async () => {
    const r = await listRig({ picker: { strings: { 'section.free': 'Free: {count}' }, categoryText: { A: { price: '$25.00' } } } });
    r.service.takeAsOther(Array.from({ length: 8 }, (_, index) => `S1-C-${index + 3}`));
    // The next read of availability.
    await r.advance(2 * SECOND);
    const head = r.toggle('Stalls');
    const heading = head.parentElement;
    expect(heading?.tagName).toBe('H2');
    expect(heading?.querySelectorAll('button')).toHaveLength(1);
    expect(head.className).toBe('sp-section-head');
    expect(head.getAttribute('aria-expanded')).toBe('false');
    // The name, then the band's dot and its line; nothing of it is a control of its own.
    expect([...head.children].map((child) => child.getAttribute('class'))).toEqual(['sp-section-name', 'sp-section-line']);
    expect(head.querySelector('.sp-section-name')?.textContent).toBe('Stalls');
    const line = head.querySelector('.sp-section-line');
    expect(line?.textContent).toBe('Band A · $25.00 · Free: 22');
    const dot = line?.firstElementChild;
    expect(dot?.getAttribute('class')).toBe('sp-section-dot');
    expect(dot?.tagName.toLowerCase()).toBe('svg');
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
    // The dot is a free seat's mark in the band's colour, the chart's for band A.
    expect(drawn(dot ?? null)).toEqual(drawn(markSvg(document, { state: 'free', flags: [], colours: { fill: '#1F6FEB' } as MarkColours }, 13)));
    // Its name is what 0.2.0 named it: the name and the words of each category, the line adding nothing to hear.
    expect(head.getAttribute('aria-label')).toBe('Stalls, Band A, $25.00, Free: 22');
    expect(accessibleName(head)).toBe('Stalls, Band A, $25.00, Free: 22');
    // A band the host gives no price is its name alone.
    expect(r.toggle('Circle').querySelector('.sp-section-line')?.textContent).toBe('Band B · Free: 20');
    // Without the colours of categories, the dot is a free seat's of the theme.
    const plain = await listRig({ picker: { theme: { noCategoryColors: true } } });
    expect(drawn(plain.toggle('Stalls').querySelector('.sp-section-dot'))).toEqual(drawn(markSvg(document, { state: 'free', flags: [], colours: { fill: 'var(--sp-seat-free, #57606A)' } as MarkColours }, 13)));
    await r.open('Stalls');
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(head.getAttribute('aria-controls') ?? '')?.contains(r.seat('S1-B-3'))).toBe(true);
  });

  it("a wheelchair space's button carries the wheelchair glyph before its number, hidden from assistive technology, and its accessible name is as before", async () => {
    const r = await listRig();
    await r.open('Stalls');
    const seatButton = (seatId: string): HTMLButtonElement => r.seat(seatId);
    const button = seatButton('S1-A-1');
    expect(button.querySelector('.sp-seat-glyph')!.getAttribute('aria-hidden')).toBe('true');
    expect(accessibleName(button)).toBe(NAME_AT_V0_2_0['S1-A-1']);
    // The glyph, then the number: the map's mark of a free wheelchair space, in the button's own colour, its figure
    // cut out in the background's.
    const glyph = button.querySelector('.sp-seat-glyph');
    const number = button.querySelector('.sp-seat-number');
    expect(number?.textContent).toBe('1');
    expect(glyph!.compareDocumentPosition(number!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const own = { fill: 'currentColor', text: 'currentColor', background: 'var(--sp-background, #FFFFFF)' } as MarkColours;
    expect(drawn(glyph)).toEqual(drawn(markSvg(document, { state: 'free', flags: ['wheelchair'], colours: own }, 16)));
    // A companion seat has the map's diamond; a seat with no flag has no glyph. Each is named as before.
    expect(drawn(seatButton('S1-A-2').querySelector('.sp-seat-glyph'))).toEqual(drawn(markSvg(document, { state: 'free', flags: ['companion'], colours: own }, 16)));
    expect(seatButton('S1-B-3').querySelector('.sp-seat-glyph')).toBeNull();
    for (const seatId of ['S1-A-2', 'S1-B-3']) expect(accessibleName(seatButton(seatId))).toBe(NAME_AT_V0_2_0[seatId]);
    // Taken, held and on its way, the glyph stays and the name ends as before.
    r.service.takeAsOther(['S1-A-2']);
    await r.advance(2 * SECOND);
    expect(seatButton('S1-A-2').querySelector('.sp-seat-glyph')).not.toBeNull();
    expect(accessibleName(seatButton('S1-A-2'))).toBe('Stalls, Row A, Seat 2, Companion seat, Taken');
    // A restricted view has the map's bar over its mark.
    const mixed = await listRig({ chart: MIXED });
    await mixed.open('Front rows');
    expect(drawn(mixed.seat('S1-2-8').querySelector('.sp-seat-glyph'))).toEqual(drawn(markSvg(document, { state: 'free', flags: ['restricted_view'], colours: own }, 16)));
  });

  it('a seat on its way into the hold keeps the ARIA 0.2.0 gave it: pressed, named with the word of a seat on its way, and not busy', async () => {
    const r = await listRig();
    await r.open('Stalls');
    r.seat('S1-B-3').click();
    expect(r.state().pending.add).toEqual(['S1-B-3']);
    const button = r.seat('S1-B-3');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.hasAttribute('aria-busy')).toBe(false);
    expect(accessibleName(button)).toBe(`Stalls, Row B, Seat 3, ${text('seat.pending')}`);
    await r.settle();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(accessibleName(button)).toBe(`Stalls, Row B, Seat 3, ${text('seat.yours')}`);
  });

  it('a seat on its way out of the hold shows Releasing, and its name says so, until the service answers: free once it has, held again where it refused', async () => {
    const r = await listRig();
    await r.open('Stalls');
    for (const seatId of ['S1-B-3', 'S1-B-4', 'S1-B-5']) r.seat(seatId).click();
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4', 'S1-B-5']);
    // The removal is on its way: the seat is neither free nor held, and is not pressed.
    r.seat('S1-B-4').click();
    expect(r.state().pending.remove).toEqual(['S1-B-4']);
    const button = r.seat('S1-B-4');
    expect(button.className).toBe('sp-seat sp-seat--releasing');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(accessibleName(button)).toBe(`Stalls, Row B, Seat 4, ${text('seat.releasing')}`);
    expect(text('seat.releasing')).not.toBe(text('seat.free'));
    // The service answers: free.
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-5']);
    expect(button.className).toBe('sp-seat sp-seat--free');
    expect(accessibleName(button)).toBe(`Stalls, Row B, Seat 4, ${text('seat.free')}`);
    // A removal the service refuses (the hold is locked meanwhile): Releasing while it is on its way, then held again.
    r.service.lock(r.state().hold?.holdId ?? '');
    r.seat('S1-B-5').click();
    expect(r.state().pending.remove).toEqual(['S1-B-5']);
    expect(r.seat('S1-B-5').className).toBe('sp-seat sp-seat--releasing');
    expect(accessibleName(r.seat('S1-B-5'))).toBe(`Stalls, Row B, Seat 5, ${text('seat.releasing')}`);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-5']);
    expect(r.state().pending.remove).toEqual([]);
    expect(r.seat('S1-B-5').className).toBe('sp-seat sp-seat--yours');
    expect(r.seat('S1-B-5').getAttribute('aria-pressed')).toBe('true');
    expect(accessibleName(r.seat('S1-B-5'))).toBe(`Stalls, Row B, Seat 5, ${text('seat.yours')}`);
  });

  it("a seat whose category differs from its section's shows its price on a second line; no other seat shows a price", async () => {
    const r = await listRig({ chart: MIXED, picker: { categoryText: { A: { price: '10.00' }, B: { price: '20.00' }, P: { price: '30.00' }, R: { price: '5.00' } } } });
    await r.open('Front rows');
    await r.open('Table 1');
    // Row 1 is of P in a section of A, but its seat 8, which is of A; row 2's seat 8 is of R; T1-1 is of P at a table of B.
    const priced = (seatId: string): string | null => r.seat(seatId).querySelector('.sp-seat-price')?.textContent ?? null;
    const expected: Record<string, string> = { 'S1-1-1': '30.00', 'S1-1-2': '30.00', 'S1-1-3': '30.00', 'S1-1-4': '30.00', 'S1-1-5': '30.00', 'S1-1-6': '30.00', 'S1-1-7': '30.00', 'S1-2-8': '5.00', 'T1-1': '30.00' };
    const seats = [...r.container.querySelectorAll<HTMLButtonElement>('button[data-seat]')].map((seat) => seat.getAttribute('data-seat') ?? '');
    expect(seats).toHaveLength(22);
    for (const seatId of seats) expect(priced(seatId), seatId).toBe(expected[seatId] ?? null);
    // The second line, after the number and its words; the name holds the price as before.
    const button = r.seat('S1-1-3');
    expect(button.lastElementChild?.className).toBe('sp-seat-price');
    expect(button.getAttribute('aria-label')).toBe('Front rows, Row Row 1, Seat 3, 30.00, Free');
    // With no price for the category, there is no line.
    const plain = await listRig({ chart: MIXED });
    await plain.open('Front rows');
    expect(plain.container.querySelector('.sp-seat-price')).toBeNull();
    // The rows a place keeps while its taken seats are not read have the same prices, so that their coming moves nothing.
    let fail = true;
    const waiting = await listRig({ chart: MIXED, picker: { categoryText: { P: { price: '30.00' }, R: { price: '5.00' } } }, wrap: failing('readSectionTaken', 'NETWORK', () => fail) });
    await waiting.open('Front rows');
    await waiting.advance(3 * SECOND);
    const prices = (): (string | null)[][] =>
      [...waiting.container.querySelectorAll('.sp-row')].map((row) => [...row.querySelectorAll('.sp-seat')].map((seat) => seat.querySelector('.sp-seat-price')?.textContent ?? null));
    expect(waiting.container.querySelector('.sp-row--reserve')).not.toBeNull();
    const kept = prices();
    expect(kept.flat().filter((price) => price !== null)).toEqual([...Array.from({ length: 7 }, () => '30.00'), '5.00']);
    fail = false;
    await waiting.advance(10 * SECOND);
    expect(waiting.container.querySelector('.sp-row--reserve')).toBeNull();
    expect(prices()).toEqual(kept);
  });

  it('Best available seats is a disclosure row with aria-expanded that opens the form inline, then the key, at the top of the list', async () => {
    const r = await listRig();
    const root = r.container.querySelector<HTMLElement>('.sp-list');
    if (root === null) throw new Error('no list');
    expect([...root.children].map((child) => child.className.split(' ')[0])).toEqual(['sp-best-row', 'sp-best', 'sp-legend', 'sp-places', 'sp-cart', 'sp-foot']);
    const row = root.querySelector<HTMLButtonElement>(':scope > button.sp-best-row');
    const form = root.querySelector<HTMLFormElement>(':scope > form.sp-best');
    if (row === null || form === null) throw new Error('no row');
    expect(row.getAttribute('type')).toBe('button');
    expect(accessibleName(row)).toBe(text('best.heading'));
    expect(row.getAttribute('aria-controls')).toBe(form.id);
    expect(row.nextElementSibling).toBe(form);
    // Open at first, so that the form is a few presses of Tab from the top; a press closes it, and another opens it.
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(within(r.container).getByRole('form', { name: text('best.heading') })).toBe(form);
    await r.user.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(within(r.container).queryByRole('form', { name: text('best.heading') })).toBeNull();
    expect(document.activeElement).toBe(row);
    await r.user.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(form.hidden).toBe(false);
    // The key: the marks the list shows, never the categories, each drawn as the map draws it. The buyer's always; a
    // wheelchair space and a companion seat, which theatre-50 has; taken and on its way keep their room and show only
    // while a seat is so.
    const key = root.querySelector('.sp-legend');
    const items = [...(key?.children ?? [])] as HTMLElement[];
    const words = items.map((item) => item.textContent);
    expect(words).toEqual([text('seat.yours'), text('seat.taken'), text('seat.pending'), text('seat.wheelchair'), text('seat.companion'), text('seat.restrictedView')]);
    const seen = (): string[] => items.filter((item) => !item.hidden && item.style.getPropertyValue('visibility') !== 'hidden').map((item) => item.textContent ?? '');
    const laidOut = (): string[] => items.filter((item) => !item.hidden).map((item) => item.textContent ?? '');
    expect(seen()).toEqual([text('seat.yours'), text('seat.wheelchair'), text('seat.companion')]);
    expect(laidOut()).toEqual([text('seat.yours'), text('seat.taken'), text('seat.pending'), text('seat.wheelchair'), text('seat.companion')]);
    expect(key?.textContent).not.toContain('Band');
    // The eye's, as the marks are: each seat's name says its flags and its state in words, and nothing of the key is heard.
    expect(key?.getAttribute('aria-hidden')).toBe('true');
    expect(drawn(items[0]?.querySelector('svg') ?? null)).toEqual(
      drawn(markSvg(document, { state: 'yours', flags: [], colours: { fill: 'var(--sp-seat-free, #57606A)', text: 'var(--sp-text, #1F2328)', background: 'var(--sp-background, #FFFFFF)', seatYours: 'var(--sp-seat-yours, #1A7F37)', seatPending: 'var(--sp-seat-pending, #9A6700)', seatTaken: 'var(--sp-seat-taken, #818B98)', seatTakenFill: 'var(--sp-seat-taken-fill, #D0D7DE)' } }, 16)),
    );
    // A taken seat shown, and a seat on its way: their entries show, and the key keeps its height.
    r.service.takeAsOther(['S1-C-9']);
    await r.open('Stalls');
    expect(seen()).toEqual([text('seat.yours'), text('seat.taken'), text('seat.wheelchair'), text('seat.companion')]);
    r.seat('S1-B-3').click();
    expect(r.state().pending.add).toEqual(['S1-B-3']);
    expect(seen()).toEqual([text('seat.yours'), text('seat.taken'), text('seat.pending'), text('seat.wheelchair'), text('seat.companion')]);
    expect(laidOut()).toEqual([text('seat.yours'), text('seat.taken'), text('seat.pending'), text('seat.wheelchair'), text('seat.companion')]);
    await r.settle();
    expect(seen()).toEqual([text('seat.yours'), text('seat.taken'), text('seat.wheelchair'), text('seat.companion')]);
    // Where nothing can be asked for, the row goes with the form, and comes back with it.
    const lost = await listRig({
      setup: (service: MockService) => {
        service.failNext('readMap', { ok: false, code: 'BAD_REQUEST' });
        return {};
      },
    });
    const lostRow = lost.container.querySelector<HTMLElement>('.sp-best-row');
    expect(lost.state().status).toBe('unavailable');
    expect(lostRow?.hidden).toBe(true);
    await lost.user.click(within(lost.container).getByRole('button', { name: text('status.retry') }));
    await lost.settle();
    expect(lostRow?.hidden).toBe(false);
    expect(lostRow?.getAttribute('aria-expanded')).toBe('true');
  });

  it("on a split chart the key keeps the room of each flag's entry, unseen, until a section read has a seat of the flag, so that its height changes with no press of a seat", async () => {
    const r = await listRig({ mock: { split: true } });
    const items = [...(r.container.querySelector('.sp-list > .sp-legend')?.children ?? [])] as HTMLElement[];
    const seen = (): string[] => items.filter((item) => !item.hidden && item.style.getPropertyValue('visibility') !== 'hidden').map((item) => item.textContent ?? '');
    const laidOut = (): string[] => items.filter((item) => !item.hidden).map((item) => item.textContent ?? '');
    const every = [text('seat.yours'), text('seat.taken'), text('seat.pending'), text('seat.wheelchair'), text('seat.companion'), text('seat.restrictedView')];
    // No section read yet: no flag is known, and each flag's entry keeps its room, as a taken seat's does.
    expect(r.state().sections).toEqual({});
    expect(seen()).toEqual([text('seat.yours')]);
    expect(laidOut()).toEqual(every);
    // The stalls read, with their wheelchair space and companion seat: those entries show, in the room they had.
    await r.open('Stalls');
    expect(r.state().sections.S1).toBeDefined();
    expect(seen()).toEqual([text('seat.yours'), text('seat.wheelchair'), text('seat.companion')]);
    expect(laidOut()).toEqual(every);
    // Every section read: a restricted view's entry, which no seat has, keeps its room still.
    await r.open('Circle');
    expect(Object.keys(r.state().sections).sort()).toEqual(['S1', 'S2']);
    expect(laidOut()).toEqual(every);
    // A chart that came whole knows its flags with its index: an entry no seat has is left out.
    const whole = await listRig();
    const wholeItems = [...(whole.container.querySelector('.sp-list > .sp-legend')?.children ?? [])] as HTMLElement[];
    expect(wholeItems.filter((item) => !item.hidden).map((item) => item.textContent ?? '')).toEqual(every.slice(0, 5));
  });

  it("the key shows no Taken where the only taken seat of the places read is the buyer's own, held, which the section's document lists, as every document does, and shows it once another's seat is taken", async () => {
    const r = await listRig();
    const items = [...(r.container.querySelector('.sp-list > .sp-legend')?.children ?? [])] as HTMLElement[];
    const seen = (): string[] => items.filter((item) => !item.hidden && item.style.getPropertyValue('visibility') !== 'hidden').map((item) => item.textContent ?? '');
    await r.open('Stalls');
    await r.user.click(r.seat('S1-A-5'));
    await r.advance(6000);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-5']);
    expect([...(r.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(seen()).not.toContain(text('seat.taken'));
    r.service.takeAsOther(['S1-C-1']);
    await r.advance(6000);
    await r.settle();
    expect(r.state().taken.S1?.has('S1-C-1')).toBe(true);
    expect(seen()).toContain(text('seat.taken'));
  });

  it("the key shows no Taken for a seat on its way into the buyer's hold that the section's document lists, read after the request reached the service and before its answer came, nor once the hold is answered; where the request is refused, the seat being another buyer's, it shows Taken after the next read: Stalls Row A Seat 5", async () => {
    const keyNow = async (wrap: ReturnType<typeof heldBack>) => {
      const r = await listRig({ wrap });
      const items = [...(r.container.querySelector('.sp-list > .sp-legend')?.children ?? [])] as HTMLElement[];
      await r.open('Stalls');
      return { r, seen: (): string[] => items.filter((item) => !item.hidden && item.style.getPropertyValue('visibility') !== 'hidden').map((item) => item.textContent ?? '') };
    };
    const answer = deferred<undefined>();
    const { r, seen } = await keyNow(heldBack(answer.promise));
    r.store.toggleSeat('S1-A-5');
    await r.advance(6000);
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().pending.add).toEqual(['S1-A-5']);
    expect([...(r.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(seen()).not.toContain(text('seat.taken'));
    answer.resolve(undefined);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-5']);
    expect(seen()).not.toContain(text('seat.taken'));
    // Another buyer took the seat before the request reached the service, which refuses it.
    const refusal = deferred<undefined>();
    const lost = await keyNow(heldBack(refusal.promise));
    lost.r.service.takeAsOther(['S1-A-5']);
    lost.r.store.toggleSeat('S1-A-5');
    await lost.r.advance(6000);
    await lost.r.settle();
    expect(lost.r.state().pending.add).toEqual(['S1-A-5']);
    expect([...(lost.r.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(lost.seen()).not.toContain(text('seat.taken'));
    refusal.resolve(undefined);
    await lost.r.advance(6000);
    await lost.r.settle();
    expect(lost.r.state().hold).toBeNull();
    expect(lost.r.state().pending.add).toEqual([]);
    expect([...(lost.r.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
    expect(lost.seen()).toContain(text('seat.taken'));
  });

  it("a seat the buyer gave up that another buyer takes before the next poll is shown taken from that poll, which reads its section, though the section's v is what it was when its document listed the buyer's seat; one nobody takes is shown free after it: Stalls Row A Seat 5", async () => {
    /** A list with Stalls Row A Seat 5 held, the stalls read while it was, and given up. */
    const givenUp = async (): Promise<ListRig> => {
      const made = await listRig();
      await made.open('Stalls');
      made.store.toggleSeat('S1-A-5');
      await made.advance(6000);
      await made.settle();
      expect([...(made.state().taken.S1 ?? [])]).toEqual(['S1-A-5']);
      made.store.toggleSeat('S1-A-5');
      await made.settle();
      expect(made.state().hold).toBeNull();
      expect(made.seat('S1-A-5').classList.contains('sp-seat--free')).toBe(true);
      return made;
    };
    const r = await givenUp();
    r.service.takeAsOther(['S1-A-5']);
    await r.advance(2000);
    expect(r.state().taken.S1?.has('S1-A-5')).toBe(true);
    expect(r.seat('S1-A-5').classList.contains('sp-seat--taken')).toBe(true);
    // Nobody takes it.
    const plain = await givenUp();
    await plain.advance(2000);
    expect(plain.state().taken.S1?.has('S1-A-5')).toBe(false);
    expect(plain.seat('S1-A-5').classList.contains('sp-seat--free')).toBe(true);
  });

  it('a standing area is a card with its summary line, the stepper and Reserve places; a table is a card of its seats', async () => {
    const r = await listRig({ chart: sample('club-12'), picker: { strings: { 'section.free': 'Free: {count}', 'area.submit': 'Reserve places' }, categoryText: { B: { price: 'CA$15.00' } } } });
    const area = r.container.querySelector<HTMLElement>('[data-area="GA1"]');
    if (area === null) throw new Error('no area');
    expect(area.className).toBe('sp-place sp-area');
    expect(within(area).getByRole('heading', { name: 'Floor' })).toBeTruthy();
    const line = area.querySelector('.sp-section-line');
    expect(line?.textContent).toBe('Standing · CA$15.00 · Free: 2');
    expect(line?.firstElementChild?.getAttribute('class')).toBe('sp-section-dot');
    expect(within(area).getByRole('spinbutton', { name: `Floor ${text('area.quantity')}` })).toBeTruthy();
    const submit = within(area).getByRole('button', { name: 'Reserve places' });
    expect(submit.getAttribute('type')).toBe('submit');
    // A table: a card with its header, and its seats in it once it is open.
    const head = r.toggle('Table 1');
    expect(head.className).toBe('sp-section-head');
    const card = head.closest('.sp-place');
    expect(card?.tagName).toBe('SECTION');
    await r.open('Table 1');
    expect([...(card?.querySelectorAll('button[data-seat]') ?? [])].map((seat) => seat.getAttribute('data-seat'))).toEqual(['T1-1', 'T1-2']);
    expect(within(card as HTMLElement).getByRole('group', { name: 'Table 1' })).toBeTruthy();
  });
});
