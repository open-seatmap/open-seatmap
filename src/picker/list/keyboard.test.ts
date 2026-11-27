// @vitest-environment jsdom
// The keys of the list: one seat of each open section in the tab order, the
// arrows, Home and End among the seats, and Space and Enter on a seat. Each
// move is checked where the focus is, on `document.activeElement`.

import { afterEach, describe, expect, it } from 'vitest';
import { formatString, type StringKey } from '../strings';
import { MIXED, THEATRE, ids } from '../rig.test';
import { cleanUp, listRig, shortened, type ListRig } from './list-rig.test';

afterEach(cleanUp);

const text = (key: StringKey, vars: Record<string, string | number> = {}): string => formatString(undefined, key, vars);
const WRITES = ['createHold', 'changeHold', 'releaseHold'];

/** The id of the seat that has the focus. */
const focused = (): string | null => (document.activeElement as HTMLElement | null)?.getAttribute('data-seat') ?? null;

/** The seats of the list that are in the tab order. */
const tabbable = (r: ListRig): string[] => [...r.container.querySelectorAll('button[data-seat][tabindex="0"]')].map((seat) => seat.getAttribute('data-seat') ?? '');

/** Opens a section and puts the focus on its seat in the tab order, with the Tab key from its heading. */
async function into(r: ListRig, name: string): Promise<void> {
  await r.open(name);
  await r.user.tab();
}

describe('the keyboard', () => {
  it('Space on a seat holds it: aria-pressed is true and the status region says so', async () => {
    const r = await listRig();
    await into(r, 'Section Stalls');
    expect(focused()).toBe('S1-A-1');
    await r.user.keyboard('{ArrowDown}{ArrowRight}{ArrowRight}');
    expect(focused()).toBe('S1-B-3');
    await r.user.keyboard(' ');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    const seat = r.seat('S1-B-3');
    expect(seat.getAttribute('aria-pressed')).toBe('true');
    expect(seat.getAttribute('aria-label')).toBe('Section Stalls, Row B, Seat 3, Yours');
    expect(r.status()).toContain('Section Stalls, Row B, Seat 3, Yours');
    // Enter too: the seat is given up, and the region says so.
    await r.user.keyboard('{Enter}');
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(seat.getAttribute('aria-pressed')).toBe('false');
    expect(r.status()).toContain('Section Stalls, Row B, Seat 3, Free');
    expect(focused()).toBe('S1-B-3');
  });

  it('a taken seat is aria-disabled, focusable, and Space sends nothing', async () => {
    const r = await listRig();
    r.service.takeAsOther(['S1-B-3']);
    await into(r, 'Section Stalls');
    const seat = r.seat('S1-B-3');
    expect(seat.getAttribute('aria-disabled')).toBe('true');
    expect(seat.getAttribute('aria-label')).toBe('Section Stalls, Row B, Seat 3, Taken');
    expect(seat.hasAttribute('disabled')).toBe(false);
    // A free seat is not.
    expect(r.seat('S1-B-2').getAttribute('aria-disabled')).toBeNull();
    await r.user.keyboard('{ArrowDown}{ArrowRight}{ArrowRight}');
    expect(document.activeElement).toBe(seat);
    r.forget();
    await r.user.keyboard(' ');
    await r.settle();
    expect(r.calls().filter((call) => WRITES.includes(call.method))).toEqual([]);
    expect(r.status()).toContain(text('code.SEAT_NOT_AVAILABLE'));
  });

  it('Left and Right move within the row and stop at its ends', async () => {
    const r = await listRig();
    await into(r, 'Section Stalls');
    await r.user.keyboard('{ArrowLeft}');
    expect(focused()).toBe('S1-A-1');
    await r.user.keyboard('{ArrowRight}');
    expect(focused()).toBe('S1-A-2');
    await r.user.keyboard('{ArrowLeft}');
    expect(focused()).toBe('S1-A-1');
    await r.user.keyboard('{End}{ArrowRight}');
    expect(focused()).toBe('S1-A-10');
  });

  it('Up and Down move to the same position in the next row, clamped to its length', async () => {
    // Row B of four seats between rows A and C of ten.
    const r = await listRig({ chart: shortened(THEATRE, 'S1-B', 4) });
    await into(r, 'Section Stalls');
    await r.user.keyboard('{ArrowUp}');
    expect(focused()).toBe('S1-A-1');
    await r.user.keyboard('{End}{ArrowLeft}');
    expect(focused()).toBe('S1-A-9');
    await r.user.keyboard('{ArrowDown}');
    expect(focused()).toBe('S1-B-4');
    await r.user.keyboard('{ArrowDown}');
    expect(focused()).toBe('S1-C-4');
    await r.user.keyboard('{ArrowDown}');
    expect(focused()).toBe('S1-C-4');
    await r.user.keyboard('{ArrowUp}{ArrowUp}');
    expect(focused()).toBe('S1-A-4');
  });

  it('Home and End go to the ends of the row', async () => {
    const r = await listRig();
    await into(r, 'Section Stalls');
    await r.user.keyboard('{ArrowDown}{ArrowRight}{ArrowRight}{End}');
    expect(focused()).toBe('S1-B-10');
    await r.user.keyboard('{Home}');
    expect(focused()).toBe('S1-B-1');
  });

  it('in a list that runs from right to left, Left and Right go the way the row is seen', async () => {
    const r = await listRig();
    r.container.setAttribute('dir', 'rtl');
    await into(r, 'Section Stalls');
    await r.user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(focused()).toBe('S1-A-3');
    await r.user.keyboard('{ArrowRight}');
    expect(focused()).toBe('S1-A-2');
  });

  it('a table is one row: Left and Right move along it, Up and Down stay', async () => {
    const r = await listRig({ chart: MIXED });
    await into(r, 'Table 2');
    expect(focused()).toBe('T2-1');
    await r.user.keyboard('{ArrowRight}{ArrowRight}');
    expect(focused()).toBe('T2-3');
    await r.user.keyboard('{ArrowDown}');
    expect(focused()).toBe('T2-3');
    await r.user.keyboard('{ArrowUp}{End}');
    expect(focused()).toBe('T2-6');
  });

  it('exactly one seat per open section has tabindex 0, and it follows the focus', async () => {
    const r = await listRig();
    expect(tabbable(r)).toEqual([]);
    await into(r, 'Section Stalls');
    expect(tabbable(r)).toEqual(['S1-A-1']);
    await r.user.keyboard('{ArrowDown}{ArrowRight}');
    expect(tabbable(r)).toEqual(['S1-B-2']);
    for (const seat of r.container.querySelectorAll('button[data-seat]')) {
      if (seat.getAttribute('data-seat') !== 'S1-B-2') expect(seat.getAttribute('tabindex')).toBe('-1');
    }
    await r.open('Section Circle');
    expect(tabbable(r)).toEqual(['S1-B-2', 'S2-D-1']);
    // A seat that is clicked is the one in the tab order from then.
    await r.user.click(r.seat('S2-E-5'));
    await r.settle();
    expect(tabbable(r)).toEqual(['S1-B-2', 'S2-E-5']);
    // The Tab key leaves the section's seats for the next control, and Shift+Tab comes back to the seat it left.
    r.seat('S1-B-2').focus();
    await r.user.tab();
    expect(document.activeElement).toBe(r.toggle('Section Circle'));
    await r.user.tab({ shift: true });
    expect(focused()).toBe('S1-B-2');
    // The state of the seats changes nothing of it.
    expect(tabbable(r)).toEqual(['S1-B-2', 'S2-E-5']);
  });
});
