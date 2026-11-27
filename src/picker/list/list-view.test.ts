// @vitest-environment jsdom
// The list: a purchase by keyboard and screen reader, drawn from the store on
// the mock. What it draws for each state of the store, and what each control
// asks of the store. The keys and the focus are in `keyboard.test.ts`; the
// checks of accessibility and of the texts in `a11y.test.ts`.

import { within } from '@testing-library/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockService } from '../../mock/index';
import type { PickerStore } from '../store';
import { formatString, type StringKey } from '../strings';
import { defaultTheme } from '../theme';
import { BALCONY, HALL, MIXED, THEATRE, failing, flagged, fresh, ids, ok, rig } from '../rig.test';
import { applyTheme } from './apply-theme';
import { cleanUp, listRig, shown, type ListRig } from './list-rig.test';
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
  [...element.querySelectorAll('button[aria-expanded]')].map((button) => (button.getAttribute('aria-label') ?? '').split(', ')[0] ?? '');

/** The part of the list that a heading heads. */
const under = (heading: HTMLElement): HTMLElement => {
  const parent = heading.parentElement;
  if (parent === null) throw new Error('a heading with no parent');
  return parent;
};

const cart = (r: ListRig): HTMLElement => under(within(r.container).getByRole('heading', { name: text('cart.heading') }));

describe('the levels, the sections, the tables and the standing areas', () => {
  it('a section with 0 free can be opened', async () => {
    const r = await listRig();
    r.service.takeAsOther(CIRCLE);
    // The next read of availability.
    await r.advance(2 * SECOND);
    const circle = r.toggle('Section Circle');
    expect(circle.getAttribute('aria-label')).toBe('Section Circle, Band B, 0 free');
    expect(circle.disabled).toBe(false);
    expect(circle.getAttribute('aria-disabled')).toBeNull();
    expect(circle.getAttribute('aria-expanded')).toBe('false');
    await r.open('Section Circle');
    expect(circle.getAttribute('aria-expanded')).toBe('true');
    expect(r.calls('readSectionTaken').map((call) => call.args[0])).toEqual(['S2']);
    expect(r.seat('S2-D-1').getAttribute('aria-label')).toBe('Section Circle, Row D, Seat 1, Taken');
    // Closing it asks the store to forget it, and its seats leave the list.
    await r.user.click(circle);
    expect(circle.getAttribute('aria-expanded')).toBe('false');
    expect(r.container.querySelector('button[data-seat]')).toBeNull();
  });

  it('balcony-2-levels shows two level headings, "Stalls" before "Balcony", each a heading element, with its own two sections under it', async () => {
    const r = await listRig({ chart: BALCONY });
    const headings = levelHeadings(r, 'Level:');
    expect(headings.map((heading) => heading.textContent)).toEqual(['Level: Stalls', 'Level: Balcony']);
    for (const heading of headings) expect(heading.tagName).toBe('H2');
    const [stalls, balcony] = headings as [HTMLElement, HTMLElement];
    expect(stalls.compareDocumentPosition(balcony) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(placesIn(under(stalls))).toEqual(['Section Stalls Left', 'Section Stalls Right']);
    expect(placesIn(under(balcony))).toEqual(['Section Balcony Left', 'Section Balcony Right']);
    // A section's heading is one level below its level's.
    expect(r.toggle('Section Balcony Left').parentElement?.tagName).toBe('H3');
  });

  it('theatre-50, of one level, shows no level heading', async () => {
    const r = await listRig();
    expect(levelHeadings(r, 'Level:')).toEqual([]);
    expect(r.container.textContent).not.toContain('Auditorium');
    expect(placesIn(r.container)).toEqual(['Section Stalls', 'Section Circle']);
    expect(r.toggle('Section Stalls').parentElement?.tagName).toBe('H2');
  });

  it('mixed-floor lists its section, its three tables and its standing area under one level', async () => {
    const r = await listRig({ chart: MIXED });
    expect(levelHeadings(r, 'Level:')).toEqual([]);
    expect(placesIn(r.container)).toEqual(['Section Front rows', 'Table 1', 'Table 2', 'Table 3']);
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
    await r.open('Section Stalls');
    expect(r.seat('S1-A-1').getAttribute('aria-label')).toBe('Section Stalls, Row A, Seat 1, Wheelchair space, Free');
    expect(within(r.container).getByRole('button', { name: 'Section Stalls, Row A, Seat 1, Wheelchair space, Free' })).toBe(r.seat('S1-A-1'));
    expect(r.seat('S1-A-2').getAttribute('aria-label')).toBe('Section Stalls, Row A, Seat 2, Companion seat, Free');
    // Flags are words that are seen too, never a colour alone.
    expect(r.seat('S1-A-1').textContent).toContain(text('seat.wheelchair'));

    const priced = await listRig({ picker: { categoryText: { A: { name: 'Front', price: '40.00 EUR' } } } });
    await priced.open('Section Stalls');
    expect(priced.seat('S1-A-1').getAttribute('aria-label')).toBe('Section Stalls, Row A, Seat 1, 40.00 EUR, Wheelchair space, Free');
    expect(priced.toggle('Section Stalls').getAttribute('aria-label')).toBe('Section Stalls, Front, 40.00 EUR, 30 free');
  });

  it('a seat\'s price is that of its own category, else its row\'s, else the section\'s or the table\'s', async () => {
    const r = await listRig({ chart: MIXED, picker: { categoryText: { A: { price: '10.00' }, B: { price: '20.00' }, P: { price: '30.00' }, R: { price: '5.00' } } } });
    await r.open('Section Front rows');
    await r.open('Table 1');
    // Row 1 is of P; its seat 8 is of A, its own.
    expect(r.seat('S1-1-3').getAttribute('aria-label')).toBe('Section Front rows, Row Row 1, Seat 3, 30.00, Free');
    expect(r.seat('S1-1-8').getAttribute('aria-label')).toBe('Section Front rows, Row Row 1, Seat 8, 10.00, Free');
    // Row 2 has none: the section's A; its seat 8 is R, with a restricted view.
    expect(r.seat('S1-2-1').getAttribute('aria-label')).toBe('Section Front rows, Row Row 2, Seat 1, 10.00, Free');
    expect(r.seat('S1-2-8').getAttribute('aria-label')).toBe('Section Front rows, Row Row 2, Seat 8, 5.00, Restricted view, Free');
    // A table has no row: T1-1 is P of its own, the others the table's B.
    expect(r.seat('T1-1').getAttribute('aria-label')).toBe('Table 1, Seat Seat 1, 30.00, Free');
    expect(r.seat('T1-2').getAttribute('aria-label')).toBe('Table 1, Seat Seat 2, 20.00, Free');
  });

  it('a seat with both flags is named as the wheelchair space it is', async () => {
    const r = await listRig({ chart: flagged(THEATRE, { 'S1-C-1': ['wheelchair', 'companion'], 'S1-C-2': ['wheelchair', 'companion'], 'S1-C-4': ['companion'] }) });
    await r.open('Section Stalls');
    expect(r.seat('S1-C-1').getAttribute('aria-label')).toBe('Section Stalls, Row C, Seat 1, Wheelchair space, Free');
    expect(r.seat('S1-C-4').getAttribute('aria-label')).toBe('Section Stalls, Row C, Seat 4, Companion seat, Free');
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
    expect(within(cart(r)).getAllByRole('listitem').map((item) => item.textContent?.startsWith('Section Circle, Row '))).toEqual([true, true]);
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
    await r.open('Section Stalls');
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
    await r.open('Section Stalls');
    await r.user.click(r.seat('S1-A-1'));
    const question = within(r.container).getByRole('group', { name: text('wheelchair.notice') });
    await r.user.click(within(question).getByRole('button', { name: text('wheelchair.cancel') }));
    await r.settle();
    expect(r.state().confirmation).toBeNull();
    expect(writes(r)).toEqual([]);
    expect(document.activeElement).toBe(r.seat('S1-A-1'));
  });

  it('a tap the store refuses is answered in the status region with the refusal\'s text', async () => {
    const r = await listRig();
    await r.open('Section Stalls');
    await r.user.click(r.seat('S1-A-2'));
    expect(r.status()).toContain(text('companion.needsWheelchair'));
    expect(writes(r)).toEqual([]);
  });
});

describe('the cart', () => {
  it('the cart\'s remove button changes the hold and Release seats ends it', async () => {
    const r = await listRig();
    await r.open('Section Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.user.click(r.seat('S1-B-4'));
    await r.settle();
    const items = within(cart(r)).getAllByRole('listitem');
    expect(items.map((item) => item.querySelector('[data-text]')?.textContent)).toEqual(['Section Stalls, Row B, Seat 3, Band A', 'Section Stalls, Row B, Seat 4, Band A']);
    // A hold that is active says nothing of a payment, nor of being empty.
    expect(shown(cart(r))).not.toContain(text('code.HOLD_LOCKED'));
    expect(shown(cart(r))).not.toContain(text('cart.empty'));
    r.forget();
    const remove = within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Section Stalls, Row B, Seat 3, Band A` });
    await r.user.click(remove);
    await r.settle();
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 1, remove: { seats: ['S1-B-3'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
    expect(within(cart(r)).getAllByRole('listitem')).toHaveLength(1);
    // The focus does not fall out of the list with the item that went: it goes to the item that is left.
    expect(document.activeElement).toBe(within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Section Stalls, Row B, Seat 4, Band A` }));
    await r.user.click(within(cart(r)).getByRole('button', { name: text('cart.release') }));
    await r.settle();
    expect(r.calls('releaseHold')).toHaveLength(1);
    expect(r.state().hold).toBeNull();
    expect(within(cart(r)).queryAllByRole('listitem')).toEqual([]);
    expect(shown(cart(r))).toContain(text('cart.empty'));
  });

  it('Release seats is enabled in view-only when a hold exists', async () => {
    const r = await listRig();
    await r.open('Section Stalls');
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
    await r.open('Section Stalls');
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
    await r.user.click(within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Section Stalls, Row B, Seat 3, Band A` }));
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

  it('on a split chart the cart removes a seat of a section that is not open, by opening it', async () => {
    const r = await listRig({
      mock: { split: true },
      setup: async (service: MockService) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S2-D-1', 'S2-D-2'] }, fresh())).holdId }),
    });
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S2-D-1', 'S2-D-2']);
    expect(r.state().sections.S2).toBeUndefined();
    r.forget();
    await r.user.click(within(cart(r)).getByRole('button', { name: `${text('cart.remove')} Section Circle, Row D, Seat 1, Band B` }));
    await r.settle();
    expect(r.calls('readChartSection').map((call) => call.args[1])).toEqual(['S2']);
    expect(r.toggle('Section Circle').getAttribute('aria-expanded')).toBe('true');
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 0, remove: { seats: ['S2-D-1'] } }]);
    expect(ids(r.state().hold)).toEqual(['S2-D-2']);
  });

  it('between the release and the new hold of a swap the cart shows no empty state, and the focus stays on the seat', async () => {
    const r = await listRig({ mock: { latencyMs: 100 }, picker: { maxSeats: 1 } });
    await r.user.click(r.toggle('Section Stalls'));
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
    await r.open('Section Stalls');
    await r.user.click(r.seat('S1-B-3'));
    await r.settle();
    const timer = within(cart(r)).getByRole('timer');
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

  it('an unavailable map offers a way to try again, which starts the store again', async () => {
    const r = await listRig({
      setup: (service: MockService) => {
        service.failNext('readMap', { ok: false, code: 'NOT_FOUND' });
        return {};
      },
    });
    expect(r.state().status).toBe('unavailable');
    expect(r.status()).toContain(text('code.NOT_FOUND'));
    await r.user.click(within(r.container).getByRole('button', { name: text('status.retry') }));
    await r.settle();
    expect(r.state().status).toBe('ready');
    expect(placesIn(r.container)).toEqual(['Section Stalls', 'Section Circle']);
    expect(within(r.container).queryByRole('button', { name: text('status.retry') })).toBeNull();
    expect(document.activeElement).toBe(within(r.container).getByRole('heading', { name: text('cart.heading') }));
  });

  it('a section that was open before the store was started again is open in the store again', async () => {
    const r = await listRig();
    await r.open('Section Stalls');
    r.store.stop();
    r.forget();
    r.store.start();
    await r.settle();
    expect(r.calls('readSectionTaken').map((call) => call.args[0])).toEqual(['S1']);
    expect(r.toggle('Section Stalls').getAttribute('aria-expanded')).toBe('true');
  });
});

describe('mounting and unmounting', () => {
  it('applyTheme sets one custom property per theme field on the container, the default where the host gives none', () => {
    const element = document.createElement('div');
    applyTheme(element, { text: '#000000' });
    expect(element.style.getPropertyValue('--sp-text')).toBe('#000000');
    expect(element.style.getPropertyValue('--sp-seat-free')).toBe(defaultTheme.seatFree);
    expect(element.style.getPropertyValue('--sp-focus-ring')).toBe(defaultTheme.focusRing);
    const names = [...element.style].filter((name) => name.startsWith('--sp-')).sort();
    expect(names).toEqual(['--sp-background', '--sp-focus-ring', '--sp-font', '--sp-seat-free', '--sp-seat-pending', '--sp-seat-taken', '--sp-seat-yours', '--sp-section-stroke', '--sp-text']);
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
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-expanded]');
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
