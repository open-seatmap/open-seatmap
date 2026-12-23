// @vitest-environment jsdom
// The cart's rules, which a host that draws its own cart reads too: when to
// offer to start again, to give the hold up, that the hold is locked, and
// whether its seats can be removed (`cartOffers`); and the toolkit's own cart
// drawing exactly those, over the hold model it shares with a host's.

import { afterEach, describe, expect, it } from 'vitest';
import { createMockService } from '../../mock/index';
import type { Hold } from '../adapter';
import type { PickerState } from '../api';
import { cartOffers } from '../index';
import { THEATRE, T0 } from '../rig.test';
import { createPickerStore } from '../store';
import { formatString, type StringKey } from '../strings';
import { createCart, createCartModel } from './cart';
import { clockValues, type ListContext } from './dom';

const text = (key: StringKey, vars?: Record<string, string | number>): string => formatString(undefined, key, vars);

const adapter = createMockService({ chart: THEATRE, now: () => T0 }).adapter('buyer-1');
/** A state of a store that is ready and lets seats be chosen, with nothing held: the store's own first state, so. */
const base: PickerState = { ...createPickerStore({ adapter }).getState(), status: 'ready', selectable: true, busy: false, hold: null, message: null };
const stateWith = (change: Partial<PickerState>): PickerState => ({ ...base, ...change });

const openHold: Hold = {
  holdId: 'hold-1',
  state: 'active',
  version: 0,
  expiresAt: T0 / 1000 + 600,
  now: T0 / 1000,
  seats: [
    { seatId: 'S1-B-3', section: 'Stalls', row: 'B', seat: '3', category: 'A' },
    { seatId: 'S1-B-4', section: 'Stalls', row: 'B', seat: '4', category: 'A' },
  ],
};
const lockedHold: Hold = { ...openHold, state: 'locked' };

afterEach(() => {
  document.body.replaceChildren();
});

/** What a part of the list is drawn with, and nothing more: the store is never asked here. */
function context(): ListContext {
  let serial = 0;
  const controller = new AbortController();
  return {
    doc: document,
    store: createPickerStore({ adapter }),
    options: { adapter },
    signal: controller.signal,
    text,
    id: () => `cart-test-${(serial += 1)}`,
    redraw: () => undefined,
    later: (act) => act(),
    act: (run) => run(),
    say: () => undefined,
    join: (parts) => parts.join(text('text.separator')),
    clock: (seconds) => text('countdown.time', clockValues(seconds)),
    looseFocus: () => false,
    focusHome: () => undefined,
    bestChanged: () => undefined,
  };
}

describe('the offers of the cart', () => {
  it('cartOffers: a stranded resume offers Start again; a hold or a busy store offers Give up; a locked hold is locked and not removable; seats that cannot be chosen are not removable', () => {
    expect(cartOffers(stateWith({ hold: null, busy: true, pending: { add: [], remove: [] }, message: { key: 'code.HOLD_NOT_FOUND' } }))).toMatchObject({ startAgain: true, giveUp: true });
    expect(cartOffers(stateWith({ hold: null, busy: false }))).toEqual({ startAgain: false, giveUp: false, locked: false, removable: true });
    expect(cartOffers(stateWith({ hold: lockedHold }))).toMatchObject({ locked: true, removable: false, giveUp: true });
    expect(cartOffers(stateWith({ hold: openHold, selectable: false }))).toMatchObject({ removable: false });
    // Start again is no offer while a seat is on its way, or where the message is not a code's, or once there is a hold.
    expect(cartOffers(stateWith({ hold: null, busy: true, pending: { add: ['S1-B-3'], remove: [] }, message: { key: 'code.HOLD_NOT_FOUND' } })).startAgain).toBe(false);
    expect(cartOffers(stateWith({ hold: null, busy: true, message: { key: 'status.loading' } })).startAgain).toBe(false);
    expect(cartOffers(stateWith({ hold: openHold, busy: true, message: { key: 'code.HOLD_NOT_FOUND' } })).startAgain).toBe(false);
    expect(cartOffers(stateWith({ hold: openHold }))).toEqual({ startAgain: false, giveUp: true, locked: false, removable: true });
  });

  it("the toolkit's own cart shows Start again, the locked note and aria-disabled Remove exactly where cartOffers says so", () => {
    const ctx = context();
    const model = createCartModel(ctx, () => undefined);
    const cart = createCart(ctx, model, () => undefined);
    document.body.append(cart.element);
    const startAgain = cart.element.querySelector<HTMLElement>('.sp-start-again');
    const note = cart.element.querySelector<HTMLElement>('.sp-note');
    const release = cart.element.querySelector<HTMLElement>('.sp-release');
    if (startAgain === null || note === null || release === null) throw new Error('no cart');
    const rows = [
      stateWith({ hold: null, busy: true, pending: { add: [], remove: [] }, message: { key: 'code.HOLD_NOT_FOUND' } }),
      stateWith({ hold: null, busy: false }),
      stateWith({ hold: lockedHold }),
      stateWith({ hold: openHold, selectable: false }),
      stateWith({ hold: openHold }),
    ];
    for (const [index, state] of rows.entries()) {
      model.update(state, () => undefined);
      cart.update(state);
      const offers = cartOffers(state);
      const removes = [...cart.element.querySelectorAll<HTMLElement>('.sp-remove')];
      expect(removes, `row ${index}`).toHaveLength(state.hold?.seats.length ?? 0);
      expect(startAgain.hidden, `row ${index}`).toBe(!offers.startAgain);
      expect(note.hidden, `row ${index}`).toBe(!offers.locked);
      expect(release.getAttribute('aria-disabled'), `row ${index}`).toBe(offers.giveUp ? null : 'true');
      for (const remove of removes) expect(remove.getAttribute('aria-disabled'), `row ${index}`).toBe(offers.removable ? null : 'true');
    }
  });
});
