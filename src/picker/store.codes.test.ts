// One test for each row of the table of codes, and for each call that can be
// refused with it: what a buyer would see, and what was sent afterwards.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockService } from '../mock/index';
import type { MapState, SeatingAdapter } from './adapter';
import { actionFor } from './codes';
import { POLL_SECONDS } from './polling';
import { HALL, T0S, THEATRE, copy, fresh, ids, ok, override, refusing, rig, tampering, without, type Rig } from './rig.test';
import { RATE_WAITS, RESEND_DELAYS_MS } from './store';

afterEach(() => {
  vi.useRealTimers();
});

const SECOND = 1000;
const NONE = { add: [], remove: [] };
const methods = (calls: { method: string }[]): string[] => calls.map((call) => call.method);
const keyOf = (call: { args: unknown[] } | undefined): unknown => (call?.args[call.args.length - 1] as { idempotencyKey?: string } | undefined)?.idempotencyKey;
const refuse = (code: string, fields: Record<string, unknown> = {}): { ok: false; code: string } => ({ ok: false, code, ...fields });
const last = <T>(list: T[]): T | undefined => list[list.length - 1];

/** A rig whose buyer holds these seats, with the calls so far forgotten. */
async function holding(seats: string[], options: Parameters<typeof rig>[0] = {}): Promise<Rig> {
  const r = await rig(options);
  for (const seat of seats) r.store.toggleSeat(seat);
  await r.advance(2 * (options.mock?.latencyMs ?? 0));
  expect(ids(r.state().hold)).toEqual([...seats].sort());
  r.forget();
  return r;
}

/** The four writes a store makes, each from a rig that holds S1-B-3 and S1-B-4 where it needs a hold. */
const WRITES: [string, 'createHold' | 'changeHold' | 'releaseHold', (r: Rig) => void, boolean][] = [
  ['a new hold', 'createHold', (r) => r.store.toggleSeat('S1-C-1'), false],
  ['a change that adds', 'changeHold', (r) => r.store.toggleSeat('S1-C-1'), true],
  ['a change that removes', 'changeHold', (r) => r.store.toggleSeat('S1-B-4'), true],
  ['a release', 'releaseHold', (r) => void r.store.releaseHold(), true],
];
const start = (held: boolean, options: Parameters<typeof rig>[0] = {}): Promise<Rig> => (held ? holding(['S1-B-3', 'S1-B-4'], options) : rig(options));

describe('SEAT_NOT_AVAILABLE: mark-taken', () => {
  it('SEAT_NOT_AVAILABLE marks the seat at once, does not read the section before pollSeconds, and a stale document fetched earlier does not unmark it', async () => {
    // A section's document is served for 3 s: one that is read again within that time is the old one.
    const r = await rig({ mock: { lifetimesMs: { map: 0, availability: 0, section: 3000 } } });
    r.store.openSection('S1');
    await r.advance(100);
    r.service.takeAsOther(['S1-B-5']);
    await r.advance(100);
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(false);
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    // At once, from the refusal alone: no document was read for it.
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(true);
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    expect(r.state().hold).toBeNull();
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    // A tap on it asks for nothing now.
    r.store.toggleSeat('S1-B-5');
    await r.advance(1799);
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    // 2 s after the section was first read, the poll finds its v changed and reads it: the old document, built
    // before the seat was taken, which shows the seat free. It was fetched 1.8 s after the refusal: it unmarks nothing.
    await r.advance(1);
    expect(r.calls('readSectionTaken')).toHaveLength(2);
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(true);
    // The next one is fetched 3.8 s after the refusal. From then on the document says what is taken.
    await r.advance(2000);
    expect(r.calls('readSectionTaken')).toHaveLength(3);
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('the section is read again pollSeconds after the refusal though nothing says it changed, and then the document decides', async () => {
    const r = await rig();
    r.store.openSection('S1');
    await r.advance(200);
    // Another buyer has the seat, and the document the picker read does not show it.
    const theirs = ok(await r.other.createHold({ seats: ['S1-B-5'] }, fresh()));
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(true);
    ok(await r.other.releaseHold(theirs.holdId, fresh()));
    r.forget();
    // The poll 1.8 s after the refusal: the section's v is what it was when it was read, and it is too soon.
    await r.advance(1800);
    expect(r.calls('readAvailability')).toHaveLength(1);
    expect(r.calls('readSectionTaken')).toHaveLength(0);
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(true);
    // The next poll: pollSeconds have passed since the refusal.
    await r.advance(2000);
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(false);
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-5']);
    // And once more only when something changes.
    r.forget();
    await r.advance(10 * SECOND);
    expect(r.calls('readSectionTaken').length).toBeLessThanOrEqual(1);
  });

  it('on a change that adds it names the first seat refused and no other: that one is marked, the add is undone, and nothing is concluded of the rest', async () => {
    const r = await holding(['S1-B-1'], { mock: { latencyMs: 50 } });
    r.store.openSection('S1');
    await r.advance(50);
    r.service.takeAsOther(['S1-B-5', 'S1-B-6']);
    // One add in flight, three taps folded behind it: two of the three are taken.
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-B-5');
    r.store.toggleSeat('S1-B-6');
    r.store.toggleSeat('S1-B-7');
    await r.advance(100);
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 0, add: { seats: ['S1-B-2'] } }, { version: 1, add: { seats: ['S1-B-5', 'S1-B-6', 'S1-B-7'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2']);
    expect(r.state().hold?.version).toBe(1);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    // The refusal named one seat. The others are what the documents say: not marked, and not taken to be free.
    const marked = [...(r.state().taken.S1 ?? [])].filter((id) => !['S1-B-1', 'S1-B-2'].includes(id));
    expect(marked).toEqual(['S1-B-5']);
    // The seat that was free can be asked for again, at the version the hold still has.
    r.store.toggleSeat('S1-B-7');
    await r.advance(50);
    expect(last(r.calls('changeHold'))?.args[1]).toEqual({ version: 1, add: { seats: ['S1-B-7'] } });
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2', 'S1-B-7']);
  });

  it('a tap that waited behind the refused one is about another seat, and is still sent', async () => {
    const r = await holding(['S1-B-1'], { mock: { latencyMs: 50 } });
    r.service.takeAsOther(['S1-B-5']);
    r.store.toggleSeat('S1-B-5');
    await r.advance(10);
    r.store.toggleSeat('S1-B-7');
    r.store.toggleSeat('S1-B-1');
    await r.advance(200);
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([
      { version: 0, add: { seats: ['S1-B-5'] } },
      { version: 0, add: { seats: ['S1-B-7'] } },
      { version: 1, remove: { seats: ['S1-B-1'] } },
    ]);
    expect(ids(r.state().hold)).toEqual(['S1-B-7']);
  });

  it('for places it names the area, by its id: nothing is marked and the request is undone', async () => {
    const r = await rig({ chart: HALL });
    ok(await r.other.createHold({ places: { areaId: 'GA1', quantity: 8 } }, fresh()));
    r.forget();
    r.store.requestPlaces('GA1', 5);
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(r.state().taken).toEqual({});
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    // Fewer are to be had.
    r.store.requestPlaces('GA1', 2);
    await r.settle();
    expect(r.state().hold?.places?.[0]?.quantity).toBe(2);
  });

  it('for a request for the best seats that finds none it names nothing: the message, and nothing marked', async () => {
    const r = await rig();
    r.service.takeAsOther(THEATRE.levels[0]?.sections?.[1]?.rows.flatMap((row) => row.seats.map((seat) => seat.id)) ?? []);
    r.store.openSection('S1');
    await r.settle();
    r.forget();
    r.store.requestBestAvailable('B', 2);
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    expect(r.state().taken.S1?.size).toBe(0);
    expect(r.state().busy).toBe(false);
  });

  it('it never marks a seat of its own hold taken, whatever a refusal names', async () => {
    // The documents are behind and list nothing, so that only a mark could show a seat as taken.
    const r = await holding(['S1-B-3'], { wrap: tampering('readSectionTaken', (value) => ({ ...value, taken: [] })) });
    r.store.openSection('S1');
    await r.settle();
    r.service.failNext('changeHold', refuse('SEAT_NOT_AVAILABLE', { seats: ['S1-B-3', 'S1-B-4'] }));
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect([...(r.state().taken.S1 ?? [])]).toEqual(['S1-B-4']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    // A seat that the buyer comes to hold after all is theirs, and no longer marked: here another window of the
    // buyer adds it, and the store learns of it when it reads the hold.
    ok(await r.window.changeHold(r.state().hold?.holdId ?? '', { version: 0, add: { seats: ['S1-B-4'] } }, fresh()));
    r.store.toggleSeat('S1-B-6');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4', 'S1-B-6']);
    expect([...(r.state().taken.S1 ?? [])]).toEqual([]);
  });
});

describe('NOT_ON_SALE: view-only', () => {
  // The map is served for a minute: the picker still reads on_sale when the service has stopped selling.
  const stale = { mock: { lifetimesMs: { map: 60_000, availability: 0, section: 0 } } };

  it('NOT_ON_SALE makes the picker view-only and a hold can still be released', async () => {
    const r = await holding(['S1-B-3'], stale);
    r.service.setState('paused_holds');
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(r.state().selectable).toBe(false);
    expect(r.state().map?.state).toBe('on_sale');
    expect(r.state().message).toEqual({ key: 'code.NOT_ON_SALE' });
    expect(r.state().pending).toEqual(NONE);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().hold?.version).toBe(0);
    expect(r.errors).toEqual([]);
    // View-only: a tap sends nothing.
    r.store.toggleSeat('S1-B-5');
    r.store.requestBestAvailable('A', 1);
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    await r.store.releaseHold();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'releaseHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().selectable).toBe(false);
  });

  it('on a new hold it undoes the tap, and the picker can be used again only when a map read pollSeconds after the refusal says on_sale', async () => {
    const r = await rig(stale);
    await r.advance(5000);
    r.service.setState('closed' as MapState);
    r.forget();
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.state().selectable).toBe(false);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().hold).toBeNull();
    // The map read 1 s after the refusal still says on_sale: it is an old one, and too soon to be believed.
    await r.advance(1000);
    expect(r.calls('readMap')).toHaveLength(1);
    expect(r.state().selectable).toBe(false);
    // The one read 7 s after it is believed.
    r.service.setState('on_sale');
    await r.advance(6000);
    expect(r.calls('readMap')).toHaveLength(2);
    expect(r.state().selectable).toBe(true);
    expect(r.state().message).toBeNull();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('a removal that waited behind the refused add is still sent: the service takes a removal in every state', async () => {
    const r = await holding(['S1-B-3', 'S1-B-4'], { mock: { ...stale.mock, latencyMs: 50 } });
    r.service.setState('paused_payments');
    r.store.toggleSeat('S1-B-5');
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-6');
    await r.advance(150);
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 1, add: { seats: ['S1-B-5'] } }, { version: 1, remove: { seats: ['S1-B-4'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().pending).toEqual(NONE);
  });
});

describe('HOLD_IN_PAYMENT: show-other-hold', () => {
  const inPayment = {
    setup: async (service: MockService) => {
      service.lock(ok(await service.adapter('buyer-1').createHold({ seats: ['S1-C-1', 'S1-C-2'] }, fresh())).holdId);
      return {};
    },
  };

  it('HOLD_IN_PAYMENT shows the other hold\'s countdown and releaseOtherHold releases that id', async () => {
    const r = await rig({ ...inPayment, skewMs: -45 * SECOND });
    await r.advance(10 * SECOND);
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    const other = r.state().otherHold;
    expect(other?.expiresAt).toBe(T0S + 600);
    // From the refusal's expiresAt and now, whatever this device's clock says.
    expect(other?.remainingSeconds).toBe(590);
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBeNull();
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.HOLD_IN_PAYMENT' });
    expect(r.holds).toEqual([]);
    await r.advance(30 * SECOND);
    expect(r.state().otherHold?.remainingSeconds).toBe(560);
    expect(r.state().otherHold?.holdId).toBe(other?.holdId);
    r.forget();
    await r.store.releaseOtherHold();
    expect(r.holdCalls()).toEqual([{ method: 'releaseHold', args: [other?.holdId, { idempotencyKey: 'key-2' }] }]);
    expect(r.state().otherHold).toBeNull();
    expect(r.state().message).toBeNull();
    // Now the buyer can choose.
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    // With no other hold, releaseOtherHold sends nothing.
    r.forget();
    await r.store.releaseOtherHold();
    expect(r.holdCalls()).toEqual([]);
  });

  it('the other hold\'s countdown ends when its time does, and it is then no longer offered', async () => {
    const r = await rig(inPayment);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().otherHold?.remainingSeconds).toBe(600);
    await r.advance(599 * SECOND);
    expect(r.state().otherHold?.remainingSeconds).toBe(1);
    await r.advance(SECOND);
    expect(r.state().otherHold).toBeNull();
    r.forget();
    await r.store.releaseOtherHold();
    expect(r.holdCalls()).toEqual([]);
  });

  it('the other hold that is sold meanwhile is not offered any more, and the message says it is bought', async () => {
    const r = await rig(inPayment);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.service.book(r.state().otherHold?.holdId ?? '');
    await r.store.releaseOtherHold();
    expect(r.state().otherHold).toBeNull();
    expect(r.state().message).toEqual({ key: 'hold.booked' });
  });

  it('a refusal that names no other hold shows the message and offers nothing', async () => {
    const r = await rig();
    r.service.failNext('createHold', refuse('HOLD_IN_PAYMENT'));
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().otherHold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.HOLD_IN_PAYMENT' });
    expect(r.state().pending).toEqual(NONE);
  });
});

describe('HOLD_LIMIT_REACHED: revert', () => {
  it('HOLD_LIMIT_REACHED reverts the add', async () => {
    // The service holds this buyer to two seats, where the map says eight.
    const r = await holding(['S1-B-1', 'S1-B-2'], { mock: { buyerLimit: 2 } });
    expect(r.state().maxSeats).toBe(8);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2']);
    expect(r.state().hold?.version).toBe(1);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.HOLD_LIMIT_REACHED', vars: { max: 2 } });
    // The picker goes by the max it was given: the next tap asks for nothing.
    expect(r.state().maxSeats).toBe(2);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 2 } });
    expect(r.errors).toEqual([]);
  });

  it('on a new hold it undoes the request and says how many', async () => {
    const r = await rig({ mock: { buyerLimit: 2 } });
    r.forget();
    r.store.requestBestAvailable('A', 3);
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toEqual({ key: 'code.HOLD_LIMIT_REACHED', vars: { max: 2 } });
    expect(r.state().maxSeats).toBe(2);
  });

  it('additions that waited behind the refused one are dropped, and a removal that waited is sent', async () => {
    const r = await holding(['S1-B-1', 'S1-B-2'], { mock: { buyerLimit: 3, latencyMs: 50 } });
    r.store.toggleSeat('S1-B-3');
    await r.advance(50);
    // Now at the service's limit. One add in flight, which will be refused; another add and a removal behind it.
    r.forget();
    r.store.toggleSeat('S1-B-5');
    r.store.toggleSeat('S1-B-6');
    r.store.toggleSeat('S1-B-1');
    await r.advance(150);
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 2, add: { seats: ['S1-B-5'] } }, { version: 2, remove: { seats: ['S1-B-1'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-2', 'S1-B-3']);
    expect(r.state().pending).toEqual(NONE);
  });

  it('a refusal without max says the limit the picker has', async () => {
    const r = await holding(['S1-B-1']);
    r.service.failNext('changeHold', refuse('HOLD_LIMIT_REACHED'));
    r.store.toggleSeat('S1-B-2');
    await r.settle();
    expect(r.state().message).toEqual({ key: 'code.HOLD_LIMIT_REACHED', vars: { max: 8 } });
    expect(r.state().maxSeats).toBe(8);
  });

  it('a refused add (HOLD_LIMIT_REACHED, SEAT_NOT_AVAILABLE) keeps the hold and its version, and the next change is sent at that version', async () => {
    const r = await holding(['S1-B-1']);
    const hold = r.state().hold;
    r.service.failNext('changeHold', refuse('HOLD_LIMIT_REACHED', { max: 8 }));
    r.store.toggleSeat('S1-B-2');
    await r.settle();
    expect(r.state().hold).toBe(hold);
    r.service.takeAsOther(['S1-B-5']);
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(r.state().hold).toBe(hold);
    expect(r.state().hold?.version).toBe(0);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.calls('changeHold').map((call) => (call.args[1] as { version: number }).version)).toEqual([0, 0, 0]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-4']);
    expect(r.state().hold?.version).toBe(1);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'changeHold', 'changeHold']);
  });
});

describe('COMPANION_NEEDS_WHEELCHAIR: reread-map', () => {
  const COMPANION = { key: 'code.COMPANION_NEEDS_WHEELCHAIR' };

  it.each(WRITES)('on %s: undone, its message, nothing sent again, and the map is read again', async (_name, method, act, held) => {
    const r = await start(held);
    r.forget();
    const before = r.state().hold;
    r.service.failNext(method, refuse('COMPANION_NEEDS_WHEELCHAIR', { seats: ['S1-C-1', 'S1-B-4'] }));
    act(r);
    await r.settle();
    expect(methods(r.holdCalls())).toEqual([method]);
    expect(r.state().hold).toBe(before);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toEqual(COMPANION);
    expect(r.calls('readMap')).toHaveLength(1);
    expect(r.errors).toEqual([]);
    await r.advance(RESEND_DELAYS_MS[0] ?? 0);
    expect(methods(r.holdCalls())).toEqual([method]);
  });

  it('the seats it names are nobody else\'s: none is shown as taken, and a tap on one is sent again', async () => {
    const r = await holding(['S1-B-3']);
    r.store.openSection('S1');
    await r.advance(100);
    r.forget();
    r.service.failNext('changeHold', refuse('COMPANION_NEEDS_WHEELCHAIR', { seats: ['S1-C-1'] }));
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(r.state().taken.S1?.has('S1-C-1')).toBe(false);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().hold?.version).toBe(0);
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 0, add: { seats: ['S1-C-1'] } }, { version: 0, add: { seats: ['S1-C-1'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-C-1']);
    expect(r.state().message).toBeNull();
  });

  it('what waited behind the refused change is sent all the same: only the change that was refused is undone', async () => {
    const r = await holding(['S1-B-1', 'S1-B-2'], { mock: { latencyMs: 50 } });
    r.service.failNext('changeHold', refuse('COMPANION_NEEDS_WHEELCHAIR', { seats: ['S1-B-5'] }));
    r.store.toggleSeat('S1-B-5');
    await r.advance(10);
    // The add of S1-B-5 is in flight and will be refused. Another add and a removal wait behind it.
    r.store.toggleSeat('S1-B-6');
    r.store.toggleSeat('S1-B-1');
    await r.advance(200);
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([
      { version: 1, add: { seats: ['S1-B-5'] } },
      { version: 1, remove: { seats: ['S1-B-1'] } },
      { version: 2, add: { seats: ['S1-B-6'] } },
    ]);
    expect(ids(r.state().hold)).toEqual(['S1-B-2', 'S1-B-6']);
    expect(r.state().pending).toEqual(NONE);
  });

  it('the map that is read again is the one the store shows: a rule that changed at the service is fresh at once', async () => {
    const r = await holding(['S1-B-3']);
    expect(r.state().map?.rules.accessibleSeats).toBeUndefined();
    r.service.setAccessibleSeats('released');
    r.service.failNext('changeHold', refuse('COMPANION_NEEDS_WHEELCHAIR'));
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().map?.rules.accessibleSeats).toBe('released');
    expect(r.state().message).toEqual(COMPANION);
  });

  it('seats that are no list do not make the refusal unreadable: the picker does not read them', async () => {
    const r = await holding(['S1-B-3'], { wrap: refusing('changeHold', { ok: false, code: 'COMPANION_NEEDS_WHEELCHAIR', seats: 7 }) });
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().message).toEqual(COMPANION);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.calls('readMap')).toHaveLength(1);
  });

  it('a store whose map is unavailable reads no map for it, and neither does one that was stopped', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('readMap', refuse('ORIGIN_REFUSED'));
    await r.advance(10 * SECOND);
    expect(r.state().status).toBe('unavailable');
    r.forget();
    r.service.failNext('releaseHold', refuse('COMPANION_NEEDS_WHEELCHAIR'));
    const released = r.store.releaseHold();
    await r.settle();
    expect(await released).toBe(false);
    expect(methods(r.holdCalls())).toEqual(['releaseHold']);
    expect(r.calls('readMap')).toEqual([]);
    vi.useRealTimers();

    const stopped = await holding(['S1-B-3']);
    stopped.store.stop();
    expect(stopped.state().status).toBe('ready');
    stopped.service.failNext('releaseHold', refuse('COMPANION_NEEDS_WHEELCHAIR'));
    const kept = stopped.store.releaseHold();
    await stopped.settle();
    expect(await kept).toBe(false);
    expect(stopped.state().message).toEqual(COMPANION);
    expect(methods(stopped.holdCalls())).toContain('releaseHold');
    expect(stopped.calls('readMap')).toEqual([]);
  });
});

describe('HOLD_LOCKED: freeze', () => {
  it('HOLD_LOCKED keeps the hold and later taps send nothing', async () => {
    const r = await holding(['S1-B-3', 'S1-B-4']);
    await r.advance(100 * SECOND);
    r.service.lock(r.state().hold?.holdId ?? '');
    r.forget();
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    // The change, and one read of the hold: a locked hold has another expiry, and the countdown must not end early.
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().hold?.state).toBe('locked');
    expect(r.state().remainingSeconds).toBe(600);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.HOLD_LOCKED' });
    expect(r.errors).toEqual([]);
    r.store.toggleSeat('S1-B-6');
    r.store.toggleSeat('S1-B-3');
    r.store.requestBestAvailable('A', 1);
    r.store.requestPlaces('GA1', 1);
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
  });

  it('on a removal too, and what waited behind it is dropped', async () => {
    const r = await holding(['S1-B-3', 'S1-B-4'], { mock: { latencyMs: 50 } });
    r.service.lock(r.state().hold?.holdId ?? '');
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-5');
    await r.advance(200);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().pending).toEqual(NONE);
  });

  it('when the hold cannot be read afterwards it is frozen all the same', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', refuse('HOLD_LOCKED'));
    r.service.failNext('readHold', refuse('INTERNAL_ERROR'));
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().hold?.state).toBe('locked');
    r.forget();
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(methods(r.holdCalls())).not.toContain('changeHold');
    await r.store.releaseHold();
    expect(r.state().hold).toBeNull();
  });
});

describe('HOLD_ENDED: restart', () => {
  it('HOLD_ENDED starts one new hold with the refused seat, and twice in a row sends nothing more', async () => {
    const r = await holding(['S1-B-3']);
    const first = r.state().hold;
    // Another window of the buyer makes a hold: the service keeps one, and ends this one.
    ok(await r.window.createHold({ seats: ['S1-C-1'] }, fresh()));
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.holdCalls().map((call) => [call.method, call.args[call.args.length - 2]])).toEqual([
      ['changeHold', { version: 0, add: { seats: ['S1-B-4'] } }],
      ['createHold', { seats: ['S1-B-4'] }],
    ]);
    // A new hold is a new call: it has a key of its own.
    expect(keyOf(r.calls('createHold')[0])).not.toBe(keyOf(r.calls('changeHold')[0]));
    const second = r.state().hold;
    expect(second?.holdId).not.toBe(first?.holdId);
    expect(ids(second)).toEqual(['S1-B-4']);
    expect(second?.version).toBe(0);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().remainingSeconds).toBe(600);
    // The host is told that the first hold is gone before it is told of the second.
    expect(r.holds.slice(-2)).toEqual([null, second]);
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });

    vi.useRealTimers();
    const twice = await holding(['S1-B-3']);
    ok(await twice.window.createHold({ seats: ['S1-C-1'] }, fresh()));
    twice.service.failNext('createHold', refuse('HOLD_ENDED'));
    twice.forget();
    twice.store.toggleSeat('S1-B-4');
    await twice.settle();
    expect(methods(twice.holdCalls())).toEqual(['changeHold', 'createHold']);
    expect(twice.state().hold).toBeNull();
    expect(twice.state().pending).toEqual(NONE);
    expect(twice.state().message).toEqual({ key: 'code.HOLD_ENDED' });
    expect(last(twice.holds)).toBeNull();
    await twice.advance(30 * SECOND);
    expect(methods(twice.holdCalls())).toEqual(['changeHold', 'createHold']);
    expect(twice.errors).toEqual([]);
  });

  it('on a new hold there is no addition to send again: what was being made is dropped, and the buyer chooses again', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.service.failNext('createHold', refuse('HOLD_ENDED'));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    // Taps behind it would make another hold by themselves: they are dropped with it.
    r.store.toggleSeat('S1-B-4');
    await r.advance(50);
    expect(r.state().hold).toBeNull();
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
    await r.advance(30 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.holds).toEqual([]);
    r.store.toggleSeat('S1-B-3');
    await r.advance(50);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('on a removal there is nothing to send as a new hold: the hold is dropped', async () => {
    const r = await holding(['S1-B-3', 'S1-B-4']);
    ok(await r.window.createHold({ seats: ['S1-C-1'] }, fresh()));
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBeNull();
    expect(last(r.holds)).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
  });

  it('a refused request for the best seats is sent once as a new hold', async () => {
    const r = await holding(['S1-B-3']);
    ok(await r.window.createHold({ seats: ['S1-C-1'] }, fresh()));
    r.forget();
    r.store.requestBestAvailable('B', 2);
    await r.settle();
    expect(r.holdCalls().map((call) => [call.method, call.args[call.args.length - 2]])).toEqual([
      ['changeHold', { version: 0, add: { bestAvailable: { category: 'B', quantity: 2 } } }],
      ['createHold', { bestAvailable: { category: 'B', quantity: 2 } }],
    ]);
    expect(r.state().hold?.seats).toHaveLength(2);
  });
});

describe('HOLD_CHANGED: reread-and-repeat', () => {
  it('HOLD_CHANGED reads the hold and repeats once at the version it read, and a second one in a row only sets the message', async () => {
    const r = await holding(['S1-B-3']);
    const holdId = r.state().hold?.holdId ?? '';
    // Another window of the buyer adds a seat: the version moves.
    ok(await r.window.changeHold(holdId, { version: 0, add: { seats: ['S1-C-1'] } }, fresh()));
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.holdCalls().map((call) => [call.method, call.args[1]])).toEqual([
      ['changeHold', { version: 0, add: { seats: ['S1-B-4'] } }],
      ['readHold', undefined],
      ['changeHold', { version: 1, add: { seats: ['S1-B-4'] } }],
    ]);
    // The repeat is another request than the one refused: it has a key of its own.
    expect(keyOf(r.calls('changeHold')[1])).not.toBe(keyOf(r.calls('changeHold')[0]));
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4', 'S1-C-1']);
    expect(r.state().hold?.version).toBe(2);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toBeNull();

    vi.useRealTimers();
    const twice = await holding(['S1-B-3']);
    twice.service.failNext('changeHold', refuse('HOLD_CHANGED', { version: 3 }));
    twice.service.failNext('changeHold', refuse('HOLD_CHANGED', { version: 4 }));
    twice.store.toggleSeat('S1-B-4');
    await twice.settle();
    // No third change. One more read, so that the seats shown are the seats held.
    expect(methods(twice.holdCalls())).toEqual(['changeHold', 'readHold', 'changeHold', 'readHold']);
    expect(twice.state().message).toEqual({ key: 'code.HOLD_CHANGED' });
    expect(twice.state().pending).toEqual(NONE);
    expect(ids(twice.state().hold)).toEqual(['S1-B-3']);
    await twice.advance(30 * SECOND);
    expect(methods(twice.holdCalls())).toEqual(['changeHold', 'readHold', 'changeHold', 'readHold']);
    expect(twice.errors).toEqual([]);
  });

  it('on a removal it reads the hold and removes at the version it read', async () => {
    const r = await holding(['S1-B-3', 'S1-B-4']);
    ok(await r.window.changeHold(r.state().hold?.holdId ?? '', { version: 1, add: { seats: ['S1-C-1'] } }, fresh()));
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.holdCalls().map((call) => [call.method, call.args[1]])).toEqual([
      ['changeHold', { version: 1, remove: { seats: ['S1-B-4'] } }],
      ['readHold', undefined],
      ['changeHold', { version: 2, remove: { seats: ['S1-B-4'] } }],
    ]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-C-1']);
  });

  it('a removal that would now leave the hold empty becomes a release, and a seat that is already gone is not removed again', async () => {
    const r = await holding(['S1-B-3', 'S1-B-4']);
    ok(await r.window.changeHold(r.state().hold?.holdId ?? '', { version: 1, remove: { seats: ['S1-B-3'] } }, fresh()));
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold', 'releaseHold']);
    expect(r.state().hold).toBeNull();

    vi.useRealTimers();
    const gone = await holding(['S1-B-3', 'S1-B-4']);
    ok(await gone.window.changeHold(gone.state().hold?.holdId ?? '', { version: 1, remove: { seats: ['S1-B-4'] } }, fresh()));
    gone.forget();
    gone.store.toggleSeat('S1-B-4');
    await gone.settle();
    expect(methods(gone.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(ids(gone.state().hold)).toEqual(['S1-B-3']);
    expect(gone.state().pending).toEqual(NONE);
  });

  it('a hold that is read after HOLD_CHANGED and has ended is no hold, and nothing is repeated', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', refuse('HOLD_CHANGED'));
    ok(await r.window.releaseHold(r.state().hold?.holdId ?? '', fresh()));
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().pending).toEqual(NONE);
    expect(last(r.holds)).toBeNull();
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
  });

  it('the version beside the code is not what the picker goes by: it reads the hold whatever that field holds', async () => {
    for (const version of ['3', Number.NaN, null, { v: 1 }]) {
      const r = await holding(['S1-B-3'], { wrap: refusing('changeHold', { ok: false, code: 'HOLD_CHANGED', version }) });
      r.store.toggleSeat('S1-B-4');
      await r.settle();
      // The refused change is the test's own answer, which the service never saw: then the read, then the repeat.
      expect(methods(r.holdCalls())).toEqual(['readHold', 'changeHold']);
      expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
      vi.useRealTimers();
    }
  });
});

describe('HOLD_RATE_LIMITED: wait', () => {
  it('HOLD_RATE_LIMITED with retryAfterSec 7 sends nothing for 7 s and then the queued change', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', refuse('HOLD_RATE_LIMITED', { retryAfterSec: 7 }));
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    // Nothing is undone: the change waits.
    expect(r.state().pending).toEqual({ add: ['S1-B-4'], remove: [] });
    expect(r.state().busy).toBe(true);
    expect(r.state().message).toEqual({ key: 'code.HOLD_RATE_LIMITED', vars: { seconds: 7 } });
    // Taps made meanwhile wait with it, and are folded into it.
    await r.advance(3000);
    r.store.toggleSeat('S1-B-5');
    await r.advance(3999);
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    await r.advance(1);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'changeHold']);
    expect(last(r.calls('changeHold'))?.args[1]).toEqual({ version: 0, add: { seats: ['S1-B-4', 'S1-B-5'] } });
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4', 'S1-B-5']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    // The wait is over and the change is made: the message that said to wait is gone.
    expect(r.state().message).toBeNull();
    expect(r.errors).toEqual([]);
  });

  it('a release that is asked for during the wait waits too, and what waited to be added is not sent', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', refuse('HOLD_RATE_LIMITED', { retryAfterSec: 7 }));
    r.store.toggleSeat('S1-B-4');
    await r.advance(1000);
    let done = false;
    void r.store.releaseHold().then(() => {
      done = true;
    });
    await r.advance(5999);
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(done).toBe(false);
    await r.advance(1);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'releaseHold']);
    expect(done).toBe(true);
    expect(r.state().hold).toBeNull();
    expect(r.state().pending).toEqual(NONE);
  });

  it('waits that are each followed by an answer are not waits in a row: the change is never undone for them', async () => {
    const r = await holding(['S1-B-3']);
    const seats = ['S1-C-1', 'S1-C-2', 'S1-C-3', 'S1-C-4', 'S1-C-5'];
    for (const seat of seats) {
      r.service.failNext('changeHold', refuse('HOLD_RATE_LIMITED', { retryAfterSec: 1 }));
      r.store.toggleSeat(seat);
      await r.advance(1000);
    }
    expect(ids(r.state().hold)).toEqual(['S1-B-3', ...seats]);
    expect(r.calls('changeHold')).toHaveLength(10);
  });

  it.each(WRITES)('on %s it waits and then sends', async (_name, method, act, held) => {
    const r = await start(held);
    r.service.failNext(method, refuse('HOLD_RATE_LIMITED', { retryAfterSec: 7 }));
    act(r);
    await r.advance(6999);
    expect(methods(r.holdCalls())).toEqual([method]);
    expect(r.state().busy).toBe(true);
    expect(r.state().message).toEqual({ key: 'code.HOLD_RATE_LIMITED', vars: { seconds: 7 } });
    await r.advance(1);
    expect(methods(r.holdCalls())).toEqual([method, method]);
    expect(r.state().busy).toBe(false);
    expect(r.state().pending).toEqual(NONE);
    // The wait is over and the call is made: the message that said to wait is gone.
    expect(r.state().message).toBeNull();
  });

  it('a tap made while the refused change was in flight waits with it, and is sent with it', async () => {
    const r = await holding(['S1-B-3'], { mock: { latencyMs: 50 } });
    r.service.failNext('changeHold', refuse('HOLD_RATE_LIMITED', { retryAfterSec: 7 }));
    r.store.toggleSeat('S1-B-4');
    await r.advance(10);
    r.store.toggleSeat('S1-B-5');
    await r.advance(40 + 7000 + 50);
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 0, add: { seats: ['S1-B-4'] } }, { version: 0, add: { seats: ['S1-B-4', 'S1-B-5'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4', 'S1-B-5']);
  });

  it('a tap that is taken back during the wait is not sent after it', async () => {
    const r = await rig();
    r.service.failNext('createHold', refuse('HOLD_RATE_LIMITED', { retryAfterSec: 7 }));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(1000);
    r.store.toggleSeat('S1-B-3');
    expect(r.state().pending).toEqual(NONE);
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.state().busy).toBe(false);
  });

  it('without retryAfterSec it waits pollSeconds, and a wait of 0 is a wait of a second: never a loop', async () => {
    const r = await rig();
    r.service.failNext('createHold', refuse('HOLD_RATE_LIMITED'));
    r.service.failNext('createHold', refuse('HOLD_RATE_LIMITED', { retryAfterSec: 0 }));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(POLL_SECONDS.fallback * SECOND - 1);
    expect(r.calls('createHold')).toHaveLength(1);
    await r.advance(1);
    expect(r.calls('createHold')).toHaveLength(2);
    await r.advance(999);
    expect(r.calls('createHold')).toHaveLength(2);
    await r.advance(1);
    expect(r.calls('createHold')).toHaveLength(3);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('after that many waits in a row the change is undone and the message stays', async () => {
    expect(RATE_WAITS).toBe(3);
    const r = await rig();
    for (let count = 0; count < 6; count += 1) r.service.failNext('createHold', refuse('HOLD_RATE_LIMITED', { retryAfterSec: 1 }));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(60 * SECOND);
    expect(r.calls('createHold')).toHaveLength(RATE_WAITS + 1);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toEqual({ key: 'code.HOLD_RATE_LIMITED', vars: { seconds: 1 } });
  });
});

describe('SESSION_INVALID: refresh-session', () => {
  it('SESSION_INVALID refreshes once and repeats with the same key; a second one calls onError and makes no third call', async () => {
    const r = await rig();
    r.service.failNext('createHold', refuse('SESSION_INVALID'));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold', 'refreshSession', 'createHold']);
    expect(keyOf(r.calls('createHold')[0])).toBe('key-1');
    expect(keyOf(r.calls('createHold')[1])).toBe('key-1');
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.errors).toEqual([]);
    expect(r.state().message).toBeNull();

    // A session that could not be renewed: the refresh resolves all the same, and the repeated call is refused again.
    r.service.failNext('changeHold', refuse('SESSION_INVALID'));
    r.service.failNext('refreshSession', refuse('SESSION_INVALID'));
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'refreshSession', 'changeHold']);
    expect(keyOf(r.calls('changeHold')[0])).toBe(keyOf(r.calls('changeHold')[1]));
    expect(r.errors).toEqual(['SESSION_INVALID']);
    expect(r.state().message).toEqual({ key: 'code.SESSION_INVALID' });
    expect(r.state().pending).toEqual(NONE);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    await r.advance(30 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'refreshSession', 'changeHold']);
    expect(r.errors).toEqual(['SESSION_INVALID']);
  });

  it.each(WRITES)('on %s it refreshes once and repeats once', async (_name, method, act, held) => {
    const r = await start(held);
    r.service.failNext(method, refuse('SESSION_INVALID'));
    act(r);
    await r.settle();
    expect(methods(r.holdCalls())).toEqual([method, 'refreshSession', method]);
    expect(r.errors).toEqual([]);
    expect(r.state().pending).toEqual(NONE);

    vi.useRealTimers();
    const dead = await start(held);
    dead.service.failNext(method, refuse('SESSION_INVALID'));
    dead.service.failNext(method, refuse('SESSION_INVALID'));
    act(dead);
    await dead.advance(30 * SECOND);
    expect(methods(dead.holdCalls())).toEqual([method, 'refreshSession', method]);
    expect(dead.errors).toEqual(['SESSION_INVALID']);
    expect(dead.state().pending).toEqual(NONE);
    expect(dead.state().busy).toBe(false);
    expect(ids(dead.state().hold)).toEqual(held ? ['S1-B-3', 'S1-B-4'] : []);
  });

  it('on a read of the hold it refreshes once and reads again', async () => {
    const r = await rig({ start: false, setup: async (service) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())).holdId }) });
    r.service.failNext('readHold', refuse('SESSION_INVALID'));
    r.store.start();
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['readHold', 'refreshSession', 'readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.errors).toEqual([]);
  });

  it('an adapter without refreshSession goes to onError at once', async () => {
    const r = await rig({ wrap: (inner) => without(inner, 'refreshSession') });
    r.service.failNext('createHold', refuse('SESSION_INVALID'));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(30 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.errors).toEqual(['SESSION_INVALID']);
    expect(r.state().message).toEqual({ key: 'code.SESSION_INVALID' });
    expect(r.state().pending).toEqual(NONE);
  });

  it('a refreshSession that throws, is rejected, or never resolves does not stop the picker', async () => {
    const broken: (() => Promise<void>)[] = [() => { throw new Error('no'); }, () => Promise.reject(new Error('no')), () => new Promise<void>(() => undefined)];
    for (const refreshSession of broken) {
      const r = await rig({ wrap: (inner) => override(inner, { refreshSession }) });
      r.service.failNext('createHold', refuse('SESSION_INVALID'));
      r.forget();
      r.store.toggleSeat('S1-B-3');
      await r.advance(60 * SECOND);
      // The repeat follows a refresh that failed too: the service says whether the session is good.
      expect(methods(r.holdCalls())).toEqual(['createHold', 'createHold']);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      vi.useRealTimers();
    }
  });
});

describe.each(['HOLD_NOT_FOUND', 'HOLD_NOT_YOURS'])('%s: forget', (code) => {
  it('HOLD_NOT_FOUND and HOLD_NOT_YOURS forget the hold', async () => {
    const r = await holding(['S1-B-3'], { mock: { latencyMs: 50 } });
    r.service.failNext('changeHold', refuse(code));
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-5');
    await r.advance(50);
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBeNull();
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: `code.${code}` });
    expect(last(r.holds)).toBeNull();
    expect(r.errors).toEqual([]);
    // Nothing is sent by itself: not the tap that waited, not a release of the hold that is gone.
    await r.advance(30 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    // The buyer starts again with a new hold.
    r.store.toggleSeat('S1-B-4');
    await r.advance(50);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'createHold']);
  });

  it('on a removal and on a release the hold is forgotten too', async () => {
    const r = await holding(['S1-B-3', 'S1-B-4']);
    r.service.failNext('changeHold', refuse(code));
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(last(r.holds)).toBeNull();

    vi.useRealTimers();
    const released = await holding(['S1-B-3']);
    released.service.failNext('releaseHold', refuse(code));
    await released.store.releaseHold();
    expect(methods(released.holdCalls())).toEqual(['releaseHold']);
    expect(released.state().hold).toBeNull();
    expect(last(released.holds)).toBeNull();
    // The buyer wanted it gone, and it is: no message.
    expect(released.state().message).toBeNull();
  });

  it('on a read of the hold it is forgotten: when the hold is read to resume it, with no message', async () => {
    const r = await rig({ start: false, picker: { resumeHoldId: 'kept' } });
    r.service.failNext('readHold', refuse(code));
    r.store.start();
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    expect(r.holds).toEqual([null]);
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['readHold']);
  });

  it('on the read after HOLD_CHANGED it is forgotten, and the change is not repeated', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', refuse('HOLD_CHANGED'));
    r.service.failNext('readHold', refuse(code));
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: `code.${code}` });
  });

  it('for the other hold, the one in payment, it is no longer offered', async () => {
    const r = await rig();
    r.service.failNext('createHold', refuse('HOLD_IN_PAYMENT', { holdId: 'theirs', expiresAt: T0S + 300, now: T0S }));
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().otherHold).toEqual({ holdId: 'theirs', expiresAt: T0S + 300, remainingSeconds: 300 });
    r.service.failNext('releaseHold', refuse(code));
    await r.store.releaseOtherHold();
    expect(r.state().otherHold).toBeNull();
  });
});

describe.each(['SEATING_BUSY', 'NETWORK'])('%s: resend', (code) => {
  it(code === 'SEATING_BUSY' ? 'SEATING_BUSY is sent three times in all with one key, 400 ms and 1,200 ms apart' : 'NETWORK is resent as SEATING_BUSY is', async () => {
    expect(RESEND_DELAYS_MS).toEqual([400, 1200]);
    const r = await rig();
    for (let count = 0; count < 3; count += 1) r.service.failNext('createHold', refuse(code));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.calls('createHold')).toHaveLength(1);
    expect(r.state().pending).toEqual({ add: ['S1-B-3'], remove: [] });
    expect(r.state().message).toBeNull();
    await r.advance(399);
    expect(r.calls('createHold')).toHaveLength(1);
    await r.advance(1);
    expect(r.calls('createHold')).toHaveLength(2);
    await r.advance(1199);
    expect(r.calls('createHold')).toHaveLength(2);
    await r.advance(1);
    expect(r.calls('createHold')).toHaveLength(3);
    // Three sends in all, then the message.
    expect(r.calls('createHold').map(keyOf)).toEqual(['key-1', 'key-1', 'key-1']);
    expect(r.calls('createHold').map((call) => call.args[0])).toEqual([{ seats: ['S1-B-3'] }, { seats: ['S1-B-3'] }, { seats: ['S1-B-3'] }]);
    expect(r.state().message).toEqual({ key: `code.${code}` });
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    expect(r.state().hold).toBeNull();
    expect(r.errors).toEqual([]);
    await r.advance(60 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['createHold', 'createHold', 'createHold']);
  });

  it('a send that is answered ends the resends', async () => {
    const r = await rig();
    r.service.failNext('createHold', refuse(code));
    r.service.failNext('createHold', refuse(code));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(1600);
    expect(r.calls('createHold')).toHaveLength(3);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().message).toBeNull();
  });

  it.each(WRITES)('on %s: three sends with one key, then the message, and what waited behind it is dropped', async (_name, method, act, held) => {
    const r = await start(held, { mock: { latencyMs: 10 } });
    for (let count = 0; count < 3; count += 1) r.service.failNext(method, refuse(code));
    act(r);
    if (method !== 'releaseHold') r.store.toggleSeat('S1-C-9');
    await r.advance(10 + 400 + 10 + 1200 + 10);
    expect(r.calls(method)).toHaveLength(3);
    expect(new Set(r.calls(method).map(keyOf)).size).toBe(1);
    expect(r.state().message).toEqual({ key: `code.${code}` });
    expect(r.state().pending).toEqual(NONE);
    // The hold there was is kept: nothing says it is gone.
    expect(ids(r.state().hold)).toEqual(held ? ['S1-B-3', 'S1-B-4'] : []);
    await r.advance(60 * SECOND);
    expect(r.calls(method)).toHaveLength(3);
    expect(r.calls('createHold').length + r.calls('changeHold').length + r.calls('releaseHold').length).toBe(3);
    // After an answer that did not come, nobody knows whether the change was made: the hold is read once.
    // After a refusal, it was not made, and nothing is read.
    expect(r.calls('readHold')).toHaveLength(code === 'NETWORK' && held ? 1 : 0);
  });

  it('on a read of the hold: three sends, then the message, and the hold is asked for again later', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', refuse('HOLD_CHANGED'));
    for (let count = 0; count < 3; count += 1) r.service.failNext('readHold', refuse(code));
    r.store.toggleSeat('S1-B-4');
    await r.advance(1600);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold', 'readHold', 'readHold']);
    expect(r.state().message).toEqual({ key: `code.${code}` });
    expect(r.state().pending).toEqual(NONE);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    // At the next poll, once, and then the buyer's hold is known again.
    await r.advance(400);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold', 'readHold', 'readHold', 'readHold']);
    await r.advance(10 * SECOND);
    expect(r.calls('readHold')).toHaveLength(4);
  });

  it('on a read of a document at a poll: the last document is kept and it is read again at the next poll; after three in a row, the message', async () => {
    const r = await rig();
    const free = r.state().free;
    r.service.takeAsOther(['S1-B-5']);
    for (let count = 0; count < 3; count += 1) r.service.failNext('readAvailability', refuse(code));
    r.forget();
    await r.advance(4000);
    expect(r.calls('readAvailability')).toHaveLength(2);
    expect(r.state().free).toBe(free);
    expect(r.state().message).toBeNull();
    await r.advance(2000);
    expect(r.calls('readAvailability')).toHaveLength(3);
    expect(r.state().message).toEqual({ key: `code.${code}` });
    expect(r.state().status).toBe('ready');
    await r.advance(2000);
    expect(r.state().free.S1).toEqual({ A: 29 });
    expect(r.state().message).toBeNull();
    expect(r.errors).toEqual([]);
  });
});

describe('BAD_REQUEST: reject', () => {
  it('BAD_REQUEST reverts, sets code.BAD_REQUEST, calls onError and is not resent', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.service.failNext('createHold', refuse('BAD_REQUEST'));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.advance(50);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.BAD_REQUEST' });
    expect(r.errors).toEqual(['BAD_REQUEST']);
    await r.advance(60 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.errors).toEqual(['BAD_REQUEST']);
  });

  it.each(WRITES.slice(1))('on %s the hold is kept as it was', async (_name, method, act) => {
    const r = await holding(['S1-B-3', 'S1-B-4']);
    const hold = r.state().hold;
    r.service.failNext(method, refuse('BAD_REQUEST'));
    act(r);
    await r.advance(60 * SECOND);
    expect(methods(r.holdCalls())).toEqual([method]);
    expect(r.state().hold).toBe(hold);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.BAD_REQUEST' });
    expect(r.errors).toEqual(['BAD_REQUEST']);
  });
});

describe('a code of a hold call on a document', () => {
  it('BAD_REQUEST on a document at a poll is nothing the store sends again in a hurry: the last one is kept, and its message is shown', async () => {
    const r = await rig();
    const free = r.state().free;
    r.service.failNext('readAvailability', refuse('BAD_REQUEST'));
    r.forget();
    await r.advance(2000);
    expect(r.state().free).toBe(free);
    expect(r.state().message).toEqual({ key: 'code.BAD_REQUEST' });
    expect(r.state().status).toBe('ready');
    expect(r.calls('readAvailability')).toHaveLength(1);
    await r.advance(2000);
    expect(r.state().message).toBeNull();
  });

  it('INTERNAL_ERROR on a document, however often in a row, changes nothing that is shown', async () => {
    const r = await rig();
    const before = r.state();
    for (let count = 0; count < 5; count += 1) r.service.failNext('readAvailability', refuse('INTERNAL_ERROR'));
    await r.advance(10_000);
    expect(r.state()).toBe(before);
    expect(r.errors).toEqual([]);
    await r.advance(2000);
    expect(r.calls('readAvailability')).toHaveLength(7);
  });
});

describe('NOT_FOUND: unavailable, and asked for again', () => {
  /** The three documents a store loads, in the order of their names. */
  const LOAD = ['readAvailability', 'readChart', 'readMap'];

  it('NOT_FOUND on the map at a poll: unavailable, a tap sends nothing, and the documents are asked for again five seconds after, not sooner; once they are had the map is ready and polled again', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('readMap', refuse('NOT_FOUND'));
    // The map is read at every third poll: at 6 s.
    await r.advance(6000);
    expect(r.state().status).toBe('unavailable');
    expect(r.state().selectable).toBe(false);
    expect(r.state().message).toEqual({ key: 'code.NOT_FOUND' });
    expect(r.errors).toEqual([]);
    // A tap sends nothing, and nothing is read before five seconds have passed. The hold is the buyer's still.
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.advance(5 * SECOND - 1);
    expect(r.calls()).toEqual([]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    await r.advance(1);
    expect(methods(r.calls()).sort()).toEqual(LOAD);
    expect(r.state().status).toBe('ready');
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.errors).toEqual([]);
    // Polled as before, and a tap is sent again.
    r.forget();
    await r.advance(2 * SECOND);
    expect(methods(r.calls())).toEqual(['readAvailability']);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it.each(['readChart', 'readAvailability'] as const)('NOT_FOUND on %s at the start: unavailable, and the documents are asked for again five seconds after', async (method) => {
    const r = await rig({ start: false });
    r.service.failNext(method, refuse('NOT_FOUND'));
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    expect(r.state().message).toEqual({ key: 'code.NOT_FOUND' });
    r.forget();
    await r.advance(5 * SECOND - 1);
    expect(r.calls()).toEqual([]);
    await r.advance(1);
    expect(methods(r.calls()).sort()).toEqual(LOAD);
    expect(r.state().status).toBe('ready');
    expect(r.state().message).toBeNull();
  });

  it('NOT_FOUND on availability at a poll: unavailable, and ready again once the documents are had', async () => {
    const r = await rig();
    r.service.failNext('readAvailability', refuse('NOT_FOUND'));
    await r.advance(2000);
    expect(r.state().status).toBe('unavailable');
    r.forget();
    await r.advance(5 * SECOND - 1);
    expect(r.calls()).toEqual([]);
    await r.advance(1);
    expect(methods(r.calls()).sort()).toEqual(LOAD);
    expect(r.state().status).toBe('ready');
  });

  it('while NOT_FOUND is answered the map is asked for every five seconds, or every pollSeconds where that is longer, and nobody is told', async () => {
    let gone = true;
    let asked = 0;
    const r = await rig({
      start: false,
      mock: { pollSeconds: 10 },
      wrap: (inner) =>
        override(inner, {
          readMap: () => {
            asked += 1;
            return gone ? Promise.resolve(refuse('NOT_FOUND')) : inner.readMap();
          },
        }),
    });
    // At the start there is no map, and so no pollSeconds: every five seconds.
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    await r.advance(5 * SECOND - 1);
    expect(asked).toBe(1);
    await r.advance(1);
    expect(asked).toBe(2);
    await r.advance(5 * SECOND);
    expect(asked).toBe(3);
    expect(r.state().status).toBe('unavailable');
    expect(r.state().message).toEqual({ key: 'code.NOT_FOUND' });
    expect(r.errors).toEqual([]);
    // The map appears: the next read loads it.
    gone = false;
    await r.advance(5 * SECOND);
    expect(r.state().status).toBe('ready');
    expect(r.state().map?.pollSeconds).toBe(10);
    // Gone again at a poll: asked for again pollSeconds after, ten seconds, and not at five.
    gone = true;
    asked = 0;
    await r.advance(30 * SECOND);
    expect(asked).toBe(1);
    expect(r.state().status).toBe('unavailable');
    await r.advance(10 * SECOND - 1);
    expect(asked).toBe(1);
    await r.advance(1);
    expect(asked).toBe(2);
    expect(r.errors).toEqual([]);
  });

  it('the map and availability both answered NOT_FOUND at one poll: one load five seconds after, not two', async () => {
    let gone = false;
    const asked = { map: 0, availability: 0 };
    const r = await rig({
      wrap: (inner) =>
        override(inner, {
          readMap: () => {
            asked.map += 1;
            return gone ? Promise.resolve(refuse('NOT_FOUND')) : inner.readMap();
          },
          readAvailability: () => {
            asked.availability += 1;
            return gone ? Promise.resolve(refuse('NOT_FOUND')) : inner.readAvailability();
          },
        }),
    });
    // The third poll, at 6 s, reads both, and both are NOT_FOUND.
    await r.advance(4000);
    gone = true;
    asked.map = 0;
    asked.availability = 0;
    await r.advance(2000);
    expect(asked).toEqual({ map: 1, availability: 1 });
    expect(r.state().status).toBe('unavailable');
    // Five seconds after: one load, which reads the map once.
    await r.advance(5 * SECOND);
    expect(asked).toEqual({ map: 2, availability: 1 });
    gone = false;
    await r.advance(5 * SECOND);
    expect(asked).toEqual({ map: 3, availability: 2 });
    expect(r.state().status).toBe('ready');
  });

  it('a chart answered NOT_FOUND when the map names another chart: unavailable, and loaded again five seconds after', async () => {
    const another: { hash?: string } = {};
    const r = await rig({ wrap: tampering('readMap', (value) => (another.hash === undefined ? value : { ...value, chartHash: another.hash, chartPath: `/charts/${another.hash}.json` })) });
    another.hash = 'e'.repeat(64);
    // The map is read at the third poll, names a chart the service has not, and that chart is NOT_FOUND.
    await r.advance(6000);
    expect(r.calls('readChart')).toHaveLength(2);
    expect(r.state().status).toBe('unavailable');
    expect(r.state().message).toEqual({ key: 'code.NOT_FOUND' });
    delete another.hash;
    r.forget();
    await r.advance(5 * SECOND - 1);
    expect(r.calls()).toEqual([]);
    await r.advance(1);
    expect(methods(r.calls()).sort()).toEqual(LOAD);
    expect(r.state().status).toBe('ready');
  });

  it('nothing is asked while the picker is not shown, and it is asked when it is shown again', async () => {
    const r = await rig({ start: false });
    r.service.failNext('readMap', refuse('NOT_FOUND'));
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    r.store.setVisible(false);
    r.forget();
    await r.advance(60 * SECOND);
    expect(r.calls()).toEqual([]);
    r.store.setVisible(true);
    await r.settle();
    expect(methods(r.calls()).sort()).toEqual(LOAD);
    expect(r.state().status).toBe('ready');
  });

  it('stop() ends the asking: no timer of the store is left, and nothing is read', async () => {
    const r = await rig({ start: false });
    r.service.failNext('readMap', refuse('NOT_FOUND'));
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    r.store.stop();
    expect(vi.getTimerCount()).toBe(0);
    r.forget();
    await r.advance(60 * SECOND);
    expect(r.calls()).toEqual([]);
  });

  it('any other code that makes the map unavailable is still the end of a run: nothing is asked for again', async () => {
    for (const code of ['SOMETHING_NEW', 'BAD_REQUEST']) {
      const r = await rig({ start: false });
      r.service.failNext('readMap', refuse(code));
      r.store.start();
      await r.settle();
      expect([code, r.state().status]).toEqual([code, 'unavailable']);
      r.forget();
      await r.advance(60 * SECOND);
      expect([code, r.calls()]).toEqual([code, []]);
      expect([code, r.state().retrying]).toEqual([code, undefined]);
      r.store.stop();
    }
  });

  /** An answer that comes `ms` after it was asked for, on the test's clock. */
  const after = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));

  it('at the start, a map that was read gives the wait its pollSeconds where that is longer than five seconds', async () => {
    let gone = true;
    let maps = 0;
    const r = await rig({
      start: false,
      mock: { pollSeconds: 10 },
      wrap: (inner) =>
        override(inner, {
          readMap: () => {
            maps += 1;
            return inner.readMap();
          },
          readChart: (map) => (gone ? Promise.resolve(refuse('NOT_FOUND')) : inner.readChart(map)),
        }),
    });
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    expect(r.state().retrying).toEqual({ at: T0S * 1000 + 10 * SECOND });
    await r.advance(10 * SECOND - 1);
    expect(maps).toBe(1);
    await r.advance(1);
    expect(maps).toBe(2);
    gone = false;
    await r.advance(10 * SECOND);
    expect(maps).toBe(3);
    expect(r.state().status).toBe('ready');
  });

  it("while it is not available yet the state says when the store reads again; once it is ready, or for good unavailable, or stopped, it says nothing of it", async () => {
    let gone = true;
    const r = await rig({ start: false, wrap: (inner) => override(inner, { readMap: () => (gone ? Promise.resolve(refuse('NOT_FOUND')) : inner.readMap()) }) });
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    expect(r.state().retrying).toEqual({ at: T0S * 1000 + 5 * SECOND });
    await r.advance(5 * SECOND);
    expect(r.state().retrying).toEqual({ at: T0S * 1000 + 10 * SECOND });
    gone = false;
    await r.advance(5 * SECOND);
    expect(r.state().status).toBe('ready');
    expect(r.state().retrying).toBeUndefined();
    expect('retrying' in r.state()).toBe(false);
    // Waiting again, and then stopped: the store reads nothing more by itself, and says so.
    gone = true;
    await r.advance(6 * SECOND);
    expect(r.state().retrying).toBeDefined();
    r.store.stop();
    expect(r.state().retrying).toBeUndefined();
  });

  it.each(['readAvailability', 'readMap'] as const)('an answer of a poll that was asked for before the map went is not taken after it came back: %s late', async (late) => {
    let at = false;
    const answer = (method: 'readAvailability' | 'readMap'): Promise<{ ok: false; code: string }> =>
      method === late ? after(6500, refuse('NOT_FOUND')) : Promise.resolve(refuse('NOT_FOUND'));
    const r = await rig({
      wrap: (inner) =>
        override(inner, {
          readMap: () => (at ? answer('readMap') : inner.readMap()),
          readAvailability: () => (at ? answer('readAvailability') : inner.readAvailability()),
        }),
    });
    // The third poll, at 6 s: one of the two is NOT_FOUND at once, and the other's NOT_FOUND comes 6.5 s later.
    await r.advance(4000);
    at = true;
    await r.advance(2000);
    at = false;
    expect(r.state().status).toBe('unavailable');
    // The load five seconds after has all three.
    await r.advance(5 * SECOND);
    expect(r.state().status).toBe('ready');
    // The late answer, of a read asked for before the map went, changes nothing.
    await r.advance(2 * SECOND);
    expect(r.state().status).toBe('ready');
    expect(r.state().retrying).toBeUndefined();
  });

  it('a late NOT_FOUND of the poll that made the map unavailable does not put the store\'s read off', async () => {
    let at = false;
    let maps = 0;
    const r = await rig({
      wrap: (inner) =>
        override(inner, {
          readMap: () => {
            maps += 1;
            return at ? Promise.resolve(refuse('NOT_FOUND')) : inner.readMap();
          },
          readAvailability: () => (at ? after(3000, refuse('NOT_FOUND')) : inner.readAvailability()),
        }),
    });
    await r.advance(4000);
    at = true;
    maps = 0;
    // At 6 s the map is NOT_FOUND at once; availability's NOT_FOUND comes at 9 s, within the wait.
    await r.advance(2000);
    at = false;
    expect(r.state().retrying).toEqual({ at: T0S * 1000 + 11 * SECOND });
    await r.advance(3000);
    expect(r.state().retrying).toEqual({ at: T0S * 1000 + 11 * SECOND });
    await r.advance(2000);
    expect(maps).toBe(2);
    expect(r.state().status).toBe('ready');
  });

  it('a new chart whose NOT_FOUND comes after the map came back is not taken', async () => {
    const another: { hash?: string } = {};
    let slowChart = false;
    let goneAvailability = false;
    const r = await rig({
      wrap: (inner) =>
        override(tampering('readMap', (value) => (another.hash === undefined ? value : { ...value, chartHash: another.hash, chartPath: `/charts/${another.hash}.json` }))(inner), {
          readChart: (map) => (slowChart ? ((slowChart = false), after(6500, refuse('NOT_FOUND'))) : inner.readChart(map)),
          readAvailability: () => (goneAvailability ? ((goneAvailability = false), Promise.resolve(refuse('NOT_FOUND'))) : inner.readAvailability()),
        }),
    });
    // At 6 s the map names another chart, whose read is slow and will be NOT_FOUND; at 8 s availability is NOT_FOUND.
    another.hash = 'e'.repeat(64);
    slowChart = true;
    await r.advance(6000);
    delete another.hash;
    goneAvailability = true;
    await r.advance(2000);
    expect(r.state().status).toBe('unavailable');
    // The load five seconds after, at 13 s, has all three.
    await r.advance(5 * SECOND);
    expect(r.state().status).toBe('ready');
    // The new chart's NOT_FOUND, at 12.5 s, was asked for before: nothing changes.
    await r.advance(5 * SECOND);
    expect(r.state().status).toBe('ready');
    expect(r.state().retrying).toBeUndefined();
  });

  describe('ORIGIN_REFUSED beside NOT_FOUND: ORIGIN_REFUSED wins', () => {
    const ended = async (r: Rig): Promise<void> => {
      expect(r.state().status).toBe('unavailable');
      expect(r.state().message).toEqual({ key: 'code.ORIGIN_REFUSED' });
      expect(r.state().retrying).toBeUndefined();
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
      r.forget();
      await r.advance(60 * SECOND);
      expect(r.calls()).toEqual([]);
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
    };
    /** A rig whose third poll, at 6 s, has the map NOT_FOUND and availability ORIGIN_REFUSED, `first` at once and the other 0.5 s later. */
    async function onePoll(first: 'readMap' | 'readAvailability'): Promise<Rig> {
      let at = false;
      const delay = (method: 'readMap' | 'readAvailability'): number => (method === first ? 0 : 500);
      const r = await rig({
        wrap: (inner: SeatingAdapter) =>
          override(inner, {
            readMap: () => (at ? after(delay('readMap'), refuse('NOT_FOUND')) : inner.readMap()),
            readAvailability: () => (at ? after(delay('readAvailability'), refuse('ORIGIN_REFUSED')) : inner.readAvailability()),
          }),
      });
      await r.advance(4000);
      at = true;
      await r.advance(2000);
      at = false;
      await r.advance(500);
      return r;
    }

    it('in one poll, the map NOT_FOUND first and availability ORIGIN_REFUSED after it', async () => {
      await ended(await onePoll('readMap'));
    });

    it('in one poll, availability ORIGIN_REFUSED first and the map NOT_FOUND after it', async () => {
      await ended(await onePoll('readAvailability'));
    });

    it('at the start, the chart NOT_FOUND and availability ORIGIN_REFUSED: the host is told', async () => {
      const r = await rig({ start: false });
      r.service.failNext('readChart', refuse('NOT_FOUND'));
      r.service.failNext('readAvailability', refuse('ORIGIN_REFUSED'));
      r.store.start();
      await r.settle();
      await ended(r);
    });

    it('the map and availability both ORIGIN_REFUSED in one poll: the host is told once', async () => {
      let at = false;
      const asked: string[] = [];
      const r = await rig({
        wrap: (inner: SeatingAdapter) =>
          override(inner, {
            readMap: () => (at ? (asked.push('readMap'), after(0, refuse('ORIGIN_REFUSED'))) : inner.readMap()),
            readAvailability: () => (at ? (asked.push('readAvailability'), after(500, refuse('ORIGIN_REFUSED'))) : inner.readAvailability()),
          }),
      });
      await r.advance(4000);
      at = true;
      await r.advance(2500);
      at = false;
      expect(asked.sort()).toEqual(['readAvailability', 'readMap']);
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
      // A hold call refused so after it is not told again either.
      r.service.failNext('releaseHold', refuse('ORIGIN_REFUSED'));
      await r.store.releaseHold();
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
    });

    it('a write refused ORIGIN_REFUSED while the store waits after NOT_FOUND: the host is told, and nothing is read again', async () => {
      const r = await holding(['S1-B-3']);
      r.service.failNext('readMap', refuse('NOT_FOUND'));
      await r.advance(6000);
      expect(r.state().retrying).toBeDefined();
      r.service.failNext('releaseHold', refuse('ORIGIN_REFUSED'));
      await r.store.releaseHold();
      expect(r.calls('releaseHold')).toHaveLength(1);
      await ended(r);
    });

    it.each(['the map', 'the chart', 'its pause after NETWORK', 'the picker to be shown'] as const)(
      'a write refused ORIGIN_REFUSED while the store\'s own load after NOT_FOUND waits for %s: the load, going on after it, starts nothing again',
      async (waits) => {
        let slow = false;
        /** The answer a second after it was asked for, once `slow` is set and the load waits for this. */
        const late = <T>(what: typeof waits, answer: Promise<T>): Promise<T> => (slow && waits === what ? answer.then((value) => after(SECOND, value)) : answer);
        const r = await holding(['S1-B-3'], {
          wrap: (inner: SeatingAdapter) =>
            override(inner, {
              readMap: () => late('the map', inner.readMap()),
              readChart: (map) => late('the chart', inner.readChart(map)),
            }),
        });
        r.service.failNext('readMap', refuse('NOT_FOUND'));
        // The load's map is NETWORK: it waits 400 ms before it asks again.
        if (waits === 'its pause after NETWORK') r.service.failNext('readMap', refuse('NETWORK'));
        await r.advance(6000);
        expect(r.state().retrying).toEqual({ at: T0S * 1000 + 11 * SECOND });
        slow = true;
        await r.advance(4000);
        if (waits === 'the picker to be shown') r.store.setVisible(false);
        // At 11 s the store's own load begins; at 11.2 s, while it waits, a release is refused ORIGIN_REFUSED.
        await r.advance(1200);
        expect(r.calls('readMap')).toHaveLength(waits === 'the picker to be shown' ? 1 : 2);
        r.service.failNext('releaseHold', refuse('ORIGIN_REFUSED'));
        await r.store.releaseHold();
        expect(r.calls('releaseHold')).toHaveLength(1);
        expect(r.state().status).toBe('unavailable');
        // What the load waited for comes, and the load asks for nothing after it. (A picker shown again reads its hold.)
        r.forget();
        if (waits === 'the picker to be shown') r.store.setVisible(true);
        await r.advance(SECOND);
        expect(methods(r.calls()).filter((method) => method !== 'readHold')).toEqual([]);
        await ended(r);
      },
    );

    it('a read of the hold refused ORIGIN_REFUSED while the load at the start waits for the map: the load, answered after it, starts nothing again', async () => {
      let slow = true;
      const r = await rig({
        start: false,
        setup: async (service: MockService) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())).holdId }),
        wrap: (inner: SeatingAdapter) => override(inner, { readMap: () => (slow ? ((slow = false), inner.readMap().then((value) => after(SECOND, value))) : inner.readMap()) }),
      });
      r.service.failNext('readHold', refuse('ORIGIN_REFUSED'));
      r.store.start();
      await r.settle();
      expect(r.state().status).toBe('loading');
      // settle() reads the hold to resume at once, while the map is on its way.
      const settled = r.store.settle().catch((error: unknown) => error);
      await r.advance(500);
      expect(r.calls('readHold')).toHaveLength(1);
      expect(r.state().status).toBe('unavailable');
      await settled;
      // The map comes, and the load asks for nothing after it.
      r.forget();
      await r.advance(SECOND);
      expect(r.calls()).toEqual([]);
      await ended(r);
    });
  });

  it('NOT_FOUND on one section\'s document reads that section as nothing taken and does not ask again until chartHash changes', async () => {
    const another: { hash?: string } = {};
    const r = await rig({ wrap: tampering('readMap', (value) => (another.hash === undefined ? value : { ...value, chartHash: another.hash })) });
    r.service.takeAsOther(['S1-B-5']);
    r.service.failNext('readSectionTaken', refuse('NOT_FOUND'));
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().status).toBe('ready');
    expect(r.state().taken.S1?.size).toBe(0);
    expect(r.state().message).toBeNull();
    expect(r.errors).toEqual([]);
    // Not at a poll, not when the section changes, not when it is opened again.
    r.service.takeAsOther(['S1-B-6']);
    await r.advance(10 * SECOND);
    r.store.closeSection('S1');
    r.store.openSection('S1');
    await r.advance(10 * SECOND);
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    expect(r.state().taken.S1?.size).toBe(0);
    // Another section is asked for as ever.
    r.store.openSection('S2');
    await r.settle();
    expect(r.calls('readSectionTaken')).toHaveLength(2);
    // Another chart: asked again.
    another.hash = 'e'.repeat(64);
    await r.advance(6000);
    expect(r.calls('readChart')).toHaveLength(2);
    expect(r.calls('readSectionTaken').map((call) => call.args[0]).sort()).toEqual(['S1', 'S1', 'S2', 'S2']);
    expect([...(r.state().taken.S1 ?? [])].sort()).toEqual(['S1-B-5', 'S1-B-6']);
  });

  it('NOT_FOUND on one section of a split chart: that section cannot be shown, the map stays, and it is not asked for again', async () => {
    const r = await rig({ mock: { split: true } });
    r.service.failNext('readChartSection', refuse('NOT_FOUND'));
    r.forget();
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().status).toBe('ready');
    expect(r.state().sections.S1).toBeUndefined();
    expect(r.state().message).toEqual({ key: 'code.NOT_FOUND' });
    r.store.openSection('S1');
    await r.advance(10 * SECOND);
    expect(r.calls('readChartSection')).toHaveLength(1);
    r.store.openSection('S2');
    await r.settle();
    expect(r.state().sections.S2?.id).toBe('S2');
  });

});

describe('a section of a split chart that cannot be read for now', () => {
  /** A rig on a split theatre-50 whose sections answer `refusal` while `down` says so; `reads` has each section read. */
  async function failing(refusal: (id: string) => Record<string, unknown> | 'hang' | undefined, mock: Record<string, unknown> = {}) {
    const reads: { id: string; at: number }[] = [];
    const r = await rig({
      mock: { split: true, ...mock },
      wrap: (inner) =>
        override(inner, {
          readChartSection: async (map, id) => {
            reads.push({ id, at: Date.now() });
            const refused = refusal(id);
            if (refused === 'hang') return new Promise(() => undefined);
            if (refused !== undefined) return refused as never;
            return inner.readChartSection?.(map, id) ?? { ok: false, code: 'NOT_FOUND' };
          },
        }),
    });
    return { r, reads, count: (id: string, from: number, to: number) => reads.filter((read) => read.id === id && read.at >= from && read.at < to).length };
  }

  it.each(['NETWORK', 'SEATING_BUSY', 'INTERNAL_ERROR', 'HOLD_RATE_LIMITED'])('%s: three sends at the open, then one send at a time from the poll, less often each time, up to every 30 seconds', async (code) => {
    const { r, count } = await failing(() => ({ ok: false, code }));
    const t0 = Date.now();
    r.store.openSection('S1');
    await r.advance(60 * SECOND);
    // 3 at the open (0, 0.4 and 1.6 s); then from the poll after 2, 4, 8 and 16 s: 7 or 8 in the first minute, where
    // three sends at every poll of two seconds would be 90.
    const first = count('S1', t0, t0 + 60 * SECOND);
    expect(first).toBeGreaterThanOrEqual(6);
    expect(first).toBeLessThanOrEqual(8);
    expect(count('S1', t0, t0 + 2 * SECOND)).toBe(3);
    await r.advance(120 * SECOND);
    // Every 30 seconds from then on.
    const later = count('S1', t0 + 60 * SECOND, t0 + 180 * SECOND);
    expect(later).toBeGreaterThanOrEqual(3);
    expect(later).toBeLessThanOrEqual(5);
    expect(r.state().sections.S1).toBeUndefined();
  });

  it('a read past its deadline counts as one that got no answer, and backs off the same way', async () => {
    const { r, count } = await failing(() => 'hang');
    const t0 = Date.now();
    r.store.openSection('S1');
    await r.advance(180 * SECOND);
    // Three sends of ten seconds each, then one at a time, never two in flight.
    expect(count('S1', t0, t0 + 180 * SECOND)).toBeLessThanOrEqual(9);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
  });

  it('a retryAfterSec is waited for: no resend before it, and no read from the poll before it either', async () => {
    const { r, reads, count } = await failing(() => ({ ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 25 }));
    const t0 = Date.now();
    r.store.openSection('S1');
    await r.advance(24 * SECOND);
    expect(count('S1', t0, t0 + 24 * SECOND)).toBe(1);
    await r.advance(10 * SECOND);
    expect(reads.filter((read) => read.id === 'S1').length).toBe(2);
    expect((reads[1]?.at ?? 0) - t0).toBeGreaterThanOrEqual(25 * SECOND);
  });

  it('two sections that cannot be read each back off on their own, and a section that is had is read no more', async () => {
    let down = true;
    const { r, count } = await failing(() => (down ? { ok: false, code: 'SEATING_BUSY' } : undefined), { pollSeconds: 10 });
    const t0 = Date.now();
    r.store.openSection('S1');
    r.store.openSection('S2');
    await r.advance(120 * SECOND);
    // Each: 3 at the open, then at the polls after its waits (10, 20, 30, 50, 80 and 110 s): 9 in two minutes, where
    // three sends at every poll of ten seconds would be 39.
    for (const id of ['S1', 'S2']) expect(count(id, t0, t0 + 120 * SECOND)).toBeLessThanOrEqual(9);
    down = false;
    await r.advance(40 * SECOND);
    expect(r.state().sections.S1?.id).toBe('S1');
    expect(r.state().sections.S2?.id).toBe('S2');
    const had = Date.now();
    await r.advance(60 * SECOND);
    expect(count('S1', had, had + 60 * SECOND) + count('S2', had, had + 60 * SECOND)).toBe(0);
  });

  it('what is said of the section ranks below the answer to what the buyer did, and goes once the section is had', async () => {
    let down = true;
    const { r } = await failing((id) => (down && id === 'S1' ? { ok: false, code: 'NETWORK' } : undefined));
    r.service.takeAsOther(['S2-D-3']);
    r.store.openSection('S2');
    await r.settle();
    r.store.openSection('S1');
    await r.advance(2 * SECOND);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    // The buyer taps a taken seat: the refusal is the message, and stays one poll and more later.
    r.store.toggleSeat('S2-D-3');
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    await r.advance(20 * SECOND);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    // The buyer holds a seat: their answer is none, and the section's code shows again, as a document's does.
    r.store.toggleSeat('S2-E-5');
    await r.settle();
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    // The section can be had: once it is, nothing is said of it.
    down = false;
    await r.advance(40 * SECOND);
    expect(r.state().sections.S1?.id).toBe('S1');
    expect(r.state().message).toBeNull();
    // And it goes when the section is closed, or the store is stopped.
    down = true;
    r.store.openSection('S2');
    r.store.closeSection('S1');
    r.store.openSection('S1');
    await r.advance(2 * SECOND);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    r.store.closeSection('S1');
    expect(r.state().message).toBeNull();
    r.store.openSection('S1');
    await r.advance(2 * SECOND);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    r.store.stop();
    expect(r.state().message).toBeNull();
  });
});

describe('NOT_FOUND: unavailable, and a section kept open', () => {
  it('NETWORK on one section of a split chart: the section stays open, is read again by the poll and at once when it is opened again, and is shown once it can be had', async () => {
    let down = true;
    const reads: string[] = [];
    const r = await rig({
      mock: { split: true },
      wrap: (inner) =>
        override(inner, {
          readChartSection: async (map, id) => {
            reads.push(id);
            return down ? { ok: false, code: 'NETWORK' } : (inner.readChartSection?.(map, id) ?? { ok: false, code: 'NOT_FOUND' });
          },
        }),
    });
    r.store.openSection('S1');
    // The three sends of the read.
    await r.advance(1700);
    expect(reads).toEqual(['S1', 'S1', 'S1']);
    expect(r.state().sections.S1).toBeUndefined();
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    // Opened again while it waits: read again at once.
    r.store.openSection('S1');
    await r.advance(1700);
    expect(reads).toHaveLength(6);
    // Then by the poll, by itself, where it can be had now: the first wait after the three sends is two seconds, and
    // the mock's map polls every two seconds.
    down = false;
    await r.advance(4 * SECOND);
    expect(reads.length).toBeGreaterThan(6);
    expect(r.state().sections.S1?.id).toBe('S1');
    // Shown, it is read no more.
    const after = reads.length;
    await r.advance(10 * SECOND);
    expect(reads).toHaveLength(after);
    // A section the buyer closed is not read again.
    down = true;
    r.store.openSection('S2');
    await r.advance(1700);
    r.store.closeSection('S2');
    const closed = reads.length;
    await r.advance(10 * SECOND);
    expect(reads).toHaveLength(closed);
  });

  it.each(WRITES)('NOT_FOUND on %s is no row of the table: the change is undone, its message is shown, and the map stays', async (_name, method, act, held) => {
    const r = await start(held);
    r.service.failNext(method, refuse('NOT_FOUND'));
    act(r);
    await r.advance(30 * SECOND);
    expect(methods(r.holdCalls())).toEqual([method]);
    expect(r.state().status).toBe('ready');
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.NOT_FOUND' });
    expect(ids(r.state().hold)).toEqual(held ? ['S1-B-3', 'S1-B-4'] : []);
  });
});

describe('ORIGIN_REFUSED: stop', () => {
  const stopped = async (r: Rig): Promise<void> => {
    expect(r.state().status).toBe('unavailable');
    expect(r.state().selectable).toBe(false);
    expect(r.state().message).toEqual({ key: 'code.ORIGIN_REFUSED' });
    expect(r.errors).toEqual(['ORIGIN_REFUSED']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    r.forget();
    r.store.toggleSeat('S1-C-5');
    r.store.openSection('S2');
    await r.advance(60 * SECOND);
    expect(r.calls()).toEqual([]);
    expect(r.errors).toEqual(['ORIGIN_REFUSED']);
  };

  it('ORIGIN_REFUSED gives status unavailable, stops the polling and calls onError', async () => {
    const r = await rig();
    r.service.failNext('readAvailability', refuse('ORIGIN_REFUSED'));
    r.forget();
    await r.advance(2000);
    expect(methods(r.calls())).toEqual(['readAvailability']);
    await stopped(r);
    // start() begins again.
    r.store.stop();
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('ready');
    await r.advance(2000);
    expect(r.calls('readAvailability')).toHaveLength(2);
  });

  it.each(['readMap', 'readChart', 'readAvailability'] as const)('on %s at the start', async (method) => {
    const r = await rig({ start: false });
    r.service.failNext(method, refuse('ORIGIN_REFUSED'));
    r.store.start();
    await r.settle();
    await stopped(r);
  });

  it('on the map at a poll, and on a section\'s document', async () => {
    const r = await rig();
    r.service.failNext('readMap', refuse('ORIGIN_REFUSED'));
    await r.advance(6000);
    await stopped(r);

    vi.useRealTimers();
    const section = await rig();
    section.service.failNext('readSectionTaken', refuse('ORIGIN_REFUSED'));
    section.store.openSection('S1');
    await section.settle();
    await stopped(section);
  });

  it.each([false, true])('a new chart on its way when a write is refused ORIGIN_REFUSED reads nothing when it comes (a split chart: %s)', async (split) => {
    const another: { hash?: string } = {};
    const r = await rig({
      mock: { split },
      // Once the map names another chart, that chart is answered a second after it is asked for.
      wrap: (inner: SeatingAdapter) =>
        override(tampering('readMap', (value) => (another.hash === undefined ? value : { ...value, chartHash: another.hash }))(inner), {
          readChart: (map) => (another.hash === undefined ? inner.readChart(map) : inner.readChart(map).then((value) => new Promise((resolve) => setTimeout(() => resolve(value), SECOND)))),
        }),
    });
    r.store.openSection('S1');
    await r.settle();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    // At 6 s the map names another chart, which comes at 7 s; at 6.5 s a release is refused ORIGIN_REFUSED.
    another.hash = 'e'.repeat(64);
    await r.advance(6000);
    expect(r.calls('readChart')).toHaveLength(2);
    await r.advance(500);
    r.service.failNext('releaseHold', refuse('ORIGIN_REFUSED'));
    await r.store.releaseHold();
    expect(r.state().status).toBe('unavailable');
    r.forget();
    await r.advance(60 * SECOND);
    expect(r.calls()).toEqual([]);
    expect(r.state().status).toBe('unavailable');
    expect(r.state().message).toEqual({ key: 'code.ORIGIN_REFUSED' });
    expect(r.errors).toEqual(['ORIGIN_REFUSED']);
  });

  describe('once a code has ended the run, the store sends nothing again by itself', () => {
    /** Ends the run now, by a document: the taken seats of S2 are refused ORIGIN_REFUSED. */
    const endNow = async (r: Rig): Promise<void> => {
      r.service.failNext('readSectionTaken', refuse('ORIGIN_REFUSED'));
      r.store.openSection('S2');
      await r.settle();
      expect(r.state().status).toBe('unavailable');
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
    };
    /** What was sent in the two minutes after now. */
    const sentLater = async (r: Rig): Promise<string[]> => {
      r.forget();
      await r.advance(120 * SECOND);
      return methods(r.calls());
    };
    const later = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));

    it("a section of a split chart whose read waits to be sent again after NETWORK: the resend is not sent", async () => {
      const r = await rig({ mock: { split: true } });
      r.store.openSection('S1');
      await r.settle();
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      // S2's document is NETWORK, and would be asked for again 400 ms later; at 100 ms a release is refused ORIGIN_REFUSED.
      r.service.failNext('readChartSection', refuse('NETWORK'));
      r.store.openSection('S2');
      await r.advance(100);
      expect(r.calls('readChartSection').map((call) => call.args[1])).toEqual(['S1', 'S2']);
      r.service.failNext('releaseHold', refuse('ORIGIN_REFUSED'));
      await r.store.releaseHold();
      expect(r.state().status).toBe('unavailable');
      expect(await sentLater(r)).toEqual([]);
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
    });

    it.each(['NETWORK', 'SEATING_BUSY'])('a write that waits to be sent again after %s is answered ORIGIN_REFUSED without being sent: undone, and said once', async (code) => {
      const r = await rig();
      r.service.failNext('createHold', refuse(code));
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect(r.calls('createHold')).toHaveLength(1);
      await endNow(r);
      expect(await sentLater(r)).toEqual([]);
      expect(r.state().hold).toBeNull();
      expect(r.state().pending).toEqual(NONE);
      expect(r.state().busy).toBe(false);
      expect(r.state().message).toEqual({ key: 'code.ORIGIN_REFUSED' });
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
    });

    it('a release that waits to be sent again after NETWORK is answered ORIGIN_REFUSED without being sent: the hold stays the buyer\'s', async () => {
      const r = await holding(['S1-B-3']);
      r.service.failNext('releaseHold', refuse('NETWORK'));
      const released = r.store.releaseHold();
      await r.settle();
      expect(r.calls('releaseHold')).toHaveLength(1);
      await endNow(r);
      expect(await sentLater(r)).toEqual([]);
      expect(await released).toBe(false);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
    });

    it('a write to be made again after its session was renewed is not made again', async () => {
      const r = await rig({ wrap: (inner: SeatingAdapter) => ({ ...inner, refreshSession: () => later(SECOND, undefined) }) });
      r.service.failNext('createHold', refuse('SESSION_INVALID'));
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      // The session is renewed a second later; the run ends meanwhile.
      await endNow(r);
      expect(await sentLater(r)).toEqual([]);
      expect(r.state().hold).toBeNull();
      expect(r.state().pending).toEqual(NONE);
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
    });

    it('a change that waits after HOLD_RATE_LIMITED is not sent when the wait is over', async () => {
      const r = await holding(['S1-B-3']);
      r.service.failNext('changeHold', refuse('HOLD_RATE_LIMITED', { retryAfterSec: 3 }));
      r.store.toggleSeat('S1-B-4');
      await r.settle();
      expect(r.calls('changeHold')).toHaveLength(1);
      await endNow(r);
      expect(await sentLater(r)).toEqual([]);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    });

    it('a hold whose count reaches zero is not read: it is dropped as the count says', async () => {
      const r = await holding(['S1-B-3'], { mock: { rules: { holdSeconds: 30, maxSeatsPerOrder: 8 } } });
      await endNow(r);
      expect(await sentLater(r)).toEqual([]);
      expect(r.state().hold).toBeNull();
      expect(r.holds[r.holds.length - 1]).toBeNull();
      expect(r.errors).toEqual(['ORIGIN_REFUSED']);
    });

    it('the seats of a hold to resume, looked for section by section, are not looked for in another section', async () => {
      const asked: string[] = [];
      const r = await rig({
        start: false,
        mock: { split: true },
        setup: async (service: MockService) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())).holdId }),
        // Every section is answered a second later with BAD_REQUEST, so the look goes on to the next section.
        wrap: (inner: SeatingAdapter) =>
          override(inner, {
            readChartSection: (_map, sectionId) => {
              asked.push(sectionId);
              return later(SECOND, refuse('BAD_REQUEST'));
            },
          }),
      });
      r.store.start();
      await r.settle();
      await r.settle();
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      // The look began with the hold's own section; at once, while it waits, the run ends.
      expect(asked).toEqual(['S1']);
      await endNow(r);
      expect(asked).toEqual(['S1', 'S2']);
      await sentLater(r);
      expect(asked).toEqual(['S1', 'S2']);
    });
  });

  it.each(WRITES)('on %s: never resent, and the hold there was is still the buyer\'s to release', async (_name, method, act, held) => {
    const r = await start(held, { mock: { latencyMs: 10 } });
    r.service.failNext(method, refuse('ORIGIN_REFUSED'));
    act(r);
    if (method !== 'releaseHold') r.store.toggleSeat('S1-C-9');
    await r.advance(10);
    expect(methods(r.holdCalls())).toEqual([method]);
    expect(ids(r.state().hold)).toEqual(held ? ['S1-B-3', 'S1-B-4'] : []);
    await stopped(r);
    if (held) {
      await Promise.all([r.store.releaseHold(), r.advance(10)]);
      expect(r.state().hold).toBeNull();
    }
  });
});

describe('INTERNAL_ERROR: fault', () => {
  it('INTERNAL_ERROR on a write reverts and calls onError with no resend, and on a read keeps the last document and reads again at the next poll', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.service.failNext('createHold', refuse('INTERNAL_ERROR'));
    r.forget();
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.advance(50);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.INTERNAL_ERROR' });
    expect(r.errors).toEqual(['INTERNAL_ERROR']);
    await r.advance(1000);
    expect(methods(r.holdCalls())).toEqual(['createHold']);

    vi.useRealTimers();
    const read = await rig();
    const free = read.state().free;
    read.service.takeAsOther(['S1-B-5']);
    read.service.failNext('readAvailability', refuse('INTERNAL_ERROR'));
    read.forget();
    await read.advance(2000);
    expect(read.calls('readAvailability')).toHaveLength(1);
    expect(read.state().free).toBe(free);
    expect(read.state().status).toBe('ready');
    expect(read.state().message).toBeNull();
    expect(read.errors).toEqual([]);
    // No sooner than the next poll.
    await read.advance(1999);
    expect(read.calls('readAvailability')).toHaveLength(1);
    await read.advance(1);
    expect(read.calls('readAvailability')).toHaveLength(2);
    expect(read.state().free.S1).toEqual({ A: 29 });
  });

  it.each(WRITES.slice(1))('on %s the hold is kept, onError is called, and nothing is sent again', async (_name, method, act) => {
    const r = await holding(['S1-B-3', 'S1-B-4']);
    const hold = r.state().hold;
    r.service.failNext(method, refuse('INTERNAL_ERROR'));
    act(r);
    await r.advance(30 * SECOND);
    expect(methods(r.holdCalls())).toEqual([method]);
    expect(r.state().hold).toBe(hold);
    expect(r.state().pending).toEqual(NONE);
    expect(r.errors).toEqual(['INTERNAL_ERROR']);
    expect(r.state().message).toEqual({ key: 'code.INTERNAL_ERROR' });
  });

  it('on the map at a poll the map is kept and read again at its next turn', async () => {
    const r = await rig();
    const map = r.state().map;
    r.service.setState('closed');
    r.service.failNext('readMap', refuse('INTERNAL_ERROR'));
    await r.advance(6000);
    expect(r.state().map).toBe(map);
    expect(r.state().selectable).toBe(true);
    await r.advance(6000);
    expect(r.state().map?.state).toBe('closed');
    expect(r.errors).toEqual([]);
  });

  it('on a section\'s document what was known is kept and the section is read again at the next poll', async () => {
    const r = await rig();
    r.store.openSection('S1');
    await r.settle();
    r.service.takeAsOther(['S1-B-5']);
    r.service.failNext('readSectionTaken', refuse('INTERNAL_ERROR'));
    await r.advance(2000);
    expect(r.calls('readSectionTaken')).toHaveLength(2);
    expect(r.state().taken.S1?.size).toBe(0);
    await r.advance(2000);
    expect(r.calls('readSectionTaken')).toHaveLength(3);
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(true);
  });

  it('on a read of the hold the hold is kept, and it is read again at the next poll', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', refuse('HOLD_CHANGED'));
    r.service.failNext('readHold', refuse('INTERNAL_ERROR'));
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.INTERNAL_ERROR' });
    // A read that failed is no error of the host's: onError is for a write.
    expect(r.errors).toEqual([]);
    await r.advance(1999);
    expect(r.calls('readHold')).toHaveLength(1);
    expect(r.state().busy).toBe(true);
    await r.advance(1);
    expect(r.calls('readHold')).toHaveLength(2);
    expect(r.state().busy).toBe(false);
    // The hold is read. The buyer's change was undone, and the message that says so stays until they act.
    expect(r.state().message).toEqual({ key: 'code.INTERNAL_ERROR' });
    await r.advance(10 * SECOND);
    expect(r.calls('readHold')).toHaveLength(2);
    // The change was undone, not kept for later: it is the buyer's to make again.
    expect(r.calls('changeHold')).toHaveLength(1);
  });

  it('BAD_REQUEST on a read of the hold says nothing of the hold: it is kept as it was, the read stays owed, and it is read again at the next poll', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', refuse('HOLD_CHANGED'));
    r.service.failNext('readHold', refuse('BAD_REQUEST'));
    r.store.toggleSeat('S1-B-4');
    await r.advance(1999);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.BAD_REQUEST' });
    expect(r.state().busy).toBe(true);
    // The host is told once of a read that failed with a code that will not pass by itself.
    expect(r.errors).toEqual(['BAD_REQUEST']);
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold', 'readHold']);
    expect(r.errors).toEqual(['BAD_REQUEST']);
    expect(r.state().busy).toBe(false);
  });

  it('at the start it keeps loading', async () => {
    const r = await rig({ start: false });
    r.service.failNext('readChart', refuse('INTERNAL_ERROR'));
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('loading');
    await r.advance(400);
    expect(r.state().status).toBe('ready');
    // The chart could not be had: it is asked for again by a map that is read again.
    expect(r.calls('readMap')).toHaveLength(2);
    expect(r.calls('readChart')).toHaveLength(2);
    expect(r.calls('readAvailability')).toHaveLength(1);
  });
});

describe.each(['HOLD_BUDGET_SPENT', 'SOMETHING_NEW', 'constructor', 'toString', ''])('any other code (%j): unknown', (code) => {
  it('is not in the table', () => {
    expect(actionFor(code)).toBe('unknown');
  });

  it('an unknown code, HOLD_BUDGET_SPENT among them, sets code.unknown, reverts, releases nothing and sends nothing', async () => {
    const r = await holding(['S1-B-3'], { mock: { latencyMs: 50 } });
    const hold = r.state().hold;
    r.service.failNext('changeHold', refuse(code));
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-5');
    await r.advance(50);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    expect(r.state().hold).toBe(hold);
    expect(r.errors).toEqual([]);
    await r.advance(60 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(r.state().status).toBe('ready');
  });

  it.each(WRITES)('on %s: undone, the one general message, and nothing more sent', async (_name, method, act, held) => {
    const r = await start(held);
    r.service.failNext(method, refuse(code));
    act(r);
    await r.advance(60 * SECOND);
    expect(methods(r.holdCalls())).toEqual([method]);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().pending).toEqual(NONE);
    expect(ids(r.state().hold)).toEqual(held ? ['S1-B-3', 'S1-B-4'] : []);
    expect(r.errors).toEqual([]);
  });

  it('on a document at a poll: the last one is kept, the general message is shown once, and it is read at the next poll and no sooner', async () => {
    const r = await rig();
    const free = r.state().free;
    r.service.failNext('readAvailability', refuse(code));
    r.service.failNext('readAvailability', refuse(code));
    r.forget();
    await r.advance(2000);
    expect(r.calls('readAvailability')).toHaveLength(1);
    expect(r.state().free).toBe(free);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    const notified = r.notified();
    await r.advance(1999);
    expect(r.calls('readAvailability')).toHaveLength(1);
    await r.advance(1);
    expect(r.calls('readAvailability')).toHaveLength(2);
    expect(r.notified()).toBe(notified);
    await r.advance(2000);
    expect(r.state().message).toBeNull();
  });

  it.each(['readMap', 'readChart', 'readAvailability'] as const)('on %s at the start: no map is shown, and it does not ask again', async (method) => {
    const r = await rig({ start: false });
    r.service.failNext(method, refuse(code));
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    r.forget();
    await r.advance(60 * SECOND);
    expect(r.calls()).toEqual([]);
    expect(r.errors).toEqual([]);
  });
});

describe('an answer that cannot be read: UNREADABLE, the adapter\'s word, and anything that is no answer at all', () => {
  const answers: [string, unknown][] = [
    ['UNREADABLE', { ok: false, code: 'UNREADABLE' }],
    ['a refusal with no code', { ok: false }],
    ['a refusal whose code is a number', { ok: false, code: 404 }],
    ['nothing', undefined],
    ['null', null],
    ['a text', 'ok'],
    ['an answer that is neither', { value: {} }],
    ['a hold that does not say it is an answer', { value: { holdId: 'h', state: 'active', version: 1, expiresAt: T0S + 600, now: T0S, seats: [{ seatId: 'S1-B-9', section: 'Stalls', row: 'B', seat: '9', category: 'A' }] } }],
    ['a hold that says ok in words', { ok: 'true', value: { holdId: 'h', state: 'active', version: 1, expiresAt: T0S + 600, now: T0S, seats: [] } }],
  ];

  it.each(answers)('%s on a change: undone, the general message, and the hold is read once to learn what became of it', async (_name, answer) => {
    const r = await holding(['S1-B-3'], { wrap: (inner) => override(inner, { changeHold: () => Promise.resolve(answer as never) }) });
    r.store.toggleSeat('S1-B-4');
    await r.advance(30 * SECOND);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().pending).toEqual(NONE);
    expect(methods(r.holdCalls())).toEqual(['readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.errors).toEqual([]);
  });

  it.each(answers)('%s on a new hold: undone, the general message, and nothing more', async (_name, answer) => {
    const r = await rig({ wrap: (inner) => override(inner, { createHold: () => Promise.resolve(answer as never) }) });
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(30 * SECOND);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().pending).toEqual(NONE);
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().hold).toBeNull();
  });

  it.each(answers)('%s on the map at the start: no map is shown', async (_name, answer) => {
    const r = await rig({ wrap: (inner) => override(inner, { readMap: () => Promise.resolve(answer as never) }) });
    expect(r.state().status).toBe('unavailable');
    await r.advance(30 * SECOND);
    expect(r.calls()).toEqual([]);
  });
});

describe('the store checks the type of every field of a refusal it uses', () => {
  const notLists = [['a text', 'S1-B-5'], ['a list with a number', ['S1-B-5', 5]], ['an object', { 0: 'S1-B-5' }], ['null', null]] as const;
  it.each(notLists)('SEAT_NOT_AVAILABLE with seats as %s cannot be read: nothing is marked, the general message', async (_name, seats) => {
    const r = await rig({ wrap: refusing('createHold', { ok: false, code: 'SEAT_NOT_AVAILABLE', seats }) });
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(r.state().taken.S1?.size).toBe(0);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().pending).toEqual(NONE);
    // The seat can be asked for again.
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-5']);
  });

  it.each([['a number', 7], ['a list', ['GA1']], ['null', null]])('SEAT_NOT_AVAILABLE with area as %s cannot be read', async (_name, area) => {
    const r = await rig({ chart: HALL, wrap: refusing('createHold', { ok: false, code: 'SEAT_NOT_AVAILABLE', area }) });
    r.store.requestPlaces('GA1', 2);
    await r.settle();
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().busy).toBe(false);
  });

  const inPayment = { holdId: 'theirs', expiresAt: T0S + 300, now: T0S };
  const badPayment: [string, Record<string, unknown>][] = [
    ['holdId as a number', { ...inPayment, holdId: 7 }],
    ['an empty holdId', { ...inPayment, holdId: '' }],
    ['expiresAt as a text', { ...inPayment, expiresAt: String(T0S + 300) }],
    ['expiresAt that is no number', { ...inPayment, expiresAt: Number.NaN }],
    ['now as a text', { ...inPayment, now: String(T0S) }],
    ['now that is no number', { ...inPayment, now: Number.POSITIVE_INFINITY }],
    ['now as null', { ...inPayment, now: null }],
  ];
  it.each(badPayment)('HOLD_IN_PAYMENT with %s cannot be read: no other hold is offered and no countdown is shown', async (_name, fields) => {
    const r = await rig({ wrap: refusing('createHold', { ok: false, code: 'HOLD_IN_PAYMENT', ...fields }) });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().otherHold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().pending).toEqual(NONE);
  });

  it.each([['holdId', { expiresAt: T0S + 300, now: T0S }], ['expiresAt', { holdId: 'theirs', now: T0S }], ['now', { holdId: 'theirs', expiresAt: T0S + 300 }]])(
    'HOLD_IN_PAYMENT without %s is read, and offers nothing: a countdown is never made up',
    async (_name, fields) => {
      const r = await rig({ wrap: refusing('createHold', { ok: false, code: 'HOLD_IN_PAYMENT', ...fields }) });
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect(r.state().otherHold).toBeNull();
      expect(r.state().message).toEqual({ key: 'code.HOLD_IN_PAYMENT' });
    },
  );

  it.each([['a text', '4'], ['no number', Number.NaN], ['below zero', -1], ['not whole', 2.5], ['null', null]])('HOLD_LIMIT_REACHED with max as %s cannot be read: the limit stays what it was', async (_name, max) => {
    const r = await holding(['S1-B-3'], { wrap: refusing('changeHold', { ok: false, code: 'HOLD_LIMIT_REACHED', max }) });
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().maxSeats).toBe(8);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().pending).toEqual(NONE);
  });

  it.each([['a text', '7'], ['no number', Number.NaN], ['below zero', -1], ['without end', Number.POSITIVE_INFINITY], ['null', null]])(
    'HOLD_RATE_LIMITED with retryAfterSec as %s is as if it named no wait: the store waits pollSeconds, never zero, and sends the change then',
    async (_name, retryAfterSec) => {
      const r = await rig({ wrap: refusing('createHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec }) });
      r.forget();
      r.store.toggleSeat('S1-B-3');
      await r.advance(1999);
      expect(r.state().message).toEqual({ key: 'code.HOLD_RATE_LIMITED', vars: { seconds: 2 } });
      expect(r.state().pending).toEqual({ add: ['S1-B-3'], remove: [] });
      expect(r.state().busy).toBe(true);
      expect(r.holdCalls()).toEqual([]);
      await r.advance(1);
      expect(methods(r.holdCalls())).toEqual(['createHold']);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      expect(r.state().message).toBeNull();
    },
  );

  it('a wait is never longer than an hour, whatever the number', async () => {
    const r = await rig({ wrap: refusing('createHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 1e12 }) });
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(3599 * SECOND);
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().busy).toBe(true);
    await r.advance(SECOND);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
  });

  it('a field that belongs to another code is not read, whatever it holds', async () => {
    const r = await rig({ wrap: refusing('createHold', { ok: false, code: 'BAD_REQUEST', seats: 5, max: 'x', retryAfterSec: {}, holdId: [], now: 'never', area: 1, version: null }) });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().message).toEqual({ key: 'code.BAD_REQUEST' });
    expect(r.errors).toEqual(['BAD_REQUEST']);
  });
});

describe('what was sent is what the adapter interface says', () => {
  it('every write has a key and a signal, and no read is handed either', async () => {
    const seen: [string, unknown[]][] = [];
    const spy = (inner: SeatingAdapter): SeatingAdapter =>
      Object.fromEntries(Object.entries(inner).map(([name, method]) => [name, (...args: unknown[]) => { seen.push([name, args]); return (method as (...all: unknown[]) => unknown)(...args); }])) as unknown as SeatingAdapter;
    const r = await rig({ wrap: spy });
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    await r.store.releaseHold();
    for (const [name, args] of seen) {
      const options = args[args.length - 1] as { idempotencyKey?: unknown; signal?: unknown };
      if (['createHold', 'changeHold', 'releaseHold'].includes(name)) {
        expect(typeof options.idempotencyKey).toBe('string');
        expect(options.signal).toBeInstanceOf(AbortSignal);
        expect(Object.keys(options).sort()).toEqual(['idempotencyKey', 'signal']);
      }
    }
    expect(seen.filter(([name]) => name === 'readMap').every(([, args]) => args.length === 0)).toBe(true);
    expect(seen.filter(([name]) => name === 'readAvailability').every(([, args]) => args.length === 0)).toBe(true);
    expect(seen.filter(([name]) => name === 'readSectionTaken').every(([, args]) => args.length === 1)).toBe(true);
    expect(seen.filter(([name]) => name === 'readChart').every(([, args]) => args.length === 1 && copy(args[0]) !== undefined)).toBe(true);
    expect(seen.map(([name]) => name).filter((name) => ['createHold', 'changeHold', 'releaseHold'].includes(name))).toEqual(['createHold', 'changeHold', 'changeHold', 'releaseHold']);
  });
});
