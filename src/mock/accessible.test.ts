// The mock and accessible seats: the rule of the event in the map document,
// a request for the best seats that asks for wheelchair spaces, and the rule
// that a companion seat is held only with a wheelchair space of its row or
// table. `best-available.test.ts` has how the seats are chosen.

import { describe, expect, it } from 'vitest';
import type { Chart } from '../format/index';
import type { AdapterResult, ChangeHoldRequest, CreateHoldRequest, Hold, SeatingAdapter } from '../picker/adapter';
import { MIXED, T0, THEATRE, flagged, fresh, ok } from '../picker/rig.test';
import { createMockService, type MockOptions, type MockService } from './index';

// theatre-50 as the sample has it: S1-A-1 is a wheelchair space and S1-A-2 its companion, in row A of S1.
// TWO adds a second row of accessible seats: S1-B-4 and S1-B-6 are wheelchair spaces, S1-B-5 a companion seat.
const TWO = flagged(THEATRE, { 'S1-B-4': ['wheelchair'], 'S1-B-5': ['companion'], 'S1-B-6': ['wheelchair'] });
// BOTH_FLAGS has no flagged seat in row A; S1-C-1 and S1-C-2 have both flags, and S1-C-4 is a companion seat whose
// only wheelchair spaces they are.
const BOTH_FLAGS = flagged(THEATRE, { 'S1-A-1': [], 'S1-A-2': [], 'S1-C-1': ['wheelchair', 'companion'], 'S1-C-2': ['wheelchair', 'companion'], 'S1-C-4': ['companion'] });
// mixed-floor with a wheelchair space and its companion at the table T2, of category B.
const TABLES = flagged(MIXED, { 'T2-3': ['wheelchair'], 'T2-4': ['companion'] });

const RESERVED = { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'reserved' } as const;
const RELEASED = { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'released' } as const;

interface Rig {
  service: MockService;
  one: SeatingAdapter;
  two: SeatingAdapter;
}

/** A service whose documents are built at every read, and the adapters of two buyers. */
function rig(chart: Chart = THEATRE, options: Partial<MockOptions> = {}): Rig {
  const service = createMockService({ chart, now: () => T0, lifetimesMs: { map: 0, availability: 0, section: 0 }, ...options });
  return { service, one: service.adapter('buyer-1'), two: service.adapter('buyer-2') };
}

const seatIds = (hold: Hold | null): string[] => (hold === null ? [] : hold.seats.map((seat) => seat.seatId));
const seats = (...ids: string[]): CreateHoldRequest => ({ seats: ids });
const best = (category: string, quantity: number, accessible?: unknown): CreateHoldRequest =>
  ({ bestAvailable: accessible === undefined ? { category, quantity } : { category, quantity, accessible } }) as CreateHoldRequest;
const add = (version: number, what: CreateHoldRequest): ChangeHoldRequest => ({ version, add: what });
const remove = (version: number, ...ids: string[]): ChangeHoldRequest => ({ version, remove: { seats: ids } });
/** The refusal of a companion seat without its wheelchair space: the code, and the seats, and nothing else. */
const alone = (...ids: string[]): AdapterResult<Hold> => ({ ok: false, code: 'COMPANION_NEEDS_WHEELCHAIR', seats: ids });
const current = async (adapter: SeatingAdapter): Promise<Hold | null> => ok(await (adapter.readCurrentHold as NonNullable<SeatingAdapter['readCurrentHold']>)());

describe('the rule of the event in the map document', () => {
  it('the map carries rules.accessibleSeats when the service was given it, and leaves it out when it was not', async () => {
    expect(ok(await rig(THEATRE, { rules: RESERVED }).one.readMap()).rules).toStrictEqual({ holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'reserved' });
    expect(ok(await rig(THEATRE, { rules: RELEASED }).one.readMap()).rules).toStrictEqual({ holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'released' });
    const absent = ok(await rig().one.readMap()).rules;
    expect(absent).toStrictEqual({ holdSeconds: 600, maxSeatsPerOrder: 8 });
    expect(Object.keys(absent)).toStrictEqual(['holdSeconds', 'maxSeatsPerOrder']);
    expect(Object.keys(ok(await rig(THEATRE, { rules: { holdSeconds: 300, maxSeatsPerOrder: 4 } }).one.readMap()).rules)).toStrictEqual(['holdSeconds', 'maxSeatsPerOrder']);
  });

  it('a value that is neither reserved nor released throws when the service is made', () => {
    const made = (accessibleSeats: unknown) => () => rig(THEATRE, { rules: { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats } as MockOptions['rules'] });
    for (const value of ['open', '', 'Released', true, 1, null]) expect(made(value), String(value)).toThrow(RangeError);
    expect(made('reserved')).not.toThrow();
    expect(made('released')).not.toThrow();
    expect(made(undefined)).not.toThrow();
  });

  it('setAccessibleSeats changes the rule: the map shows it when it is next built, and the rule is kept from then on', async () => {
    const { service, one } = rig();
    service.setAccessibleSeats('released');
    expect(ok(await one.readMap()).rules.accessibleSeats).toBe('released');
    expect(ok(await one.createHold(seats('S1-A-2'), fresh())).seats.map((seat) => seat.seatId)).toStrictEqual(['S1-A-2']);
    service.setAccessibleSeats('reserved');
    expect(ok(await one.readMap()).rules).toStrictEqual({ holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'reserved' });
    expect(await one.createHold(seats('S1-A-2'), fresh())).toStrictEqual(alone('S1-A-2'));
    for (const value of ['open', '', undefined, null, true]) {
      expect(() => service.setAccessibleSeats(value as 'reserved'), String(value)).toThrow(TypeError);
    }
    expect(ok(await one.readMap()).rules.accessibleSeats).toBe('reserved');
  });

  it('a map that is served stale shows the rule it was built with, while the service keeps the new one', async () => {
    let clock = T0;
    const service = createMockService({ chart: THEATRE, now: () => clock, lifetimesMs: { map: 5000, availability: 0, section: 0 } });
    const one = service.adapter('buyer-1');
    expect(ok(await one.readMap()).rules.accessibleSeats).toBeUndefined();
    service.setAccessibleSeats('released');
    clock += 4999;
    expect(ok(await one.readMap()).rules.accessibleSeats).toBeUndefined();
    expect(seatIds(ok(await one.createHold(seats('S1-A-2'), fresh())))).toStrictEqual(['S1-A-2']);
    clock += 1;
    expect(ok(await one.readMap()).rules.accessibleSeats).toBe('released');
  });
});

describe('a request for the best seats and the flagged seats', () => {
  it.each([['left out', undefined], ['reserved', RESERVED]])('with the rule %s and no accessible, it is never given a flagged seat', async (_name, rules) => {
    const theatre = rig(THEATRE, rules === undefined ? {} : { rules });
    expect(seatIds(ok(await theatre.one.createHold(best('A', 2), fresh())))).toStrictEqual(['S1-A-3', 'S1-A-4']);
    // Row 1 of P has eight seats: a wheelchair space, its companion, five more of P and one of A. Six of P are not to be had.
    const mixed = rig(MIXED, rules === undefined ? {} : { rules });
    expect(seatIds(ok(await mixed.one.createHold(best('P', 2), fresh())))).toStrictEqual(['S1-1-3', 'S1-1-4']);
    expect(await mixed.two.createHold(best('P', 6), fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: [] });
    // Asked for by their ids, the space and its companion may be held.
    expect(seatIds(ok(await mixed.two.createHold(seats('S1-1-1', 'S1-1-2'), fresh())))).toStrictEqual(['S1-1-1', 'S1-1-2']);
  });

  it('with the rule released and no accessible, flagged seats are chosen like any seat', async () => {
    const theatre = rig(THEATRE, { rules: RELEASED });
    expect(seatIds(ok(await theatre.one.createHold(best('A', 2), fresh())))).toStrictEqual(['S1-A-1', 'S1-A-2']);
    const mixed = rig(MIXED, { rules: RELEASED });
    expect(seatIds(ok(await mixed.one.createHold(best('P', 7), fresh())))).toStrictEqual(['S1-1-1', 'S1-1-2', 'S1-1-3', 'S1-1-4', 'S1-1-5', 'S1-1-6', 'S1-1-7']);
    // The rule is read when the request arrives: reserved again, the next request is given no flagged seat.
    const later = rig();
    later.service.setAccessibleSeats('released');
    later.service.setAccessibleSeats('reserved');
    expect(seatIds(ok(await later.one.createHold(best('A', 2), fresh())))).toStrictEqual(['S1-A-3', 'S1-A-4']);
  });

  it('accessible with one wheelchair space: the space; with two seats its companion too; with three the nearest other seat', async () => {
    expect(seatIds(ok(await rig().one.createHold(best('A', 1, { wheelchair: 1 }), fresh())))).toStrictEqual(['S1-A-1']);
    expect(seatIds(ok(await rig().one.createHold(best('A', 2, { wheelchair: 1 }), fresh())))).toStrictEqual(['S1-A-1', 'S1-A-2']);
    expect(seatIds(ok(await rig().one.createHold(best('A', 3, { wheelchair: 1 }), fresh())))).toStrictEqual(['S1-A-1', 'S1-A-2', 'S1-A-3']);
  });

  it('accessible with two wheelchair spaces: a row that has two, and SEAT_NOT_AVAILABLE on a chart where no row has', async () => {
    expect(seatIds(ok(await rig(TWO).one.createHold(best('A', 3, { wheelchair: 2 }), fresh())))).toStrictEqual(['S1-B-4', 'S1-B-5', 'S1-B-6']);
    const theatre = rig();
    expect(await theatre.one.createHold(best('A', 2, { wheelchair: 2 }), fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: [] });
    expect(await current(theatre.one)).toBeNull();
  });

  it('accessible at a table', async () => {
    expect(seatIds(ok(await rig(TABLES).one.createHold(best('B', 2, { wheelchair: 1 }), fresh())))).toStrictEqual(['T2-3', 'T2-4']);
    expect(seatIds(ok(await rig(TABLES).one.createHold(best('B', 3, { wheelchair: 1 }), fresh())))).toStrictEqual(['T2-2', 'T2-3', 'T2-4']);
  });

  it('accessible when the companion seat is taken: the nearest other seat of the row; when the space is taken: nothing', async () => {
    const { service, one, two } = rig();
    service.takeAsOther(['S1-A-2']);
    expect(seatIds(ok(await one.createHold(best('A', 2, { wheelchair: 1 }), fresh())))).toStrictEqual(['S1-A-1', 'S1-A-3']);
    // The space is this buyer's now, and the chart has no other.
    expect(await two.createHold(best('A', 1, { wheelchair: 1 }), fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: [] });
  });

  it('accessible is honoured under released too', async () => {
    expect(seatIds(ok(await rig(THEATRE, { rules: RELEASED }).one.createHold(best('A', 2, { wheelchair: 1 }), fresh())))).toStrictEqual(['S1-A-1', 'S1-A-2']);
    expect(seatIds(ok(await rig(TWO, { rules: RELEASED }).one.createHold(best('A', 3, { wheelchair: 2 }), fresh())))).toStrictEqual(['S1-B-4', 'S1-B-5', 'S1-B-6']);
  });

  it('accessible on an add: the seats are added to the hold, and the seats the hold has are not chosen again', async () => {
    const { one } = rig();
    const hold = ok(await one.createHold(seats('S1-A-3'), fresh()));
    const grown = ok(await one.changeHold(hold.holdId, add(0, best('A', 3, { wheelchair: 1 })), fresh()));
    expect(seatIds(grown)).toStrictEqual(['S1-A-1', 'S1-A-2', 'S1-A-3', 'S1-A-4']);
    expect(grown.version).toBe(1);
  });

  it('a seat with both flags is a wheelchair space for a request that asks for one, alone too, under either rule', async () => {
    for (const rules of [RESERVED, RELEASED]) {
      expect(seatIds(ok(await rig(BOTH_FLAGS, { rules }).one.createHold(best('A', 1, { wheelchair: 1 }), fresh())))).toStrictEqual(['S1-C-1']);
      expect(seatIds(ok(await rig(BOTH_FLAGS, { rules }).one.createHold(best('A', 2, { wheelchair: 2 }), fresh())))).toStrictEqual(['S1-C-1', 'S1-C-2']);
      // With one space and a second seat: the companion seat, and not the other seat with both flags.
      expect(seatIds(ok(await rig(BOTH_FLAGS, { rules }).one.createHold(best('A', 2, { wheelchair: 1 }), fresh())))).toStrictEqual(['S1-C-1', 'S1-C-4']);
    }
    // Without accessible it is given to nobody while reserved: the best seat of the row is the first with no flag.
    const { service, one } = rig(BOTH_FLAGS);
    service.takeAsOther([...Array.from({ length: 10 }, (_, i) => `S1-A-${i + 1}`), ...Array.from({ length: 10 }, (_, i) => `S1-B-${i + 1}`)]);
    expect(seatIds(ok(await one.createHold(best('A', 1), fresh())))).toStrictEqual(['S1-C-3']);
  });

  const malformed: [string, unknown][] = [
    ['no wheelchair spaces', { wheelchair: 0 }],
    ['fewer than none', { wheelchair: -1 }],
    ['a number that is not whole', { wheelchair: 1.5 }],
    ['more than the quantity', { wheelchair: 3 }],
    ['a text', { wheelchair: '1' }],
    ['true', { wheelchair: true }],
    ['null for the number', { wheelchair: null }],
    ['nothing in it', {}],
    ['another key beside the number', { wheelchair: 1, companion: 1 }],
    ['another key alone', { companion: 1 }],
    ['a number in place of the object', 1],
    ['a list', [1]],
    ['null', null],
  ];
  it.each(malformed)('accessible with %s is BAD_REQUEST, on a new hold and on an add, and nothing is written', async (_name, accessible) => {
    for (const rules of [RESERVED, RELEASED]) {
      const { one, two } = rig(THEATRE, { rules });
      expect(await one.createHold(best('A', 2, accessible), fresh())).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
      expect(await current(one)).toBeNull();
      const hold = ok(await one.createHold(seats('S1-B-1'), fresh()));
      expect(await one.changeHold(hold.holdId, add(0, best('A', 2, accessible)), fresh())).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
      expect(await current(one)).toStrictEqual(hold);
      // The space and its companion are as free as they were.
      expect(seatIds(ok(await two.createHold(seats('S1-A-1', 'S1-A-2'), fresh())))).toStrictEqual(['S1-A-1', 'S1-A-2']);
    }
  });

  it('a key that is none of a request for the best seats is BAD_REQUEST with accessible as without', async () => {
    const { one } = rig();
    const request = { bestAvailable: { category: 'A', quantity: 2, accessible: { wheelchair: 1 }, companion: 1 } } as unknown as CreateHoldRequest;
    expect(await one.createHold(request, fresh())).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
    const beside = { bestAvailable: { category: 'A', quantity: 2 }, accessible: { wheelchair: 1 } } as unknown as CreateHoldRequest;
    expect(await one.createHold(beside, fresh())).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
    const withSeats = { seats: ['S1-A-1'], accessible: { wheelchair: 1 } } as unknown as CreateHoldRequest;
    expect(await one.createHold(withSeats, fresh())).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
    expect(await current(one)).toBeNull();
  });
});

describe('a companion seat is held only with a wheelchair space of its row or table', () => {
  it('a new hold of a companion seat alone is refused with the seat, nothing is written, and the seat is as free as it was', async () => {
    const { one, two } = rig();
    expect(await one.createHold(seats('S1-A-2'), fresh())).toStrictEqual(alone('S1-A-2'));
    expect(await one.createHold(seats('S1-A-2', 'S1-A-3', 'S1-B-1'), fresh())).toStrictEqual(alone('S1-A-2'));
    expect(await current(one)).toBeNull();
    expect(ok(await one.readSectionTaken('S1')).taken).toStrictEqual([]);
    expect(seatIds(ok(await two.createHold(seats('S1-A-1', 'S1-A-2'), fresh())))).toStrictEqual(['S1-A-1', 'S1-A-2']);
  });

  it('with its wheelchair space it is held, in whichever order the two are named', async () => {
    expect(seatIds(ok(await rig().one.createHold(seats('S1-A-2', 'S1-A-1'), fresh())))).toStrictEqual(['S1-A-1', 'S1-A-2']);
    expect(seatIds(ok(await rig(TWO).one.createHold(seats('S1-B-5', 'S1-B-6'), fresh())))).toStrictEqual(['S1-B-5', 'S1-B-6']);
    expect(seatIds(ok(await rig(TABLES).one.createHold(seats('T2-4', 'T2-3'), fresh())))).toStrictEqual(['T2-3', 'T2-4']);
    // A wheelchair space is held alone like any seat.
    expect(seatIds(ok(await rig().one.createHold(seats('S1-A-1'), fresh())))).toStrictEqual(['S1-A-1']);
  });

  it('a wheelchair space of another row, or of a row where the companion sits at a table, does not count', async () => {
    const { one } = rig(TWO);
    expect(await one.createHold(seats('S1-A-2', 'S1-B-4'), fresh())).toStrictEqual(alone('S1-A-2'));
    expect(await one.createHold(seats('S1-B-5', 'S1-A-1'), fresh())).toStrictEqual(alone('S1-B-5'));
    expect(await current(one)).toBeNull();
    const tables = rig(TABLES);
    expect(await tables.one.createHold(seats('T2-4', 'S1-1-1'), fresh())).toStrictEqual(alone('T2-4'));
    expect(await tables.one.createHold(seats('S1-1-2', 'T2-3'), fresh())).toStrictEqual(alone('S1-1-2'));
  });

  it('the refusal names one companion seat that would be left without one, the first in the order of the chart, in a list of one', async () => {
    const { one } = rig(TWO);
    expect(await one.createHold(seats('S1-B-5', 'S1-C-1', 'S1-A-2'), fresh())).toStrictEqual(alone('S1-A-2'));
    // One of the two has its space: only the other is named.
    expect(await one.createHold(seats('S1-B-5', 'S1-A-2', 'S1-A-1'), fresh())).toStrictEqual(alone('S1-B-5'));
  });

  it('a refused new hold leaves the hold it would have replaced as it was', async () => {
    const { one } = rig();
    const hold = ok(await one.createHold(seats('S1-B-1', 'S1-B-2'), fresh()));
    expect(await one.createHold(seats('S1-A-2'), fresh())).toStrictEqual(alone('S1-A-2'));
    expect(await current(one)).toStrictEqual(hold);
  });

  it('an add of a companion seat is refused while the hold has no wheelchair space of its row, and the hold is as it was', async () => {
    const { one, two } = rig(TWO);
    const hold = ok(await one.createHold(seats('S1-B-1', 'S1-B-4'), fresh()));
    expect(await one.changeHold(hold.holdId, add(0, seats('S1-A-2')), fresh())).toStrictEqual(alone('S1-A-2'));
    expect(await one.changeHold(hold.holdId, add(0, seats('S1-A-3', 'S1-A-2')), fresh())).toStrictEqual(alone('S1-A-2'));
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(hold);
    expect(seatIds(ok(await two.createHold(seats('S1-A-3'), fresh())))).toStrictEqual(['S1-A-3']);
    // With the space of its own row in the same request, and with a space the hold has already.
    const withSpace = ok(await one.changeHold(hold.holdId, add(0, seats('S1-A-2', 'S1-A-1')), fresh()));
    expect(seatIds(withSpace)).toStrictEqual(['S1-A-1', 'S1-A-2', 'S1-B-1', 'S1-B-4']);
    const beside = ok(await one.changeHold(hold.holdId, add(1, seats('S1-B-5')), fresh()));
    expect(seatIds(beside)).toStrictEqual(['S1-A-1', 'S1-A-2', 'S1-B-1', 'S1-B-4', 'S1-B-5']);
    expect(beside.version).toBe(2);
  });

  it('a remove of the wheelchair space that would leave its companion in the hold is refused, and the hold is as it was', async () => {
    const { one, two } = rig();
    const hold = ok(await one.createHold(seats('S1-A-1', 'S1-A-2', 'S1-B-1'), fresh()));
    expect(await one.changeHold(hold.holdId, remove(0, 'S1-A-1'), fresh())).toStrictEqual(alone('S1-A-2'));
    expect(await one.changeHold(hold.holdId, remove(0, 'S1-B-1', 'S1-A-1'), fresh())).toStrictEqual(alone('S1-A-2'));
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(hold);
    // The space is still this buyer's.
    expect(await two.createHold(seats('S1-A-1'), fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: ['S1-A-1'] });
  });

  it('a remove of both in one request is allowed, and so is a remove of the companion seat alone', async () => {
    const { one } = rig();
    const hold = ok(await one.createHold(seats('S1-A-1', 'S1-A-2', 'S1-B-1'), fresh()));
    const both = ok(await one.changeHold(hold.holdId, remove(0, 'S1-A-1', 'S1-A-2'), fresh()));
    expect(seatIds(both)).toStrictEqual(['S1-B-1']);
    expect(both.version).toBe(1);
    const other = rig();
    const second = ok(await other.one.createHold(seats('S1-A-1', 'S1-A-2'), fresh()));
    expect(seatIds(ok(await other.one.changeHold(second.holdId, remove(0, 'S1-A-2'), fresh())))).toStrictEqual(['S1-A-1']);
  });

  it('with two wheelchair spaces of the row in the hold, one may go and the companion stays with the other; the last may not', async () => {
    const { one } = rig(TWO);
    const hold = ok(await one.createHold(seats('S1-B-4', 'S1-B-5', 'S1-B-6'), fresh()));
    const fewer = ok(await one.changeHold(hold.holdId, remove(0, 'S1-B-4'), fresh()));
    expect(seatIds(fewer)).toStrictEqual(['S1-B-5', 'S1-B-6']);
    expect(await one.changeHold(hold.holdId, remove(1, 'S1-B-6'), fresh())).toStrictEqual(alone('S1-B-5'));
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(fewer);
  });

  it('a seat with both flags is a wheelchair space: it is held alone, with any seat, and one of two may go', async () => {
    const { one } = rig(BOTH_FLAGS);
    expect(seatIds(ok(await one.createHold(seats('S1-C-1'), fresh())))).toStrictEqual(['S1-C-1']);
    const hold = ok(await one.createHold(seats('S1-C-1', 'S1-C-2', 'S1-C-5'), fresh()));
    expect(seatIds(hold)).toStrictEqual(['S1-C-1', 'S1-C-2', 'S1-C-5']);
    expect(seatIds(ok(await one.changeHold(hold.holdId, remove(0, 'S1-C-2'), fresh())))).toStrictEqual(['S1-C-1', 'S1-C-5']);
    expect(seatIds(ok(await one.changeHold(hold.holdId, remove(1, 'S1-C-5'), fresh())))).toStrictEqual(['S1-C-1']);
    expect(seatIds(ok(await one.changeHold(hold.holdId, add(2, seats('S1-C-2')), fresh())))).toStrictEqual(['S1-C-1', 'S1-C-2']);
  });

  it('and it is a wheelchair space for a companion seat of its row: the two are held together, and it is not taken from beside that seat', async () => {
    const { one, two } = rig(BOTH_FLAGS);
    // The companion seat alone is refused; with a seat that has both flags, in the request or in the hold, it is held.
    expect(await one.createHold(seats('S1-C-4'), fresh())).toStrictEqual(alone('S1-C-4'));
    expect(seatIds(ok(await two.createHold(seats('S1-C-9'), fresh())))).toStrictEqual(['S1-C-9']);
    const hold = ok(await one.createHold(seats('S1-C-4', 'S1-C-1', 'S1-B-1'), fresh()));
    expect(seatIds(hold)).toStrictEqual(['S1-B-1', 'S1-C-1', 'S1-C-4']);
    // Removing the seat with both flags would leave the companion seat alone: refused, with that seat named.
    expect(await one.changeHold(hold.holdId, remove(0, 'S1-C-1'), fresh())).toStrictEqual(alone('S1-C-4'));
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(hold);
    // With the other one in the hold too, either may go; the last may not.
    const both = ok(await one.changeHold(hold.holdId, add(0, seats('S1-C-2')), fresh()));
    const fewer = ok(await one.changeHold(hold.holdId, remove(both.version, 'S1-C-1'), fresh()));
    expect(seatIds(fewer)).toStrictEqual(['S1-B-1', 'S1-C-2', 'S1-C-4']);
    expect(await one.changeHold(hold.holdId, remove(fewer.version, 'S1-C-2'), fresh())).toStrictEqual(alone('S1-C-4'));
    expect(seatIds(ok(await one.changeHold(hold.holdId, remove(fewer.version, 'S1-C-2', 'S1-C-4'), fresh())))).toStrictEqual(['S1-B-1']);
  });

  it('under released the rule is not kept: a companion seat is held alone, and its wheelchair space is removed from beside it', async () => {
    const { one } = rig(THEATRE, { rules: RELEASED });
    const hold = ok(await one.createHold(seats('S1-A-2'), fresh()));
    expect(seatIds(hold)).toStrictEqual(['S1-A-2']);
    const grown = ok(await one.changeHold(hold.holdId, add(0, seats('S1-A-1')), fresh()));
    expect(seatIds(ok(await one.changeHold(hold.holdId, remove(grown.version, 'S1-A-1'), fresh())))).toStrictEqual(['S1-A-2']);
    const bothFlags = rig(BOTH_FLAGS, { rules: RELEASED });
    expect(seatIds(ok(await bothFlags.one.createHold(seats('S1-C-4'), fresh())))).toStrictEqual(['S1-C-4']);
  });

  it('a hold that breaks the rule already, made while released, can be changed in every way that leaves no further companion seat alone', async () => {
    const { service, one } = rig(TWO, { rules: RELEASED });
    const hold = ok(await one.createHold(seats('S1-A-2', 'S1-B-1', 'S1-B-2'), fresh()));
    service.setAccessibleSeats('reserved');
    // S1-A-2 is alone already. Another seat goes, and another comes: neither leaves a companion seat alone that was not.
    expect(seatIds(ok(await one.changeHold(hold.holdId, remove(0, 'S1-B-1'), fresh())))).toStrictEqual(['S1-A-2', 'S1-B-2']);
    expect(seatIds(ok(await one.changeHold(hold.holdId, add(1, seats('S1-B-3')), fresh())))).toStrictEqual(['S1-A-2', 'S1-B-2', 'S1-B-3']);
    // A second companion seat without its space is refused, and the refusal names that one only.
    expect(await one.changeHold(hold.holdId, add(2, seats('S1-B-5')), fresh())).toStrictEqual(alone('S1-B-5'));
    // The space comes: the hold keeps the rule, and from then on the space cannot be taken from beside the seat.
    expect(seatIds(ok(await one.changeHold(hold.holdId, add(2, seats('S1-A-1')), fresh())))).toStrictEqual(['S1-A-1', 'S1-A-2', 'S1-B-2', 'S1-B-3']);
    expect(await one.changeHold(hold.holdId, remove(3, 'S1-A-1'), fresh())).toStrictEqual(alone('S1-A-2'));
    // And the companion seat that was alone may always go.
    expect(seatIds(ok(await one.changeHold(hold.holdId, remove(3, 'S1-A-2'), fresh())))).toStrictEqual(['S1-A-1', 'S1-B-2', 'S1-B-3']);
  });

  it('places are added and removed whatever the seats of the hold are', async () => {
    const { service, one } = rig(TABLES, { rules: RELEASED });
    const hold = ok(await one.createHold(seats('T2-4'), fresh()));
    service.setAccessibleSeats('reserved');
    const withPlaces = ok(await one.changeHold(hold.holdId, add(0, { places: { areaId: 'GA1', quantity: 2 } }), fresh()));
    expect(withPlaces.places?.[0]?.quantity).toBe(2);
    const fewer = ok(await one.changeHold(hold.holdId, { version: 1, remove: { places: { areaId: 'GA1', quantity: 1 } } }, fresh()));
    expect(fewer.places?.[0]?.quantity).toBe(1);
    expect(seatIds(fewer)).toStrictEqual(['T2-4']);
  });
});

describe('where the companion rule stands among the refusals', () => {
  it('on a new hold: after BAD_REQUEST, NOT_ON_SALE, HOLD_IN_PAYMENT and HOLD_LIMIT_REACHED, and before SEAT_NOT_AVAILABLE', async () => {
    const { service, one, two } = rig(THEATRE, { buyerLimit: 2 });
    expect(await one.createHold(seats('S1-A-2', 'nowhere'), fresh())).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
    expect(await one.createHold(seats('S1-A-2', 'S1-A-2'), fresh())).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
    expect(await one.createHold(seats('S1-A-2', 'S1-B-1', 'S1-B-2'), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 2 });
    service.setState('paused_holds');
    expect(await one.createHold(seats('S1-A-2'), fresh())).toStrictEqual({ ok: false, code: 'NOT_ON_SALE' });
    service.setState('on_sale');
    // The companion seat is another buyer's, and so is a seat asked for with it: the rule is said first, because it
    // is of the request and the hold alone, and needs no look at what is free.
    ok(await two.createHold(seats('S1-A-1', 'S1-A-2'), fresh()));
    expect(await one.createHold(seats('S1-A-2'), fresh())).toStrictEqual(alone('S1-A-2'));
    // Where the request keeps the rule, the taken seat is what is said.
    expect(await one.createHold(seats('S1-A-1', 'S1-A-2'), fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: ['S1-A-1'] });
    const locked = ok(await one.createHold(seats('S1-B-1'), fresh()));
    service.lock(locked.holdId);
    expect(await one.createHold(seats('S1-A-2'), fresh())).toMatchObject({ ok: false, code: 'HOLD_IN_PAYMENT', holdId: locked.holdId });
  });

  it('on a change: after everything that is of the hold and its version, and after BAD_REQUEST', async () => {
    const { service, one, two } = rig();
    const hold = ok(await one.createHold(seats('S1-A-1', 'S1-A-2', 'S1-B-1'), fresh()));
    expect(await one.changeHold(hold.holdId, remove(4, 'S1-A-1'), fresh())).toStrictEqual({ ok: false, code: 'HOLD_CHANGED', version: 0 });
    expect(await two.changeHold(hold.holdId, remove(0, 'S1-A-1'), fresh())).toStrictEqual({ ok: false, code: 'HOLD_NOT_YOURS' });
    // A remove of a seat the hold has not, with the wheelchair space: the request is malformed, and that is said.
    expect(await one.changeHold(hold.holdId, remove(0, 'S1-A-1', 'S1-C-1'), fresh())).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
    // An add of a seat the hold has, with a companion seat that would be alone were it not there: BAD_REQUEST too.
    const second = ok(await two.createHold(seats('S1-C-1'), fresh()));
    expect(await two.changeHold(second.holdId, add(0, seats('S1-C-1', 'S1-A-2')), fresh())).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
    service.setState('closed');
    expect(await two.changeHold(second.holdId, add(0, seats('S1-A-2')), fresh())).toStrictEqual({ ok: false, code: 'NOT_ON_SALE' });
    // A remove is answered in every state of the map, and the rule holds for it in every state.
    expect(await one.changeHold(hold.holdId, remove(0, 'S1-A-1'), fresh())).toStrictEqual(alone('S1-A-2'));
    service.setState('on_sale');
    service.lock(hold.holdId);
    expect(await one.changeHold(hold.holdId, remove(0, 'S1-A-1'), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LOCKED' });
  });

  it('on an add: after HOLD_LIMIT_REACHED and before SEAT_NOT_AVAILABLE', async () => {
    const { one, two } = rig(THEATRE, { buyerLimit: 2 });
    const hold = ok(await one.createHold(seats('S1-B-1'), fresh()));
    expect(await one.changeHold(hold.holdId, add(0, seats('S1-A-2', 'S1-B-2')), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 2 });
    ok(await two.createHold(seats('S1-A-1', 'S1-A-2'), fresh()));
    expect(await one.changeHold(hold.holdId, add(0, seats('S1-A-2')), fresh())).toStrictEqual(alone('S1-A-2'));
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(hold);
  });

  it('a refusal kept under an idempotency key is the companion refusal again', async () => {
    const { one } = rig(THEATRE, { honourIdempotencyKey: true });
    const options = fresh();
    expect(await one.createHold(seats('S1-A-2'), options)).toStrictEqual(alone('S1-A-2'));
    expect(await one.createHold(seats('S1-A-1', 'S1-A-2'), options)).toStrictEqual(alone('S1-A-2'));
  });

  it('every answer is frozen, the list of seats of the refusal too', async () => {
    const refused = await rig().one.createHold(seats('S1-A-2'), fresh());
    expect(Object.isFrozen(refused)).toBe(true);
    expect(refused.ok === false && Object.isFrozen(refused.seats)).toBe(true);
  });
});
