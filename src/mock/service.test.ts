import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentText, parseChartBytes, splitChart, type Chart } from '../format/index';
import type { AdapterResult, CallOptions, ChangeHoldRequest, CreateHoldRequest, Hold, MapDocument, MapState, SeatingAdapter, SectionTakenDocument } from '../picker/adapter';
import { createMockService, type MockOptions, type MockService } from './index';

const SPEC = new URL('../../spec/v1/', import.meta.url);

/** A chart of the format, read from its bytes as a reader reads a chart. */
function sample(path: string): Chart {
  const read = parseChartBytes(readFileSync(new URL(path, SPEC)));
  if (read.chart === null) throw new Error(`${path} is not a valid chart`);
  return read.chart;
}

// theatre-50: S1 "Stalls" (A), rows A, B, C of ten seats; S2 "Circle" (B), rows D and E of ten. S1-A-1 is a
// wheelchair seat and S1-A-2 its companion.
const THEATRE = sample('samples/theatre-50.chart.json');
// hall-50: S1 "Section 1" and S2 "Section 2", both A, rows A and B of ten; GA1 "Standing", 10 places of A.
const HALL = sample('samples/hall-50.chart.json');
// mixed-floor: S1 "Front rows", row "Row 1" of P (S1-1-8 is A of its own) and "Row 2" of the section's A (S1-2-8 is
// R of its own); tables "Table 1" to "Table 3" of B, seats "Seat 1" to "Seat 6" (T1-1 is P of its own); GA1 of C.
const MIXED = sample('samples/mixed-floor.chart.json');

/** When the clock of every test starts, in milliseconds: on a whole second. */
const T0 = 1_800_000_000_000;
const T0S = T0 / 1000;
const SECOND = 1000;
/** Lifetimes of 0: every document is built at its read. */
const FRESH = { map: 0, availability: 0, section: 0 };
const STATES: MapState[] = ['on_sale', 'paused_admissions', 'paused_holds', 'paused_payments', 'closed'];
const NOT_ON_SALE_STATES = STATES.filter((state) => state !== 'on_sale');

interface Rig {
  service: MockService;
  one: SeatingAdapter;
  two: SeatingAdapter;
  advance(ms: number): void;
}

/** A service on a clock the test moves, and the adapters of two buyers. */
function rig(options: Partial<MockOptions> = {}): Rig {
  let clock = T0;
  const service = createMockService({ chart: THEATRE, now: () => clock, ...options });
  return {
    service,
    one: service.adapter('buyer-1'),
    two: service.adapter('buyer-2'),
    advance: (ms) => {
      clock += ms;
    },
  };
}

let written = 0;
/** The options of a write, with a key that no other write of this file has. */
const fresh = (): CallOptions => ({ idempotencyKey: `key-${(written += 1)}` });

/** The value of an answer; a refusal fails the test. */
function ok<T>(result: AdapterResult<T>): T {
  if (!result.ok) throw new Error(`a refusal: ${JSON.stringify(result)}`);
  return result.value;
}

const seatIds = (hold: Hold): string[] => hold.seats.map((seat) => seat.seatId);
/** The taken seats of a section's document, sorted: their order is not promised. */
const takenIds = (result: AdapterResult<SectionTakenDocument>): string[] => [...ok(result).taken].sort();
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const range = (prefix: string, from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);
const add = (version: number, what: CreateHoldRequest): ChangeHoldRequest => ({ version, add: what });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('documents are served stale: each is rebuilt at most once per its lifetime', () => {
  it('a document read 1,999 ms after the last is the same object and one read 2,000 ms after is new', async () => {
    const { one, advance } = rig();
    const availability = ok(await one.readAvailability());
    const section = ok(await one.readSectionTaken('S1'));
    advance(1999);
    expect(ok(await one.readAvailability())).toBe(availability);
    expect(ok(await one.readSectionTaken('S1'))).toBe(section);
    advance(1);
    const again = ok(await one.readAvailability());
    expect(again).not.toBe(availability);
    expect(again).toStrictEqual(availability);
    expect(ok(await one.readSectionTaken('S1'))).not.toBe(section);
  });

  it('the map document is the same object for 4,999 ms and new at 5,000 ms', async () => {
    const { one, advance } = rig();
    const map = ok(await one.readMap());
    advance(4999);
    expect(ok(await one.readMap())).toBe(map);
    advance(1);
    expect(ok(await one.readMap())).not.toBe(map);
  });

  it('what is written within a lifetime shows only when the document is next built', async () => {
    const { service, one, two, advance } = rig();
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([]);
    expect(ok(await two.readMap()).state).toBe('on_sale');
    ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    service.setState('closed');
    advance(1999);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([]);
    // A take is answered by the state as it is, not as the map document says.
    expect(await two.createHold({ seats: ['S1-A-4'] }, fresh())).toStrictEqual({ ok: false, code: 'NOT_ON_SALE' });
    advance(1);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3']);
    expect(ok(await two.readMap()).state).toBe('on_sale');
    advance(3000);
    expect(ok(await two.readMap()).state).toBe('closed');
  });

  it('every adapter of the service is served the same documents, and each section has its own', async () => {
    const { service, one, two, advance } = rig();
    const map = ok(await one.readMap());
    const s1 = ok(await one.readSectionTaken('S1'));
    advance(1000);
    const s2 = ok(await two.readSectionTaken('S2'));
    expect(ok(await two.readMap())).toBe(map);
    expect(ok(await service.adapter('buyer-3').readSectionTaken('S1'))).toBe(s1);
    advance(1000);
    // S1 was built at 0 and S2 at 1,000.
    expect(ok(await one.readSectionTaken('S1'))).not.toBe(s1);
    expect(ok(await one.readSectionTaken('S2'))).toBe(s2);
  });

  it('the lifetimes may be set', async () => {
    const { one, advance } = rig({ lifetimesMs: { map: 10, availability: 20, section: 0 } });
    const map = ok(await one.readMap());
    const availability = ok(await one.readAvailability());
    expect(ok(await one.readSectionTaken('S1'))).not.toBe(ok(await one.readSectionTaken('S1')));
    advance(10);
    expect(ok(await one.readMap())).not.toBe(map);
    expect(ok(await one.readAvailability())).toBe(availability);
    advance(10);
    expect(ok(await one.readAvailability())).not.toBe(availability);
  });
});

describe('a held seat whose time has passed is free at the read', () => {
  it('a held seat is free 601 s later without any write', async () => {
    const { one, two, advance } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3']);
    expect(ok(await two.readAvailability()).sections.S1?.free).toStrictEqual({ A: 29 });
    advance(601 * SECOND);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([]);
    expect(ok(await two.readAvailability()).sections.S1?.free).toStrictEqual({ A: 30 });
    expect(ok(await one.readHold(hold.holdId)).state).toBe('lapsed');
    expect(seatIds(ok(await two.createHold({ seats: ['S1-A-3'] }, fresh())))).toStrictEqual(['S1-A-3']);
  });

  it('a hold is in time while the clock in seconds is below expiresAt, and has ended at expiresAt', async () => {
    const { one, two, advance } = rig({ lifetimesMs: FRESH });
    // Made 999 ms into a second: the clock in seconds is still T0S, so it ends at T0S + 600.
    advance(999);
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    expect(hold).toMatchObject({ now: T0S, expiresAt: T0S + 600 });
    // T0S + 599 s and 999 ms: in time.
    advance(599 * SECOND + 1000 - 999 - 1);
    expect(ok(await one.readHold(hold.holdId))).toMatchObject({ state: 'active', now: T0S + 599 });
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3']);
    expect(ok(await two.readAvailability()).sections.S1?.free).toStrictEqual({ A: 29 });
    // T0S + 600: ended, by every answer alike.
    advance(1);
    expect(ok(await one.readHold(hold.holdId))).toMatchObject({ state: 'lapsed', now: T0S + 600, expiresAt: T0S + 600, seats: [] });
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([]);
    expect(ok(await two.readAvailability()).sections.S1?.free).toStrictEqual({ A: 30 });
    expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_ENDED' });
    expect(seatIds(ok(await two.createHold({ seats: ['S1-A-3'] }, fresh())))).toStrictEqual(['S1-A-3']);
  });
});

describe('a section document holds ids only', () => {
  it('a section document holds ids only', async () => {
    const { service, one, two } = rig({ chart: HALL });
    ok(await one.createHold({ seats: ['S1-B-2', 'S1-A-5'] }, fresh()));
    const other = ok(await two.createHold({ seats: ['S1-A-7'] }, fresh()));
    ok(await two.changeHold(other.holdId, add(0, { places: { areaId: 'GA1', quantity: 2 } }), fresh()));
    service.book(other.holdId);
    service.takeAsOther(['S1-B-9']);
    const document = ok(await service.adapter('buyer-3').readSectionTaken('S1'));
    expect(Object.keys(document).sort()).toStrictEqual(['taken', 'v']);
    expect(typeof document.v).toBe('string');
    // Held, booked or taken by another, a seat is its id.
    expect([...document.taken].sort()).toStrictEqual(['S1-A-5', 'S1-A-7', 'S1-B-2', 'S1-B-9']);
  });

  it("a section's document never lists the seats of the reader's own live hold, active or locked, as taken: another buyer's held seats, a booked hold's and those taken as another's are listed, and its v is the section's, as availability gives it", async () => {
    const { service, one, two, advance } = rig({ chart: HALL, lifetimesMs: FRESH });
    const mine = ok(await one.createHold({ seats: ['S1-A-3', 'S1-A-4'] }, fresh()));
    ok(await two.createHold({ seats: ['S1-A-5'] }, fresh()));
    const booked = ok(await service.adapter('buyer-3').createHold({ seats: ['S1-B-2'] }, fresh()));
    service.book(booked.holdId);
    service.takeAsOther(['S1-B-9']);
    const all = ['S1-A-3', 'S1-A-4', 'S1-A-5', 'S1-B-2', 'S1-B-9'];
    expect(takenIds(await one.readSectionTaken('S1'))).toStrictEqual(['S1-A-5', 'S1-B-2', 'S1-B-9']);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3', 'S1-A-4', 'S1-B-2', 'S1-B-9']);
    // Booked, a seat is sold, to its buyer too; and a reader with no hold, in another window of none, has every seat.
    expect(takenIds(await service.adapter('buyer-3').readSectionTaken('S1'))).toStrictEqual(all);
    expect(takenIds(await service.adapter('buyer-4').readSectionTaken('S1'))).toStrictEqual(all);
    // Another window of the same buyer shares the buyer's hold, and is not told of it either.
    expect(takenIds(await service.adapter('buyer-1').readSectionTaken('S1'))).toStrictEqual(['S1-A-5', 'S1-B-2', 'S1-B-9']);
    // The v is the section's whole taken set's, the same for every reader and in availability.
    const v = ok(await one.readAvailability()).sections.S1?.v;
    expect([ok(await one.readSectionTaken('S1')).v, ok(await two.readSectionTaken('S1')).v, ok(await service.adapter('buyer-4').readSectionTaken('S1')).v]).toStrictEqual([v, v, v]);
    // Locked, in payment, the hold is still the buyer's own; once it has lapsed, its seats are free to everyone.
    service.lock(mine.holdId);
    expect(takenIds(await one.readSectionTaken('S1'))).toStrictEqual(['S1-A-5', 'S1-B-2', 'S1-B-9']);
    advance(1201 * SECOND);
    expect(takenIds(await one.readSectionTaken('S1'))).toStrictEqual(['S1-B-2', 'S1-B-9']);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-B-2', 'S1-B-9']);
  });

  it('the order of taken is not promised: it is neither the chart\'s nor sorted, and it follows the seed', async () => {
    const order = async (seed?: string): Promise<string[]> => {
      const { service, one } = rig({ chart: HALL, ...(seed === undefined ? {} : { seed }) });
      service.takeAsOther(range('S1-A-', 1, 10));
      return [...ok(await one.readSectionTaken('S1')).taken];
    };
    const chartOrder = range('S1-A-', 1, 10);
    const first = await order();
    expect([...first].sort()).toStrictEqual([...chartOrder].sort());
    expect(first).not.toStrictEqual(chartOrder);
    expect(first).not.toStrictEqual([...chartOrder].sort());
    expect(await order()).toStrictEqual(first);
    expect(await order('another seed')).not.toStrictEqual(first);
  });
});

describe('holds last 600 s from the first seat', () => {
  it('a new hold has version 0 and ends 600 s after it was made', async () => {
    const { one, advance } = rig();
    advance(1500);
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    expect(hold).toMatchObject({ state: 'active', version: 0, now: T0S + 1, expiresAt: T0S + 601 });
  });

  it('adding a seat does not restart the clock', async () => {
    const { one, advance } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    advance(250 * SECOND);
    const changed = ok(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), fresh()));
    expect(changed).toMatchObject({ version: 1, now: T0S + 250, expiresAt: T0S + 600 });
  });

  it('lock extends once so that 600 s remain', async () => {
    const { service, one, advance } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    advance(250 * SECOND);
    service.lock(hold.holdId);
    expect(ok(await one.readHold(hold.holdId))).toMatchObject({ state: 'locked', version: 0, expiresAt: T0S + 850 });
    advance(300 * SECOND);
    service.lock(hold.holdId);
    expect(ok(await one.readHold(hold.holdId))).toMatchObject({ state: 'locked', expiresAt: T0S + 850 });
    advance(300 * SECOND);
    expect(ok(await one.readHold(hold.holdId)).state).toBe('lapsed');
  });

  it('lock never extends a hold past 1,200 s from its creation', async () => {
    const { service, one, advance } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    // The last second in time: the hold has 1 s left, and the lock gives it 600.
    advance(599 * SECOND);
    service.lock(hold.holdId);
    const read = ok(await one.readHold(hold.holdId));
    expect(read.expiresAt).toBe(T0S + 1199);
    expect(read.expiresAt).toBeLessThanOrEqual(T0S + 1200);
  });

  it('the rules may be set, and the map document gives them', async () => {
    const { service, one } = rig({ rules: { holdSeconds: 60, maxSeatsPerOrder: 2 }, pollSeconds: 7 });
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    expect(hold.expiresAt).toBe(T0S + 60);
    expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4', 'S1-A-5'] }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 2 });
    service.lock(hold.holdId);
    expect(ok(await one.readHold(hold.holdId)).expiresAt).toBe(T0S + 60);
    expect(ok(await one.readMap())).toMatchObject({ rules: { holdSeconds: 60, maxSeatsPerOrder: 2 }, pollSeconds: 7 });
  });
});

describe('hold ids', () => {
  it('a hold id is long and opaque, does not count up, and is the same from run to run for one seed', async () => {
    const ids = async (seed?: string): Promise<string[]> => {
      const { one } = rig(seed === undefined ? {} : { seed });
      const made: string[] = [];
      for (const seat of range('S1-B-', 1, 10)) made.push(ok(await one.createHold({ seats: [seat] }, fresh())).holdId);
      return made;
    };
    const first = await ids();
    for (const id of first) expect(id).toMatch(/^[a-p]{24}$/);
    expect(new Set(first).size).toBe(10);
    expect([...first].sort()).not.toStrictEqual(first);
    expect(await ids()).toStrictEqual(first);
    const other = await ids('another seed');
    expect(other.filter((id) => first.includes(id))).toStrictEqual([]);
  });

  it('a hold id holds no digit, so that a test that writes one down meets no rule against long runs of digits', async () => {
    const { one } = rig();
    const made = new Set<string>();
    for (let n = 0; n < 1000; n += 1) {
      const id = ok(await one.createHold({ seats: [n % 2 === 0 ? 'S1-B-1' : 'S1-B-2'] }, fresh())).holdId;
      expect(id, id).not.toMatch(/[0-9]/);
      made.add(id);
    }
    expect(made.size).toBe(1000);
  });
});

describe('one live hold per subject', () => {
  it('two adapters of one subject: the second create replaces the first hold', async () => {
    const { service, two } = rig({ lifetimesMs: FRESH });
    const window1 = service.adapter('buyer-1');
    const window2 = service.adapter('buyer-1');
    const first = ok(await window1.createHold({ seats: ['S1-A-3'] }, fresh()));
    const second = ok(await window2.createHold({ seats: ['S1-A-5'] }, fresh()));
    expect(second.holdId).not.toBe(first.holdId);
    expect(ok(await window1.readHold(first.holdId))).toMatchObject({ state: 'released', seats: [] });
    expect(ok(await window1.readHold(second.holdId))).toMatchObject({ state: 'active' });
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-5']);
    expect(await window1.changeHold(first.holdId, add(0, { seats: ['S1-A-4'] }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_ENDED' });
  });

  it("a create against a locked hold answers HOLD_IN_PAYMENT with that hold's id and expiry", async () => {
    const { service, one, two, advance } = rig({ lifetimesMs: FRESH });
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    advance(100 * SECOND);
    service.lock(hold.holdId);
    advance(5 * SECOND);
    expect(await one.createHold({ seats: ['S1-A-4'] }, fresh())).toStrictEqual({
      ok: false,
      code: 'HOLD_IN_PAYMENT',
      holdId: hold.holdId,
      expiresAt: T0S + 700,
      now: T0S + 105,
    });
    // Nothing changed: the locked hold holds its seat, and no other hold was made.
    expect(ok(await one.readHold(hold.holdId))).toMatchObject({ state: 'locked', expiresAt: T0S + 700 });
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3']);
  });

  it('a locked hold that has lapsed is no obstacle: a create makes a new hold', async () => {
    const { service, one, advance } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    service.lock(hold.holdId);
    advance(600 * SECOND);
    const next = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    expect(next.state).toBe('active');
    expect(ok(await one.readHold(hold.holdId)).state).toBe('lapsed');
  });

  it('a refused create leaves the hold it would have replaced as it was', async () => {
    const { service, one, two } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    ok(await two.createHold({ seats: ['S1-A-9'] }, fresh()));
    const before = ok(await one.readHold(hold.holdId));
    expect((await one.createHold({ seats: ['S1-A-9'] }, fresh())).ok).toBe(false);
    expect((await one.createHold({ seats: range('S1-B-', 1, 9) }, fresh())).ok).toBe(false);
    expect((await one.createHold({ seats: ['nope'] }, fresh())).ok).toBe(false);
    service.setState('paused_holds');
    expect((await one.createHold({ seats: ['S1-A-4'] }, fresh())).ok).toBe(false);
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(before);
  });

  it('a new hold may take the seats of the hold it replaces, and no other subject is touched', async () => {
    const { service, one, two } = rig({ lifetimesMs: FRESH });
    const theirs = ok(await two.createHold({ seats: ['S1-C-1'] }, fresh()));
    const first = ok(await one.createHold({ seats: ['S1-A-3', 'S1-A-4'] }, fresh()));
    const second = ok(await one.createHold({ seats: ['S1-A-4', 'S1-A-5'] }, fresh()));
    expect(seatIds(second)).toStrictEqual(['S1-A-4', 'S1-A-5']);
    expect(ok(await one.readHold(first.holdId)).state).toBe('released');
    expect(ok(await two.readHold(theirs.holdId))).toMatchObject({ state: 'active', seats: [{ seatId: 'S1-C-1' }] });
    expect(takenIds(await service.adapter('buyer-3').readSectionTaken('S1'))).toStrictEqual(['S1-A-4', 'S1-A-5', 'S1-C-1']);
  });
});

describe('HOLD_LIMIT_REACHED', () => {
  it('more seats than maxSeatsPerOrder: HOLD_LIMIT_REACHED with max', async () => {
    const { one, two } = rig({ lifetimesMs: FRESH });
    expect(await one.createHold({ seats: range('S1-B-', 1, 9) }, fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 8 });
    expect(await one.createHold({ bestAvailable: { category: 'A', quantity: 9 } }, fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 8 });
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([]);
    const hold = ok(await one.createHold({ seats: range('S1-B-', 1, 8) }, fresh()));
    expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-B-9'] }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 8 });
    expect(await one.changeHold(hold.holdId, add(0, { bestAvailable: { category: 'B', quantity: 1 } }), fresh())).toStrictEqual({
      ok: false,
      code: 'HOLD_LIMIT_REACHED',
      max: 8,
    });
  });

  it('maxSeatsPerOrder counts seats and places together', async () => {
    const { one } = rig({ chart: HALL });
    const hold = ok(await one.createHold({ seats: range('S2-A-', 1, 6) }, fresh()));
    expect(await one.changeHold(hold.holdId, add(0, { places: { areaId: 'GA1', quantity: 3 } }), fresh())).toStrictEqual({
      ok: false,
      code: 'HOLD_LIMIT_REACHED',
      max: 8,
    });
    const changed = ok(await one.changeHold(hold.holdId, add(0, { places: { areaId: 'GA1', quantity: 2 } }), fresh()));
    expect(changed.places).toStrictEqual([{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 2 }]);
    expect(await one.changeHold(hold.holdId, add(1, { seats: ['S2-A-7'] }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 8 });
    expect(await one.changeHold(hold.holdId, add(1, { places: { areaId: 'GA1', quantity: 1 } }), fresh())).toStrictEqual({
      ok: false,
      code: 'HOLD_LIMIT_REACHED',
      max: 8,
    });
    // Places first, then seats.
    const places = ok(await one.createHold({ places: { areaId: 'GA1', quantity: 7 } }, fresh()));
    expect(await one.changeHold(places.holdId, add(0, { seats: ['S1-B-1', 'S1-B-2'] }), fresh())).toStrictEqual({
      ok: false,
      code: 'HOLD_LIMIT_REACHED',
      max: 8,
    });
    expect(ok(await one.changeHold(places.holdId, add(0, { seats: ['S1-B-1'] }), fresh())).seats).toHaveLength(1);
  });

  it('a hold never holds more than 20 seats and places, whatever the rule says', async () => {
    const { one } = rig({ chart: HALL, rules: { holdSeconds: 600, maxSeatsPerOrder: 40 } });
    expect(ok(await one.readMap()).rules).toStrictEqual({ holdSeconds: 600, maxSeatsPerOrder: 40 });
    const all = [...range('S1-A-', 1, 10), ...range('S1-B-', 1, 10), 'S2-A-1'];
    expect(await one.createHold({ seats: all }, fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 20 });
    const hold = ok(await one.createHold({ seats: all.slice(0, 18) }, fresh()));
    expect(await one.changeHold(hold.holdId, add(0, { places: { areaId: 'GA1', quantity: 3 } }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 20 });
    expect(ok(await one.changeHold(hold.holdId, add(0, { places: { areaId: 'GA1', quantity: 2 } }), fresh())).version).toBe(1);
  });

  it("the buyer's limit, the max a refusal gives, may be set lower than the map's rule", async () => {
    const { one } = rig({ buyerLimit: 4 });
    expect(ok(await one.readMap()).rules.maxSeatsPerOrder).toBe(8);
    expect(await one.createHold({ seats: range('S1-B-', 1, 5) }, fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 4 });
    const hold = ok(await one.createHold({ seats: range('S1-B-', 1, 4) }, fresh()));
    expect(await one.changeHold(hold.holdId, add(0, { bestAvailable: { category: 'A', quantity: 1 } }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 4 });
    // A limit above the rule is the rule.
    const above = rig({ buyerLimit: 12 });
    expect(await above.one.createHold({ seats: range('S1-B-', 1, 9) }, fresh())).toStrictEqual({ ok: false, code: 'HOLD_LIMIT_REACHED', max: 8 });
  });
});

describe('SEAT_NOT_AVAILABLE', () => {
  it('a taken seat: SEAT_NOT_AVAILABLE with seats', async () => {
    const { service, one, two } = rig({ lifetimesMs: FRESH });
    ok(await two.createHold({ seats: ['S1-A-4', 'S1-A-6'] }, fresh()));
    // Only the first taken seat of the request, in the order of the request, though another is taken too; and none of
    // the request is held.
    expect(await one.createHold({ seats: ['S1-A-5', 'S1-A-6', 'S1-A-4'] }, fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: ['S1-A-6'] });
    expect(await one.createHold({ seats: ['S1-A-4', 'S1-A-6'] }, fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: ['S1-A-4'] });
    expect(takenIds(await one.readSectionTaken('S1'))).toStrictEqual(['S1-A-4', 'S1-A-6']);
    // Taken as another buyer's, or booked: taken all the same.
    service.takeAsOther(['S1-B-1']);
    const booked = ok(await service.adapter('buyer-3').createHold({ seats: ['S1-B-2'] }, fresh()));
    service.book(booked.holdId);
    expect(await one.createHold({ seats: ['S1-B-3', 'S1-B-2', 'S1-B-1'] }, fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: ['S1-B-2'] });
    expect(await one.createHold({ seats: ['S1-B-1'] }, fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: ['S1-B-1'] });
  });

  it('two subjects racing for one seat: one wins, and the other is refused naming it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    const service = createMockService({ chart: THEATRE, now: () => Date.now(), latencyMs: 80 });
    const first = service.adapter('buyer-1').createHold({ seats: ['S1-A-3', 'S1-A-4'] }, fresh());
    const second = service.adapter('buyer-2').createHold({ seats: ['S1-A-4', 'S1-A-5'] }, fresh());
    await vi.advanceTimersByTimeAsync(80);
    expect(seatIds(ok(await first))).toStrictEqual(['S1-A-3', 'S1-A-4']);
    expect(await second).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: ['S1-A-4'] });
  });
});

describe('NOT_ON_SALE', () => {
  it('a state other than on_sale on a take: NOT_ON_SALE', async () => {
    for (const state of NOT_ON_SALE_STATES) {
      const { service, one } = rig({ chart: HALL });
      const hold = ok(await one.createHold({ seats: ['S1-A-3', 'S1-A-4'] }, fresh()));
      service.setState(state);
      const refused = { ok: false, code: 'NOT_ON_SALE' };
      expect(await one.createHold({ seats: ['S1-A-5'] }, fresh()), state).toStrictEqual(refused);
      expect(await one.createHold({ places: { areaId: 'GA1', quantity: 1 } }, fresh()), state).toStrictEqual(refused);
      expect(await one.createHold({ bestAvailable: { category: 'A', quantity: 1 } }, fresh()), state).toStrictEqual(refused);
      expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-5'] }), fresh()), state).toStrictEqual(refused);
      expect(await one.changeHold(hold.holdId, add(0, { places: { areaId: 'GA1', quantity: 1 } }), fresh()), state).toStrictEqual(refused);
      // A remove takes nothing, so it is allowed; a read too.
      expect(seatIds(ok(await one.changeHold(hold.holdId, { version: 0, remove: { seats: ['S1-A-4'] } }, fresh()))), state).toStrictEqual(['S1-A-3']);
      expect(ok(await one.readHold(hold.holdId)), state).toMatchObject({ state: 'active', version: 1 });
    }
  });

  it('a state a later release may add is not on_sale either', async () => {
    const { service, one } = rig();
    service.setState('paused_everything' as MapState);
    expect(await one.createHold({ seats: ['S1-A-3'] }, fresh())).toStrictEqual({ ok: false, code: 'NOT_ON_SALE' });
    expect(ok(await one.readMap()).state).toBe('paused_everything');
  });
});

describe('changeHold', () => {
  it('changeHold with another version: HOLD_CHANGED with the version now', async () => {
    const { one } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    expect(ok(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), fresh())).version).toBe(1);
    expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-5'] }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_CHANGED', version: 1 });
    expect(await one.changeHold(hold.holdId, { version: 2, remove: { seats: ['S1-A-3'] } }, fresh())).toStrictEqual({ ok: false, code: 'HOLD_CHANGED', version: 1 });
    expect(ok(await one.changeHold(hold.holdId, { version: 1, remove: { seats: ['S1-A-3'] } }, fresh())).version).toBe(2);
  });

  it('changeHold of a locked hold: HOLD_LOCKED', async () => {
    const { service, one } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3', 'S1-A-4'] }, fresh()));
    service.lock(hold.holdId);
    expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-5'] }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LOCKED' });
    expect(await one.changeHold(hold.holdId, { version: 0, remove: { seats: ['S1-A-3'] } }, fresh())).toStrictEqual({ ok: false, code: 'HOLD_LOCKED' });
    expect(await one.changeHold(hold.holdId, add(7, { seats: ['S1-A-5'] }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_LOCKED' });
    expect(ok(await one.readHold(hold.holdId))).toMatchObject({ state: 'locked', version: 0 });
  });

  it('changeHold of an ended or lapsed hold: HOLD_ENDED', async () => {
    const { service, one, advance } = rig();
    const ended = { ok: false, code: 'HOLD_ENDED' };
    const released = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    ok(await one.releaseHold(released.holdId, fresh()));
    const replaced = ok(await one.createHold({ seats: ['S1-A-4'] }, fresh()));
    const booked = ok(await one.createHold({ seats: ['S1-A-5'] }, fresh()));
    service.book(booked.holdId);
    const lapsed = ok(await one.createHold({ seats: ['S1-A-6'] }, fresh()));
    advance(600 * SECOND);
    for (const hold of [released, replaced, booked, lapsed]) {
      expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-B-1'] }), fresh()), hold.holdId).toStrictEqual(ended);
      expect(await one.changeHold(hold.holdId, { version: 0, remove: { seats: [seatIds(hold)[0] ?? ''] } }, fresh()), hold.holdId).toStrictEqual(ended);
    }
  });

  it('a remove that would leave the hold with no seat and no place is BAD_REQUEST, and changes nothing', async () => {
    const { one, two } = rig({ chart: HALL, lifetimesMs: FRESH });
    const bad = { ok: false, code: 'BAD_REQUEST' };
    // The last seat of a hold of seats.
    const seats = ok(await one.createHold({ seats: ['S1-A-3', 'S1-A-4'] }, fresh()));
    ok(await one.changeHold(seats.holdId, { version: 0, remove: { seats: ['S1-A-4'] } }, fresh()));
    const before = ok(await one.readHold(seats.holdId));
    expect(await one.changeHold(seats.holdId, { version: 1, remove: { seats: ['S1-A-3'] } }, fresh())).toStrictEqual(bad);
    expect(ok(await one.readHold(seats.holdId))).toStrictEqual(before);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3']);
    // The places of a hold of places.
    const places = ok(await two.createHold({ places: { areaId: 'GA1', quantity: 3 } }, fresh()));
    expect(await two.changeHold(places.holdId, { version: 0, remove: { places: { areaId: 'GA1', quantity: 3 } } }, fresh())).toStrictEqual(bad);
    expect(ok(await two.changeHold(places.holdId, { version: 0, remove: { places: { areaId: 'GA1', quantity: 2 } } }, fresh())).places).toStrictEqual([
      { areaId: 'GA1', area: 'Standing', category: 'A', quantity: 1 },
    ]);
    // A hold of a seat and places may give up either, but not the last of both.
    const both = ok(await one.createHold({ seats: ['S2-A-1'] }, fresh()));
    ok(await one.changeHold(both.holdId, add(0, { places: { areaId: 'GA1', quantity: 2 } }), fresh()));
    const placesOnly = ok(await one.changeHold(both.holdId, { version: 1, remove: { seats: ['S2-A-1'] } }, fresh()));
    expect(placesOnly).toMatchObject({ version: 2, seats: [], places: [{ areaId: 'GA1', quantity: 2 }] });
    expect(await one.changeHold(both.holdId, { version: 2, remove: { places: { areaId: 'GA1', quantity: 2 } } }, fresh())).toStrictEqual(bad);
    // To give up the last of what it holds, a picker releases the hold.
    expect(ok(await one.releaseHold(both.holdId, fresh()))).toStrictEqual({ released: true });
  });

  it('a remove of what the hold does not have is BAD_REQUEST, and changes nothing', async () => {
    const { one } = rig({ chart: HALL });
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    ok(await one.changeHold(hold.holdId, add(0, { places: { areaId: 'GA1', quantity: 2 } }), fresh()));
    const before = ok(await one.readHold(hold.holdId));
    const bad = { ok: false, code: 'BAD_REQUEST' };
    expect(await one.changeHold(hold.holdId, { version: 1, remove: { seats: ['S1-A-4'] } }, fresh())).toStrictEqual(bad);
    expect(await one.changeHold(hold.holdId, { version: 1, remove: { seats: ['S1-A-3', 'S1-A-4'] } }, fresh())).toStrictEqual(bad);
    expect(await one.changeHold(hold.holdId, { version: 1, remove: { places: { areaId: 'GA1', quantity: 3 } } }, fresh())).toStrictEqual(bad);
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(before);
    const removed = ok(await one.changeHold(hold.holdId, { version: 1, remove: { places: { areaId: 'GA1', quantity: 2 } } }, fresh()));
    expect('places' in removed).toBe(false);
  });
});

describe('a refused add leaves the hold as it was', () => {
  it('a refused add leaves the set and the version as they were', async () => {
    const { service, one, two } = rig({ chart: HALL });
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    const theirs = ok(await two.createHold({ seats: ['S1-A-4'] }, fresh()));
    ok(await two.changeHold(theirs.holdId, add(0, { places: { areaId: 'GA1', quantity: 4 } }), fresh()));
    const before = ok(await one.readHold(hold.holdId));
    const refusals: [CreateHoldRequest, string][] = [
      [{ seats: ['S1-A-4'] }, 'SEAT_NOT_AVAILABLE'],
      // A free seat beside a taken one: neither is added.
      [{ seats: ['S1-A-5', 'S1-A-4'] }, 'SEAT_NOT_AVAILABLE'],
      [{ places: { areaId: 'GA1', quantity: 7 } }, 'SEAT_NOT_AVAILABLE'],
      [{ seats: range('S2-B-', 1, 8) }, 'HOLD_LIMIT_REACHED'],
      [{ places: { areaId: 'GA1', quantity: 8 } }, 'HOLD_LIMIT_REACHED'],
      [{ bestAvailable: { category: 'A', quantity: 8 } }, 'HOLD_LIMIT_REACHED'],
      [{ seats: ['S1-A-3'] }, 'BAD_REQUEST'],
      [{ seats: ['S9-Z-1'] }, 'BAD_REQUEST'],
    ];
    for (const [request, code] of refusals) {
      const answer = await one.changeHold(hold.holdId, add(0, request), fresh());
      expect(answer.ok ? 'an answer' : answer.code, JSON.stringify(request)).toBe(code);
      expect(ok(await one.readHold(hold.holdId)), JSON.stringify(request)).toStrictEqual(before);
    }
    expect(await one.changeHold(hold.holdId, add(4, { seats: ['S1-A-5'] }), fresh())).toMatchObject({ ok: false, code: 'HOLD_CHANGED' });
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(before);
    service.setState('paused_holds');
    expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-5'] }), fresh())).toMatchObject({ ok: false, code: 'NOT_ON_SALE' });
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(before);
    service.setState('on_sale');
    expect(ok(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-5'] }), fresh()))).toMatchObject({ version: 1, seats: [{ seatId: 'S1-A-3' }, { seatId: 'S1-A-5' }] });
  });
});

describe('readHold', () => {
  it("readHold answers the caller's own hold as it is", async () => {
    const { one, advance } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-B-2', 'S1-A-5'] }, fresh()));
    advance(30 * SECOND);
    const read = ok(await one.readHold(hold.holdId));
    expect(read).toStrictEqual({
      holdId: hold.holdId,
      state: 'active',
      version: 0,
      expiresAt: T0S + 600,
      now: T0S + 30,
      seats: [
        { seatId: 'S1-A-5', section: 'Stalls', row: 'A', seat: '5', category: 'A' },
        { seatId: 'S1-B-2', section: 'Stalls', row: 'B', seat: '2', category: 'A' },
      ],
    });
    expect('places' in read).toBe(false);
  });

  it("readHold of another subject's hold is HOLD_NOT_YOURS", async () => {
    const { service, one, two } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    expect(await two.readHold(hold.holdId)).toStrictEqual({ ok: false, code: 'HOLD_NOT_YOURS' });
    ok(await one.releaseHold(hold.holdId, fresh()));
    expect(await two.readHold(hold.holdId)).toStrictEqual({ ok: false, code: 'HOLD_NOT_YOURS' });
    expect(ok(await service.adapter('buyer-1').readHold(hold.holdId)).state).toBe('released');
  });

  it('readHold of an id no hold has is HOLD_NOT_FOUND', async () => {
    const { one } = rig();
    expect(await one.readHold('hold-1')).toStrictEqual({ ok: false, code: 'HOLD_NOT_FOUND' });
    expect(await one.readHold('constructor')).toStrictEqual({ ok: false, code: 'HOLD_NOT_FOUND' });
  });

  it('readHold of a released, a lapsed and a booked hold answers its state; only the booked one has seats', async () => {
    const { service, one, two, advance } = rig({ chart: HALL });
    const released = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    ok(await one.changeHold(released.holdId, add(0, { places: { areaId: 'GA1', quantity: 1 } }), fresh()));
    advance(10 * SECOND);
    ok(await one.releaseHold(released.holdId, fresh()));
    const booked = ok(await two.createHold({ seats: ['S1-A-4'] }, fresh()));
    ok(await two.changeHold(booked.holdId, add(0, { places: { areaId: 'GA1', quantity: 2 } }), fresh()));
    advance(10 * SECOND);
    service.book(booked.holdId);
    const lapsed = ok(await one.createHold({ seats: ['S1-A-5'] }, fresh()));
    advance(700 * SECOND);
    const now = T0S + 720;
    // Each ended at its expiresAt, and holds nothing; the booked hold's seats are its buyer's.
    expect(ok(await one.readHold(released.holdId))).toStrictEqual({ holdId: released.holdId, state: 'released', version: 1, expiresAt: T0S + 10, now, seats: [] });
    expect(ok(await one.readHold(lapsed.holdId))).toStrictEqual({ holdId: lapsed.holdId, state: 'lapsed', version: 0, expiresAt: T0S + 620, now, seats: [] });
    expect(ok(await two.readHold(booked.holdId))).toStrictEqual({
      holdId: booked.holdId,
      state: 'booked',
      version: 1,
      expiresAt: T0S + 20,
      now,
      seats: [{ seatId: 'S1-A-4', section: 'Section 1', row: 'A', seat: '4', category: 'A' }],
      places: [{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 2 }],
    });
  });
});

describe('releaseHold', () => {
  it('release works while the map is closed', async () => {
    for (const state of STATES) {
      const { service, one, two } = rig({ lifetimesMs: FRESH });
      const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
      service.setState(state);
      expect(await one.releaseHold(hold.holdId, fresh()), state).toStrictEqual({ ok: true, value: { released: true } });
      expect(takenIds(await two.readSectionTaken('S1')), state).toStrictEqual([]);
    }
  });

  it('a locked hold may be released, and its seats are free', async () => {
    const { service, one, two } = rig({ lifetimesMs: FRESH });
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    service.lock(hold.holdId);
    expect(ok(await one.releaseHold(hold.holdId, fresh()))).toStrictEqual({ released: true });
    expect(ok(await one.readHold(hold.holdId)).state).toBe('released');
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([]);
  });

  it("a booked hold answers { released: false, state: 'booked' } and its seats stay sold", async () => {
    const { service, one, two, advance } = rig({ lifetimesMs: FRESH });
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    service.book(hold.holdId);
    expect(await one.releaseHold(hold.holdId, fresh())).toStrictEqual({ ok: true, value: { released: false, state: 'booked' } });
    advance(100_000 * SECOND);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3']);
    expect(ok(await one.readHold(hold.holdId)).state).toBe('booked');
  });

  it("an unknown id is HOLD_NOT_FOUND and another subject's hold HOLD_NOT_YOURS", async () => {
    const { one, two } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    expect(await two.releaseHold('hold-99', fresh())).toStrictEqual({ ok: false, code: 'HOLD_NOT_FOUND' });
    expect(await two.releaseHold(hold.holdId, fresh())).toStrictEqual({ ok: false, code: 'HOLD_NOT_YOURS' });
    expect(ok(await one.readHold(hold.holdId)).state).toBe('active');
  });

  it('the release of a hold that has already ended answers released: true and changes nothing', async () => {
    const { one, advance } = rig();
    const released = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    ok(await one.releaseHold(released.holdId, fresh()));
    const replaced = ok(await one.createHold({ seats: ['S1-A-4'] }, fresh()));
    const lapsed = ok(await one.createHold({ seats: ['S1-A-5'] }, fresh()));
    advance(600 * SECOND);
    const before = await Promise.all([released, replaced, lapsed].map(async (hold) => ok(await one.readHold(hold.holdId))));
    for (const hold of [released, replaced, lapsed]) {
      expect(await one.releaseHold(hold.holdId, fresh()), hold.holdId).toStrictEqual({ ok: true, value: { released: true } });
    }
    const after = await Promise.all([released, replaced, lapsed].map(async (hold) => ok(await one.readHold(hold.holdId))));
    expect(after).toStrictEqual(before);
    expect(after.map((hold) => hold.state)).toStrictEqual(['released', 'released', 'lapsed']);
  });
});

describe('every hold answer carries now in epoch seconds', () => {
  it('every hold answer carries now in epoch seconds', async () => {
    const { service, one, advance } = rig();
    advance(1999);
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    expect(hold.now).toBe(T0S + 1);
    advance(1001);
    expect(ok(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), fresh())).now).toBe(T0S + 3);
    advance(999);
    expect(ok(await one.readHold(hold.holdId)).now).toBe(T0S + 3);
    service.lock(hold.holdId);
    advance(1);
    expect(await one.createHold({ seats: ['S1-A-5'] }, fresh())).toMatchObject({ code: 'HOLD_IN_PAYMENT', now: T0S + 4 });
  });
});

describe('the idempotency key', () => {
  it('by default the same idempotency key twice on createHold leaves one live hold, the second', async () => {
    const { one, two } = rig({ lifetimesMs: FRESH });
    const options = { idempotencyKey: 'the-same' };
    const first = ok(await one.createHold({ seats: ['S1-A-3'] }, options));
    const second = ok(await one.createHold({ seats: ['S1-A-3'] }, options));
    expect(second.holdId).not.toBe(first.holdId);
    expect(ok(await one.readHold(first.holdId)).state).toBe('released');
    expect(ok(await one.readHold(second.holdId)).state).toBe('active');
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3']);
  });

  it('the same key twice on an add answers HOLD_CHANGED the second time and the seat is held once', async () => {
    const { one } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    const options = { idempotencyKey: 'the-same' };
    expect(ok(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), options)).version).toBe(1);
    expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), options)).toStrictEqual({ ok: false, code: 'HOLD_CHANGED', version: 1 });
    expect(seatIds(ok(await one.readHold(hold.holdId)))).toStrictEqual(['S1-A-3', 'S1-A-4']);
  });

  it('with honourIdempotencyKey the same key twice gets one answer', async () => {
    const { service, one, two, advance } = rig({ honourIdempotencyKey: true, lifetimesMs: FRESH });
    const create = { idempotencyKey: 'create' };
    const first = await one.createHold({ seats: ['S1-A-3'] }, create);
    const hold = ok(first);
    const change = { idempotencyKey: 'change' };
    const changed = await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), change);
    advance(5 * SECOND);
    // The first answers again, as they were, though the hold has changed since; and nothing is done again.
    expect(await one.createHold({ seats: ['S1-A-3'] }, create)).toStrictEqual(first);
    expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), change)).toStrictEqual(changed);
    expect(ok(await one.readHold(hold.holdId))).toMatchObject({ state: 'active', version: 1, seats: [{ seatId: 'S1-A-3' }, { seatId: 'S1-A-4' }] });
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3', 'S1-A-4']);
    // A refusal is an answer too.
    const refused = await two.createHold({ seats: ['S1-A-3'] }, { idempotencyKey: 'refused' });
    ok(await one.releaseHold(hold.holdId, { idempotencyKey: 'release' }));
    expect(await two.createHold({ seats: ['S1-A-3'] }, { idempotencyKey: 'refused' })).toStrictEqual(refused);
    expect(await one.releaseHold(hold.holdId, { idempotencyKey: 'release' })).toStrictEqual({ ok: true, value: { released: true } });
    expect(service.calls.filter((call) => call.method === 'createHold')).toHaveLength(4);
  });

  it("with honourIdempotencyKey a key is one subject's and one method's", async () => {
    const { one, two } = rig({ honourIdempotencyKey: true });
    const options = { idempotencyKey: 'shared' };
    const mine = ok(await one.createHold({ seats: ['S1-A-3'] }, options));
    const theirs = ok(await two.createHold({ seats: ['S1-A-4'] }, options));
    expect(theirs.holdId).not.toBe(mine.holdId);
    expect(ok(await one.changeHold(mine.holdId, add(0, { seats: ['S1-A-5'] }), options)).version).toBe(1);
  });

  it('with honourIdempotencyKey an answer that did not come from carrying out the call is not kept', async () => {
    const { service, one } = rig({ honourIdempotencyKey: true });
    const options = { idempotencyKey: 'resent' };
    service.failNext('createHold', { ok: false, code: 'SEATING_BUSY' });
    expect(await one.createHold({ seats: ['S1-A-3'] }, options)).toStrictEqual({ ok: false, code: 'SEATING_BUSY' });
    expect(seatIds(ok(await one.createHold({ seats: ['S1-A-3'] }, options)))).toStrictEqual(['S1-A-3']);
  });

  it('with honourIdempotencyKey the body is not compared, a refusal is kept, and a write without a key is carried out', async () => {
    const { one, two } = rig({ honourIdempotencyKey: true, lifetimesMs: FRESH });
    const first = await one.createHold({ seats: ['S1-A-3'] }, { idempotencyKey: 'k' });
    // Another body under the same key: the first answer, and the new body is dropped.
    expect(await one.createHold({ seats: ['S1-A-9'] }, { idempotencyKey: 'k' })).toStrictEqual(first);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual(['S1-A-3']);
    // A refusal is kept: a corrected body under the same key is refused again.
    expect((await two.createHold({ seats: ['S1-A-3'] }, { idempotencyKey: 'r' })).ok).toBe(false);
    expect((await two.createHold({ seats: ['S1-A-4'] }, { idempotencyKey: 'r' })).ok).toBe(false);
    // No key: each write is carried out.
    const none = {} as CallOptions;
    const a = ok(await two.createHold({ seats: ['S1-A-5'] }, none));
    const b = ok(await two.createHold({ seats: ['S1-A-5'] }, none));
    expect(b.holdId).not.toBe(a.holdId);
  });
});

describe("a section's document", () => {
  it("a standing area's section document is NOT_FOUND", async () => {
    const { one } = rig({ chart: HALL });
    expect(await one.readSectionTaken('GA1')).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await one.readSectionTaken('S3')).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await one.readSectionTaken('S1-A')).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await one.readSectionTaken('constructor')).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
    expect(takenIds(await one.readSectionTaken('S2'))).toStrictEqual([]);
  });

  it('a table has a document of its own', async () => {
    const { one, two } = rig({ chart: MIXED });
    ok(await one.createHold({ seats: ['T2-4'] }, fresh()));
    expect(takenIds(await two.readSectionTaken('T2'))).toStrictEqual(['T2-4']);
  });

  it("v is a string that changes whenever that section's taken set changes", async () => {
    const { service, one, two, advance } = rig({ lifetimesMs: FRESH });
    const seen: { taken: string; v: string | undefined }[] = [];
    const look = async (): Promise<void> => {
      const document = ok(await two.readSectionTaken('S1'));
      seen.push({ taken: [...document.taken].sort().join(' '), v: document.v });
    };
    await look();
    const s2 = ok(await two.readSectionTaken('S2')).v;
    expect(typeof seen[0]?.v).toBe('string');
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    await look();
    ok(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), fresh()));
    await look();
    service.takeAsOther(['S1-B-1']);
    await look();
    ok(await one.releaseHold(hold.holdId, fresh()));
    await look();
    ok(await one.createHold({ seats: ['S1-C-1'] }, fresh()));
    await look();
    // A lapse is a change, with no write: the set is again the one after the release.
    advance(600 * SECOND);
    await look();
    expect(seen.map((entry) => entry.taken)).toStrictEqual(['', 'S1-A-3', 'S1-A-3 S1-A-4', 'S1-A-3 S1-A-4 S1-B-1', 'S1-B-1', 'S1-B-1 S1-C-1', 'S1-B-1']);
    // v is a function of the taken set: different sets have different v, and the same set the same v, however it came back.
    for (const first of seen) {
      for (const second of seen) {
        if (first.taken !== second.taken) expect(first.v, `${first.taken} | ${second.taken}`).not.toBe(second.v);
        else expect(first.v, first.taken).toBe(second.v);
      }
    }
    // Another section was not touched, and two sections with nothing taken have two v.
    expect(ok(await two.readSectionTaken('S2')).v).toBe(s2);
    expect(s2).not.toBe(seen[0]?.v);
  });

  it('v is eight hexadecimal digits with no order: it is not a count', async () => {
    const { service, two } = rig({ lifetimesMs: FRESH });
    const vs: string[] = [];
    for (const seat of range('S1-B-', 1, 10)) {
      service.takeAsOther([seat]);
      vs.push(ok(await two.readSectionTaken('S1')).v ?? '');
    }
    for (const v of vs) expect(v).toMatch(/^[0-9a-f]{8}$/);
    expect([...vs].sort()).not.toStrictEqual(vs);
    expect(vs).not.toContain('00000000');
  });

  it('v is the same in availability as in the section document, for every section, table and area', async () => {
    const { one, two } = rig({ chart: MIXED, lifetimesMs: FRESH });
    ok(await one.createHold({ seats: ['S1-1-3', 'T1-2'] }, fresh()));
    const before = ok(await two.readAvailability());
    for (const id of ['S1', 'T1', 'T2']) expect(before.sections[id]?.v, id).toBe(ok(await two.readSectionTaken(id)).v);
    ok(await two.createHold({ places: { areaId: 'GA1', quantity: 3 } }, fresh()));
    const after = ok(await two.readAvailability());
    expect(Object.keys(after.sections)).toStrictEqual(['S1', 'T1', 'T2', 'T3', 'GA1']);
    expect(after.sections.GA1?.v).not.toBe(before.sections.GA1?.v);
    expect(after.sections.GA1?.free).toStrictEqual({ C: 147 });
    for (const id of ['S1', 'T1', 'T2', 'T3']) expect(after.sections[id]?.v, id).toBe(before.sections[id]?.v);
  });
});

describe('places in a standing area', () => {
  it('a standing request takes quantity places if that many are free', async () => {
    const { service, one, two } = rig({ chart: HALL, lifetimesMs: FRESH });
    const hold = ok(await one.createHold({ places: { areaId: 'GA1', quantity: 4 } }, fresh()));
    expect(hold.seats).toStrictEqual([]);
    expect(hold.places).toStrictEqual([{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 4 }]);
    expect(ok(await two.readAvailability()).sections.GA1?.free).toStrictEqual({ A: 6 });
    ok(await two.createHold({ places: { areaId: 'GA1', quantity: 6 } }, fresh()));
    expect(ok(await two.readAvailability()).sections.GA1?.free).toStrictEqual({ A: 0 });
    expect(await service.adapter('buyer-3').createHold({ places: { areaId: 'GA1', quantity: 1 } }, fresh())).toStrictEqual({
      ok: false,
      code: 'SEAT_NOT_AVAILABLE',
      area: 'GA1',
    });
  });

  it("places beyond those free: SEAT_NOT_AVAILABLE with area, the area's id and not its name", async () => {
    const { one, two } = rig({ chart: HALL, lifetimesMs: FRESH });
    ok(await one.createHold({ places: { areaId: 'GA1', quantity: 4 } }, fresh()));
    expect(await two.createHold({ places: { areaId: 'GA1', quantity: 7 } }, fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', area: 'GA1' });
    expect(ok(await two.readAvailability()).sections.GA1?.free).toStrictEqual({ A: 6 });
  });

  it('a quantity of 0, below 0 or not whole, and an id that is not a standing area, are BAD_REQUEST', async () => {
    const { one } = rig({ chart: HALL });
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    const bad = { ok: false, code: 'BAD_REQUEST' };
    for (const places of [
      { areaId: 'GA1', quantity: 0 },
      { areaId: 'GA1', quantity: -1 },
      { areaId: 'GA1', quantity: 1.5 },
      { areaId: 'GA1', quantity: Number.NaN },
      { areaId: 'GA1', quantity: '2' as unknown as number },
      { areaId: 'S1', quantity: 1 },
      { areaId: 'GA9', quantity: 1 },
    ]) {
      expect(await one.createHold({ places }, fresh()), JSON.stringify(places)).toStrictEqual(bad);
      expect(await one.changeHold(hold.holdId, add(0, { places }), fresh()), JSON.stringify(places)).toStrictEqual(bad);
      expect(await one.changeHold(hold.holdId, { version: 0, remove: { places } }, fresh()), JSON.stringify(places)).toStrictEqual(bad);
    }
  });

  it('places may be added to a hold with seats, and are counted by area', async () => {
    const { one, two } = rig({ chart: HALL, lifetimesMs: FRESH });
    const hold = ok(await one.createHold({ seats: ['S2-A-1'] }, fresh()));
    ok(await one.changeHold(hold.holdId, add(0, { places: { areaId: 'GA1', quantity: 2 } }), fresh()));
    const changed = ok(await one.changeHold(hold.holdId, add(1, { places: { areaId: 'GA1', quantity: 3 } }), fresh()));
    expect(changed).toMatchObject({
      version: 2,
      seats: [{ seatId: 'S2-A-1', section: 'Section 2', row: 'A', seat: '1', category: 'A' }],
      places: [{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 5 }],
    });
    expect(ok(await two.readAvailability()).sections.GA1?.free).toStrictEqual({ A: 5 });
    const less = ok(await one.changeHold(hold.holdId, { version: 2, remove: { places: { areaId: 'GA1', quantity: 1 } } }, fresh()));
    expect(less.places).toStrictEqual([{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 4 }]);
  });
});

describe('best available, in a hold', () => {
  it('a hold asked with bestAvailable holds the best free seats of that category', async () => {
    const { one, two } = rig();
    expect(seatIds(ok(await one.createHold({ bestAvailable: { category: 'A', quantity: 2 } }, fresh())))).toStrictEqual(['S1-A-3', 'S1-A-4']);
    expect(seatIds(ok(await two.createHold({ bestAvailable: { category: 'A', quantity: 2 } }, fresh())))).toStrictEqual(['S1-A-5', 'S1-A-6']);
    expect(seatIds(ok(await one.createHold({ bestAvailable: { category: 'B', quantity: 1 } }, fresh())))).toStrictEqual(['S2-D-1']);
  });

  it('a new hold may be given the seats of the hold it replaces; an add leaves out the seats the hold has', async () => {
    const { one } = rig();
    const first = ok(await one.createHold({ bestAvailable: { category: 'A', quantity: 2 } }, fresh()));
    const second = ok(await one.createHold({ bestAvailable: { category: 'A', quantity: 2 } }, fresh()));
    expect(seatIds(second)).toStrictEqual(seatIds(first));
    expect(seatIds(ok(await one.changeHold(second.holdId, add(0, { bestAvailable: { category: 'A', quantity: 1 } }), fresh())))).toStrictEqual(['S1-A-3', 'S1-A-4', 'S1-A-5']);
  });

  it('bestAvailable that finds no seats answers SEAT_NOT_AVAILABLE naming no seat: an empty list', async () => {
    const { service, one, two } = rig({ rules: { holdSeconds: 600, maxSeatsPerOrder: 20 }, lifetimesMs: FRESH });
    // Row C taken: S1 has 18 seats of A that may be chosen, and rows of ten.
    service.takeAsOther(range('S1-C-', 1, 10));
    const refused = await one.createHold({ bestAvailable: { category: 'A', quantity: 19 } }, fresh());
    expect(refused).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: [] });
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([...range('S1-C-', 1, 10)].sort());
    expect(seatIds(ok(await one.createHold({ bestAvailable: { category: 'A', quantity: 18 } }, fresh())))).toHaveLength(18);
    expect(await two.createHold({ bestAvailable: { category: 'A', quantity: 1 } }, fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: [] });
  });

  it('best available never chooses a seat flagged wheelchair or companion; where the rule of the event releases them it chooses them like any seat', async () => {
    const plain = rig({ chart: MIXED });
    // Row 1 of P begins with a wheelchair seat and its companion.
    expect(seatIds(ok(await plain.one.createHold({ bestAvailable: { category: 'P', quantity: 2 } }, fresh())))).toStrictEqual(['S1-1-3', 'S1-1-4']);
    // Asked for by their ids, such seats may be held.
    expect(seatIds(ok(await plain.two.createHold({ seats: ['S1-1-1', 'S1-1-2'] }, fresh())))).toStrictEqual(['S1-1-1', 'S1-1-2']);
    const takes = rig({ chart: MIXED, rules: { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'released' } });
    expect(seatIds(ok(await takes.one.createHold({ bestAvailable: { category: 'P', quantity: 2 } }, fresh())))).toStrictEqual(['S1-1-1', 'S1-1-2']);
    const theatre = rig({ rules: { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'reserved' } });
    expect(seatIds(ok(await theatre.one.createHold({ bestAvailable: { category: 'A', quantity: 2 } }, fresh())))).toStrictEqual(['S1-A-3', 'S1-A-4']);
  });

  it('bestAvailable of a category the map does not sell, or of a quantity that is not a whole number from 1, is BAD_REQUEST', async () => {
    const { one } = rig();
    const bad = { ok: false, code: 'BAD_REQUEST' };
    expect(await one.createHold({ bestAvailable: { category: 'Z', quantity: 1 } }, fresh())).toStrictEqual(bad);
    expect(await one.createHold({ bestAvailable: { category: 'S1', quantity: 1 } }, fresh())).toStrictEqual(bad);
    for (const quantity of [0, -2, 0.5]) expect(await one.createHold({ bestAvailable: { category: 'A', quantity } }, fresh()), String(quantity)).toStrictEqual(bad);
  });
});

describe('the map and the chart', () => {
  it("the map document names the chart by its hash, sells the chart's own categories and gives the rules", async () => {
    const { one } = rig();
    const map = ok(await one.readMap());
    const hash = sha256(documentText(THEATRE));
    expect(map).toStrictEqual({
      state: 'on_sale',
      chartHash: hash,
      chartPath: `/charts/${hash}.json`,
      categories: { A: { priceRef: 'mock-A' }, B: { priceRef: 'mock-B' } },
      rules: { holdSeconds: 600, maxSeatsPerOrder: 8 },
      pollSeconds: 2,
    });
    expect(map.chartHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('chartHash is the SHA-256 of the chart file the mock serves: the chart as documentText writes it', async () => {
    for (const chart of [THEATRE, HALL, MIXED]) {
      const service = createMockService({ chart, now: () => T0 });
      const one = service.adapter('buyer-1');
      const map = ok(await one.readMap());
      const served = ok(await one.readChart(map));
      expect(served).toStrictEqual(chart);
      expect(sha256(documentText(served))).toBe(map.chartHash);
      expect(Object.keys(map.categories)).toStrictEqual(chart.categories.map((category) => category.id));
    }
  });

  it('readChart answers the chart the map names, the same frozen object each time, and NOT_FOUND for another path', async () => {
    const chart = structuredClone(THEATRE);
    const { one, two } = rig({ chart });
    chart.name = 'changed after the service was made';
    const map = ok(await one.readMap());
    const served = ok(await one.readChart(map));
    expect(served).toStrictEqual(THEATRE);
    expect(ok(await two.readChart(map))).toBe(served);
    expect(Object.isFrozen(served)).toBe(true);
    expect(await one.readChart({ ...map, chartPath: '/charts/another.json' })).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
    // A chart that is not split has no index.
    expect(await one.readChart({ ...map, chartIndexPath: `/charts/${map.chartHash}.index.json` })).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it("split: true serves an index and section documents that are exactly splitChart's", async () => {
    for (const chart of [HALL, MIXED, THEATRE]) {
      const { one } = rig({ chart, split: true });
      const map = ok(await one.readMap());
      expect(map.chartIndexPath).toBe(`/charts/${map.chartHash}.index.json`);
      const expected = splitChart(chart);
      const index = ok(await one.readChart(map));
      expect(index).toStrictEqual(expected.index);
      expect(documentText(index)).toBe(documentText(expected.index));
      const readSection = one.readChartSection;
      if (readSection === undefined) throw new Error('a split service has readChartSection');
      for (const document of expected.sections) {
        const answer = ok(await readSection(map, document.section.id));
        expect(documentText(answer), document.section.id).toBe(documentText(document));
      }
      // A table and a standing area are in the index, and have no document.
      expect(await readSection(map, 'GA1')).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
      expect(await readSection(map, 'T1')).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
      expect(await readSection({ ...map, chartIndexPath: '/charts/another.index.json' }, 'S1')).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
      expect(await one.readChart({ ...map, chartIndexPath: '/charts/another.index.json' })).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
      // Asked without the index's path, it answers the chart.
      const unsplit = { ...map };
      delete unsplit.chartIndexPath;
      expect(ok(await one.readChart(unsplit))).toStrictEqual(chart);
    }
  });

  it('without split the adapter has no readChartSection and the map no chartIndexPath or overlay', async () => {
    const { service, one } = rig();
    expect(one.readChartSection).toBeUndefined();
    const map: MapDocument = ok(await one.readMap());
    expect('chartIndexPath' in map).toBe(false);
    expect('overlay' in map).toBe(false);
    expect(() => service.failNext('readChartSection', { ok: false, code: 'NOT_FOUND' })).toThrow(TypeError);
    expect(typeof one.refreshSession).toBe('function');
  });

  it('the chart given is validated, and an invalid one throws', () => {
    const invalid: unknown = JSON.parse(readFileSync(new URL('samples/invalid/default-category-unknown.chart.json', SPEC), 'utf8'));
    expect(() => createMockService({ chart: invalid as Chart, now: () => T0 })).toThrow(/category-known/);
    expect(() => createMockService({ chart: null as unknown as Chart, now: () => T0 })).toThrow(/valid/);
  });

  it('the options are checked when the service is made', () => {
    const now = (): number => T0;
    const made = (options: Partial<MockOptions>) => () => createMockService({ chart: THEATRE, now, ...options });
    expect(made({ now: undefined as unknown as () => number })).toThrow(TypeError);
    expect(made({ latencyMs: -1 })).toThrow(RangeError);
    expect(made({ latencyMs: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(made({ lifetimesMs: { map: 1, availability: -1, section: 1 } })).toThrow(RangeError);
    expect(made({ lifetimesMs: { map: 1, availability: 1 } as MockOptions['lifetimesMs'] })).toThrow(RangeError);
    expect(made({ pollSeconds: 0 })).toThrow(RangeError);
    expect(made({ rules: { holdSeconds: 0, maxSeatsPerOrder: 8 } })).toThrow(RangeError);
    expect(made({ rules: { holdSeconds: 600, maxSeatsPerOrder: 1.5 } })).toThrow(RangeError);
    expect(made({ split: 'yes' as unknown as boolean })).toThrow(TypeError);
    expect(made({ honourIdempotencyKey: 1 as unknown as boolean })).toThrow(TypeError);
    expect(made({ rules: { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'no' as unknown as 'released' } })).toThrow(RangeError);
    expect(made({ seed: 7 as unknown as string })).toThrow(TypeError);
    expect(made({ buyerLimit: 0 })).toThrow(RangeError);
    expect(made({ buyerLimit: 2.5 })).toThrow(RangeError);
    const service = createMockService({ chart: THEATRE, now });
    expect(() => service.adapter('')).toThrow(TypeError);
    expect(() => service.adapter(7 as unknown as string)).toThrow(TypeError);
    expect(() => service.setState('' as MapState)).toThrow(TypeError);
  });

  it("the mock's hash is its own: it needs no crypto of the platform, and agrees with node:crypto", async () => {
    vi.stubGlobal('crypto', undefined);
    for (const chart of [THEATRE, MIXED]) {
      const map = ok(await createMockService({ chart, now: () => T0 }).adapter('buyer-1').readMap());
      expect(map.chartHash).toBe(sha256(documentText(chart)));
    }
  });

  it('under fake timers the first readMap and readChart are answered with no real time, before and after a latency', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const flush = async (): Promise<void> => {
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    };
    const service = createMockService({ chart: THEATRE, now: () => Date.now() });
    let map: AdapterResult<MapDocument> | undefined;
    void service.adapter('buyer-1').readMap().then((answer) => {
      map = answer;
    });
    await flush();
    expect(map?.ok).toBe(true);
    const slow = createMockService({ chart: THEATRE, now: () => Date.now(), latencyMs: 300 }).adapter('buyer-1');
    let first: AdapterResult<MapDocument> | undefined;
    void slow.readMap().then((answer) => {
      first = answer;
    });
    await flush();
    expect(first).toBeUndefined();
    vi.advanceTimersByTime(300);
    await flush();
    expect(first?.ok).toBe(true);
    let chart: AdapterResult<unknown> | undefined;
    if (first?.ok === true) {
      void slow.readChart(first.value).then((answer) => {
        chart = answer;
      });
    }
    vi.advanceTimersByTime(300);
    await flush();
    expect(chart?.ok).toBe(true);
  });
});

describe("what a hold's answer prints", () => {
  it("a seat at a table has no row, and a seat's category is its own, else its row's, else its section's or table's", async () => {
    const { one } = rig({ chart: MIXED });
    const hold = ok(await one.createHold({ seats: ['T1-2', 'S1-1-3', 'S1-1-8', 'T1-1', 'S1-2-1'] }, fresh()));
    // In the order of the chart; `row` absent for a table's seat.
    expect(hold.seats).toStrictEqual([
      { seatId: 'S1-1-3', section: 'Front rows', row: 'Row 1', seat: '3', category: 'P' },
      { seatId: 'S1-1-8', section: 'Front rows', row: 'Row 1', seat: '8', category: 'A' },
      { seatId: 'S1-2-1', section: 'Front rows', row: 'Row 2', seat: '1', category: 'A' },
      { seatId: 'T1-1', section: 'Table 1', seat: 'Seat 1', category: 'P' },
      { seatId: 'T1-2', section: 'Table 1', seat: 'Seat 2', category: 'B' },
    ]);
    for (const seat of hold.seats.filter((held) => held.seatId.startsWith('T'))) expect('row' in seat).toBe(false);
  });

  it('availability counts the free seats of each category of a place by the same rule', async () => {
    const { one, two } = rig({ chart: MIXED, lifetimesMs: FRESH });
    expect(ok(await two.readAvailability()).sections).toStrictEqual({
      S1: { v: expect.any(String), free: { A: 8, P: 7, R: 1 } },
      T1: { v: expect.any(String), free: { B: 5, P: 1 } },
      T2: { v: expect.any(String), free: { B: 6 } },
      T3: { v: expect.any(String), free: { B: 6 } },
      GA1: { v: expect.any(String), free: { C: 150 } },
    });
    ok(await one.createHold({ seats: ['S1-1-3', 'S1-1-8', 'T1-1'] }, fresh()));
    const sections = ok(await two.readAvailability()).sections;
    expect(sections.S1?.free).toStrictEqual({ A: 7, P: 6, R: 1 });
    expect(sections.T1?.free).toStrictEqual({ B: 5, P: 0 });
  });
});

describe('the controls', () => {
  it('takeAsOther takes free seats for good, as sold to another buyer', async () => {
    const { service, one, advance } = rig({ chart: MIXED, lifetimesMs: FRESH });
    service.takeAsOther(['S1-1-4', 'T3-6']);
    expect(await one.createHold({ seats: ['T3-6'] }, fresh())).toStrictEqual({ ok: false, code: 'SEAT_NOT_AVAILABLE', seats: ['T3-6'] });
    advance(100_000 * SECOND);
    expect(takenIds(await one.readSectionTaken('S1'))).toStrictEqual(['S1-1-4']);
    expect(takenIds(await one.readSectionTaken('T3'))).toStrictEqual(['T3-6']);
  });

  it('takeAsOther of a seat a subject holds throws, and takes none of the seats it was given', async () => {
    const { service, one, two, advance } = rig({ lifetimesMs: FRESH });
    ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    const booked = ok(await two.createHold({ seats: ['S1-A-4'] }, fresh()));
    service.book(booked.holdId);
    service.takeAsOther(['S1-A-5']);
    for (const seat of ['S1-A-3', 'S1-A-4', 'S1-A-5']) {
      expect(() => service.takeAsOther(['S1-B-1', seat]), seat).toThrow(seat);
    }
    expect(() => service.takeAsOther(['S1-B-2', 'S1-B-2'])).toThrow('S1-B-2');
    expect(takenIds(await service.adapter('buyer-3').readSectionTaken('S1'))).toStrictEqual(['S1-A-3', 'S1-A-4', 'S1-A-5']);
    // Once the hold has lapsed its seat is free, and may be taken.
    advance(600 * SECOND);
    service.takeAsOther(['S1-A-3']);
    expect(takenIds(await one.readSectionTaken('S1'))).toStrictEqual(['S1-A-3', 'S1-A-4', 'S1-A-5']);
  });

  it('takeAsOther of an id that is not a seat of the chart throws', () => {
    const { service } = rig({ chart: HALL });
    for (const id of ['S1', 'S1-A', 'GA1', 'nope', 'constructor']) expect(() => service.takeAsOther([id]), id).toThrow(id);
    expect(() => service.takeAsOther('S1-A-3' as unknown as string[])).toThrow(TypeError);
  });

  it('lock and book throw for a hold that is unknown or has ended; a second lock or book changes nothing', async () => {
    const { service, one, advance } = rig();
    expect(() => service.lock('hold-9')).toThrow('hold-9');
    expect(() => service.book('hold-9')).toThrow('hold-9');
    const released = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    ok(await one.releaseHold(released.holdId, fresh()));
    expect(() => service.lock(released.holdId)).toThrow(/released/);
    expect(() => service.book(released.holdId)).toThrow(/released/);
    const booked = ok(await one.createHold({ seats: ['S1-A-4'] }, fresh()));
    service.book(booked.holdId);
    service.book(booked.holdId);
    expect(() => service.lock(booked.holdId)).toThrow(/booked/);
    const lapsed = ok(await one.createHold({ seats: ['S1-A-5'] }, fresh()));
    advance(600 * SECOND);
    expect(() => service.lock(lapsed.holdId)).toThrow(/lapsed/);
    expect(() => service.book(lapsed.holdId)).toThrow(/lapsed/);
    const locked = ok(await one.createHold({ seats: ['S1-A-6'] }, fresh()));
    service.lock(locked.holdId);
    service.book(locked.holdId);
    expect(ok(await one.readHold(locked.holdId)).state).toBe('booked');
  });
});

describe('readCurrentHold: the live hold of the buyer', () => {
  /** The answer of `readCurrentHold`, which the mock's adapters have unless they are told otherwise. */
  const current = async (adapter: SeatingAdapter): Promise<Hold | null> => {
    if (adapter.readCurrentHold === undefined) throw new Error('the adapter has no readCurrentHold');
    return ok(await adapter.readCurrentHold());
  };

  it('answers null for a buyer who has none, and the hold as readHold answers it for one who has', async () => {
    const { service, one, two, advance } = rig();
    expect(await one.readCurrentHold?.()).toStrictEqual({ ok: true, value: null });
    const hold = ok(await one.createHold({ seats: ['S1-B-1', 'S1-B-2'] }, fresh()));
    advance(5 * SECOND);
    const answer = await current(one);
    expect(answer).toStrictEqual(ok(await one.readHold(hold.holdId)));
    expect(answer?.now).toBe(T0S + 5);
    // It is the buyer's own: another buyer has none, and another window of the buyer has the same.
    expect(await current(two)).toBeNull();
    expect((await current(service.adapter('buyer-1')))?.holdId).toBe(hold.holdId);
    expect(service.calls.filter((call) => call.method === 'readCurrentHold').map((call) => call.args)).toStrictEqual([[], [], [], []]);
  });

  it('answers the locked hold, the newer of two holds, and null once the hold is released, lapsed or booked', async () => {
    const { service, one, advance } = rig();
    const first = ok(await one.createHold({ seats: ['S1-B-1'] }, fresh()));
    const second = ok(await one.createHold({ seats: ['S1-B-2'] }, fresh()));
    expect(second.holdId).not.toBe(first.holdId);
    expect((await current(one))?.holdId).toBe(second.holdId);
    service.lock(second.holdId);
    expect((await current(one))?.state).toBe('locked');
    ok(await one.releaseHold(second.holdId, fresh()));
    expect(await current(one)).toBeNull();
    ok(await one.createHold({ seats: ['S1-B-3'] }, fresh()));
    advance(600 * SECOND);
    expect(await current(one)).toBeNull();
    const fourth = ok(await one.createHold({ seats: ['S1-B-3'] }, fresh()));
    service.book(fourth.holdId);
    expect(await current(one)).toBeNull();
  });

  it('makes nothing and changes nothing: no hold, no version, no time', async () => {
    const { one, two } = rig({ lifetimesMs: FRESH });
    await current(one);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([]);
    const hold = ok(await one.createHold({ seats: ['S1-B-1'] }, fresh()));
    await current(one);
    await current(one);
    expect(ok(await one.readHold(hold.holdId))).toStrictEqual(hold);
  });

  it('carries the token of the session like the other hold calls, and can be made to fail', async () => {
    const { service, one } = rig();
    service.failNext('readCurrentHold', { ok: false, code: 'SEATING_BUSY' });
    expect(await one.readCurrentHold?.()).toStrictEqual({ ok: false, code: 'SEATING_BUSY' });
    expect(await one.readCurrentHold?.()).toStrictEqual({ ok: true, value: null });
    // A session that could not be renewed refuses the next hold call, this one included.
    service.failNext('refreshSession', { ok: false, code: 'SESSION_INVALID' });
    await one.refreshSession?.();
    expect(await one.readCurrentHold?.()).toStrictEqual({ ok: false, code: 'SESSION_INVALID' });
  });

  it('with currentHold false the adapter leaves it out, and failNext refuses it', () => {
    const { service, one } = rig({ currentHold: false });
    expect(one.readCurrentHold).toBeUndefined();
    expect('readCurrentHold' in one).toBe(false);
    expect(() => service.failNext('readCurrentHold', { ok: false, code: 'NETWORK' })).toThrow(TypeError);
    expect(() => createMockService({ chart: THEATRE, now: () => T0, currentHold: 'no' as unknown as boolean })).toThrow(TypeError);
  });
});

describe('failNext', () => {
  it('failNext makes exactly one call fail', async () => {
    const busy = { ok: false as const, code: 'SEATING_BUSY' };
    type Scenario = (adapter: SeatingAdapter, map: MapDocument, hold: Hold) => Promise<AdapterResult<unknown>>;
    const scenarios: Record<Exclude<keyof SeatingAdapter, 'refreshSession'>, Scenario> = {
      readMap: (adapter) => adapter.readMap(),
      readChart: (adapter, map) => adapter.readChart(map),
      readChartSection: async (adapter, map) => (adapter.readChartSection === undefined ? { ok: false, code: 'MISSING' } : adapter.readChartSection(map, 'S1')),
      readAvailability: (adapter) => adapter.readAvailability(),
      readSectionTaken: (adapter) => adapter.readSectionTaken('S1'),
      createHold: (adapter) => adapter.createHold({ seats: ['S1-B-1'] }, fresh()),
      changeHold: (adapter, _map, hold) => adapter.changeHold(hold.holdId, { version: 0, remove: { seats: ['S1-A-3'] } }, fresh()),
      releaseHold: (adapter, _map, hold) => adapter.releaseHold(hold.holdId, fresh()),
      readHold: (adapter, _map, hold) => adapter.readHold(hold.holdId),
      readCurrentHold: async (adapter) => (adapter.readCurrentHold === undefined ? { ok: false, code: 'MISSING' } : adapter.readCurrentHold()),
    };
    for (const [method, call] of Object.entries(scenarios)) {
      const { service, one } = rig({ split: true });
      const map = ok(await one.readMap());
      const hold = ok(await one.createHold({ seats: ['S1-A-3', 'S1-A-4'] }, fresh()));
      service.failNext(method as keyof SeatingAdapter, busy);
      expect(await call(one, map, hold), method).toStrictEqual(busy);
      expect((await call(one, map, hold)).ok, method).toBe(true);
    }
  });

  it('a call that failed was not carried out', async () => {
    const { service, one, two } = rig({ lifetimesMs: FRESH });
    service.failNext('createHold', { ok: false, code: 'INTERNAL_ERROR' });
    expect((await one.createHold({ seats: ['S1-A-3'] }, fresh())).ok).toBe(false);
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([]);
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    service.failNext('changeHold', { ok: false, code: 'SEATING_BUSY' });
    expect((await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), fresh())).ok).toBe(false);
    service.failNext('releaseHold', { ok: false, code: 'SEATING_BUSY' });
    expect((await one.releaseHold(hold.holdId, fresh())).ok).toBe(false);
    expect(ok(await one.readHold(hold.holdId))).toMatchObject({ state: 'active', version: 0, seats: [{ seatId: 'S1-A-3' }] });
  });

  it("failNext is the service's: the next call of that method fails whichever subject makes it, and no other service is touched", async () => {
    const { service, one, two } = rig();
    const other = rig();
    service.failNext('readMap', { ok: false, code: 'SEATING_BUSY' });
    expect((await other.one.readMap()).ok).toBe(true);
    expect(await two.readMap()).toStrictEqual({ ok: false, code: 'SEATING_BUSY' });
    expect((await one.readMap()).ok).toBe(true);
  });

  it('two failNext of one method make the next two calls fail, in the order they were given', async () => {
    const { service, one } = rig();
    service.failNext('createHold', { ok: false, code: 'SEATING_BUSY' });
    service.failNext('createHold', { ok: false, code: 'SESSION_INVALID' });
    expect(await one.createHold({ seats: ['S1-A-3'] }, fresh())).toStrictEqual({ ok: false, code: 'SEATING_BUSY' });
    expect(await one.createHold({ seats: ['S1-A-3'] }, fresh())).toStrictEqual({ ok: false, code: 'SESSION_INVALID' });
    expect((await one.createHold({ seats: ['S1-A-3'] }, fresh())).ok).toBe(true);
  });

  it('failNext can answer HOLD_ENDED on a create, which the mock never answers by itself', async () => {
    const { service, one } = rig();
    service.failNext('createHold', { ok: false, code: 'HOLD_ENDED' });
    expect(await one.createHold({ seats: ['S1-A-3'] }, fresh())).toStrictEqual({ ok: false, code: 'HOLD_ENDED' });
    expect((await one.createHold({ seats: ['S1-A-3'] }, fresh())).ok).toBe(true);
  });

  it('failNext can answer HOLD_RATE_LIMITED with retryAfterSec, which the mock never answers by itself', async () => {
    const { service, one } = rig();
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    // However many changes are made, the mock limits none: fourteen here, one after another.
    let version = 0;
    for (const seat of range('S1-B-', 1, 7)) {
      ok(await one.changeHold(hold.holdId, add(version, { seats: [seat] }), fresh()));
      version += 1;
    }
    for (const seat of range('S1-B-', 1, 7)) {
      ok(await one.changeHold(hold.holdId, { version, remove: { seats: [seat] } }, fresh()));
      version += 1;
    }
    expect(version).toBe(14);
    service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 30 });
    expect(await one.changeHold(hold.holdId, add(14, { seats: ['S1-A-4'] }), fresh())).toStrictEqual({ ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 30 });
    expect(ok(await one.changeHold(hold.holdId, add(14, { seats: ['S1-A-4'] }), fresh())).version).toBe(15);
  });

  it('failNext can answer SESSION_INVALID, which the mock never answers by itself', async () => {
    const { service, one, advance } = rig();
    // However long a buyer waits, a session does not run out here.
    advance(100_000 * SECOND);
    expect((await one.createHold({ seats: ['S1-A-3'] }, fresh())).ok).toBe(true);
    service.failNext('createHold', { ok: false, code: 'SESSION_INVALID' });
    expect(await one.createHold({ seats: ['S1-A-4'] }, fresh())).toStrictEqual({ ok: false, code: 'SESSION_INVALID' });
    await one.refreshSession?.();
    expect(seatIds(ok(await one.createHold({ seats: ['S1-A-4'] }, fresh())))).toStrictEqual(['S1-A-4']);
  });

  it('a refresh that failed resolves all the same, and the next hold call of that adapter is refused with what it was given', async () => {
    const { service, one, two } = rig();
    service.failNext('refreshSession', { ok: false, code: 'SESSION_INVALID' });
    const refresh = one.refreshSession;
    if (refresh === undefined) throw new Error('the mock has refreshSession');
    await expect(refresh()).resolves.toBeUndefined();
    // The three documents carry no token; another adapter has a session of its own.
    expect((await one.readMap()).ok).toBe(true);
    expect((await one.readSectionTaken('S1')).ok).toBe(true);
    expect((await two.createHold({ seats: ['S1-A-9'] }, fresh())).ok).toBe(true);
    expect(await one.createHold({ seats: ['S1-A-3'] }, fresh())).toStrictEqual({ ok: false, code: 'SESSION_INVALID' });
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    await refresh();
    expect(ok(await one.readHold(hold.holdId)).state).toBe('active');
  });

  it('the answer is the code and those of the eight fields it was given, checked and copied when it is given', async () => {
    const { service, one } = rig();
    const given = { ok: false as const, code: 'SEAT_NOT_AVAILABLE', detail: 'not copied', seats: ['S1-A-3'], area: 'GA1', holdId: 'h', expiresAt: 1, now: 2, max: 3, version: 4, retryAfterSec: 5 };
    service.failNext('createHold', given);
    given.seats.push('S1-A-4');
    expect(await one.createHold({ seats: ['S1-A-3'] }, fresh())).toStrictEqual({
      ok: false,
      code: 'SEAT_NOT_AVAILABLE',
      seats: ['S1-A-3'],
      area: 'GA1',
      holdId: 'h',
      expiresAt: 1,
      now: 2,
      max: 3,
      version: 4,
      retryAfterSec: 5,
    });
    const wrong = (result: Record<string, unknown>) => () => service.failNext('createHold', result as { ok: false; code: string });
    expect(wrong({ ok: false, code: 'X', seats: 'S1-A-3' })).toThrow(TypeError);
    expect(wrong({ ok: false, code: 'X', seats: [1] })).toThrow(TypeError);
    expect(wrong({ ok: false, code: 'X', area: 1 })).toThrow(TypeError);
    expect(wrong({ ok: false, code: 'X', max: '8' })).toThrow(TypeError);
    expect(wrong({ ok: false, code: 'X', now: Number.NaN })).toThrow(TypeError);
    expect(wrong({ ok: true, code: 'X' })).toThrow(TypeError);
    expect(wrong({ ok: false, code: 1 })).toThrow(TypeError);
    expect(() => service.failNext('nope' as keyof SeatingAdapter, { ok: false, code: 'X' })).toThrow(TypeError);
    // Nothing that was refused was queued.
    expect((await one.createHold({ seats: ['S1-A-3'] }, fresh())).ok).toBe(true);
  });
});

describe('calls', () => {
  it('calls records every call in order, as copies that a test cannot change and that do not change with the request', async () => {
    const { service, one, two } = rig({ split: true });
    const map = ok(await one.readMap());
    const request = { seats: ['S1-A-3'] };
    const controller = new AbortController();
    const hold = ok(await one.createHold(request, { idempotencyKey: 'k-1', signal: controller.signal }));
    request.seats.push('S1-A-4');
    await two.readSectionTaken('S1');
    await two.readAvailability();
    await one.readChart(map);
    await one.readChartSection?.(map, 'S2');
    await one.changeHold(hold.holdId, add(0, { places: undefined as never, seats: ['S1-A-5'] }), { idempotencyKey: 'k-2' });
    await one.readHold(hold.holdId);
    await one.releaseHold(hold.holdId, { idempotencyKey: 'k-3' });
    await one.refreshSession?.();
    expect(service.calls).toStrictEqual([
      { method: 'readMap', args: [] },
      { method: 'createHold', args: [{ seats: ['S1-A-3'] }, { idempotencyKey: 'k-1' }] },
      { method: 'readSectionTaken', args: ['S1'] },
      { method: 'readAvailability', args: [] },
      { method: 'readChart', args: [map] },
      { method: 'readChartSection', args: [map, 'S2'] },
      // As JSON sends it: a key without a value is not there.
      { method: 'changeHold', args: [hold.holdId, { version: 0, add: { seats: ['S1-A-5'] } }, { idempotencyKey: 'k-2' }] },
      { method: 'readHold', args: [hold.holdId] },
      { method: 'releaseHold', args: [hold.holdId, { idempotencyKey: 'k-3' }] },
      { method: 'refreshSession', args: [] },
    ]);
    // The hold held what was sent, not what the request says now.
    expect(ok(await one.readHold(hold.holdId)).state).toBe('released');
    expect(service.calls[1]?.args[0]).toStrictEqual({ seats: ['S1-A-3'] });
    const record = service.calls[1];
    if (record === undefined) throw new Error('a record');
    expect(() => record.args.push('more')).toThrow(TypeError);
    expect(() => (record.args[0] as { seats: string[] }).seats.push('more')).toThrow(TypeError);
    expect(() => {
      (record as { method: string }).method = 'readMap';
    }).toThrow(TypeError);
    // The list is the test's to empty.
    service.calls.length = 0;
    await one.readMap();
    expect(service.calls).toStrictEqual([{ method: 'readMap', args: [] }]);
  });

  it('every answer is frozen and shares nothing with the state of the mock', async () => {
    const { one } = rig();
    const answer = await one.createHold({ seats: ['S1-A-3'] }, fresh());
    const hold = ok(answer);
    expect(Object.isFrozen(answer)).toBe(true);
    expect(() => hold.seats.push({ seatId: 'S1-A-4', section: 'Stalls', row: 'A', seat: '4', category: 'A' })).toThrow(TypeError);
    expect(Object.isFrozen(ok(await one.readAvailability()).sections.S1?.free)).toBe(true);
    expect(Object.isFrozen(ok(await one.readSectionTaken('S1')).taken)).toBe(true);
    expect(Object.isFrozen(ok(await one.readMap()).categories.A)).toBe(true);
    expect(seatIds(ok(await one.readHold(hold.holdId)))).toStrictEqual(['S1-A-3']);
  });
});

describe('time, latency and signals', () => {
  it('latencyMs delays every answer, and a call is carried out when it arrives, as it was sent', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0 + 500);
    const service = createMockService({ chart: THEATRE, now: () => Date.now(), latencyMs: 1500 });
    const one = service.adapter('buyer-1');
    let settled = false;
    const request = { seats: ['S1-A-3'] };
    const pending = one.createHold(request, fresh()).then((answer) => {
      settled = true;
      return answer;
    });
    request.seats[0] = 'S1-A-9';
    expect(service.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1499);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const hold = ok(await pending);
    expect(seatIds(hold)).toStrictEqual(['S1-A-3']);
    // It arrived at T0 + 2,000 ms.
    expect(hold).toMatchObject({ now: T0S + 2, expiresAt: T0S + 602 });
    const read = one.readMap();
    await vi.advanceTimersByTimeAsync(1500);
    expect((await read).ok).toBe(true);
    const refresh = one.refreshSession?.();
    await vi.advanceTimersByTimeAsync(1500);
    await expect(refresh).resolves.toBeUndefined();
  });

  it('a call given up through its signal answers NETWORK and is not carried out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    const service = createMockService({ chart: THEATRE, now: () => Date.now(), latencyMs: 100, lifetimesMs: FRESH });
    const one = service.adapter('buyer-1');
    const taken = async (): Promise<string[]> => {
      const read = service.adapter('buyer-2').readSectionTaken('S1');
      await vi.advanceTimersByTimeAsync(100);
      return [...ok(await read).taken].sort();
    };
    // Given up on the way.
    const during = new AbortController();
    const pending = one.createHold({ seats: ['S1-A-3'] }, { idempotencyKey: 'k', signal: during.signal });
    await vi.advanceTimersByTimeAsync(50);
    during.abort();
    expect(await pending).toStrictEqual({ ok: false, code: 'NETWORK' });
    await vi.advanceTimersByTimeAsync(100);
    expect(await taken()).toStrictEqual([]);
    // Given up before it was sent: the next failure is not spent on it.
    const before = new AbortController();
    before.abort();
    service.failNext('createHold', { ok: false, code: 'SEATING_BUSY' });
    expect(await one.createHold({ seats: ['S1-A-3'] }, { idempotencyKey: 'k', signal: before.signal })).toStrictEqual({ ok: false, code: 'NETWORK' });
    expect(await taken()).toStrictEqual([]);
    const busy = one.createHold({ seats: ['S1-A-3'] }, fresh());
    await vi.advanceTimersByTimeAsync(100);
    expect(await busy).toStrictEqual({ ok: false, code: 'SEATING_BUSY' });
    // A signal that is never used changes nothing.
    const unused = one.createHold({ seats: ['S1-A-3'] }, { idempotencyKey: 'k2', signal: new AbortController().signal });
    await vi.advanceTimersByTimeAsync(100);
    expect(seatIds(ok(await unused))).toStrictEqual(['S1-A-3']);
  });

  it('with no latency a call given up before it is sent answers NETWORK too', async () => {
    const { one, two } = rig({ lifetimesMs: FRESH });
    const controller = new AbortController();
    controller.abort();
    expect(await one.createHold({ seats: ['S1-A-3'] }, { idempotencyKey: 'k', signal: controller.signal })).toStrictEqual({ ok: false, code: 'NETWORK' });
    expect(takenIds(await two.readSectionTaken('S1'))).toStrictEqual([]);
  });

  it('no method throws or rejects, whatever it is handed', async () => {
    const { one } = rig({ split: true });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const throwing = {
      get seats(): string[] {
        throw new Error('a getter that throws');
      },
    };
    const hostile: unknown[] = [
      undefined,
      null,
      1,
      'S1-A-3',
      [],
      {},
      cyclic,
      throwing,
      { seats: 'S1-A-3' },
      { seats: [] },
      { seats: [1] },
      { seats: ['S1-A-3', 'S1-A-3'] },
      { seats: ['S1-A-3'], places: { areaId: 'GA1', quantity: 1 } },
      { seats: ['S1-A-3'], extra: true },
      { places: { areaId: 'GA1' } },
      { bestAvailable: { category: 'A', quantity: 1, more: 1 } },
      { version: 0 },
      { version: -1, add: { seats: ['S1-A-3'] } },
      { version: 0.5, add: { seats: ['S1-A-3'] } },
      { version: '0', add: { seats: ['S1-A-3'] } },
      { version: 0, add: { seats: ['S1-A-3'] }, remove: { seats: ['S1-A-3'] } },
      { version: 0, remove: { bestAvailable: { category: 'A', quantity: 1 } } },
      { version: 0, remove: { seats: ['S1-A-3'], places: { areaId: 'GA1', quantity: 1 } } },
    ];
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    for (const value of hostile) {
      const shown = (() => {
        try {
          return JSON.stringify(value) ?? String(value);
        } catch {
          return 'a value with no JSON';
        }
      })();
      expect(await one.createHold(value as CreateHoldRequest, fresh()), shown).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
      expect(await one.changeHold(hold.holdId, value as ChangeHoldRequest, fresh()), shown).toStrictEqual({ ok: false, code: 'BAD_REQUEST' });
      if (typeof value !== 'string') {
        expect(await one.readHold(value as string), shown).toStrictEqual({ ok: false, code: 'HOLD_NOT_FOUND' });
        expect(await one.releaseHold(value as string, value as CallOptions), shown).toStrictEqual({ ok: false, code: 'HOLD_NOT_FOUND' });
        expect(await one.readSectionTaken(value as string), shown).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
      }
      expect(await one.readChart(value as MapDocument), shown).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
      expect(await one.readChartSection?.(value as MapDocument, value as string), shown).toStrictEqual({ ok: false, code: 'NOT_FOUND' });
      expect((await one.createHold({ seats: ['S1-A-5'] }, value as CallOptions)).ok, shown).toBe(true);
    }
  });

  it('a clock that fails is INTERNAL_ERROR, and no call rejects', async () => {
    let broken = false;
    const service = createMockService({
      chart: THEATRE,
      now: () => {
        if (broken) throw new Error('the clock failed');
        return T0;
      },
    });
    const one = service.adapter('buyer-1');
    const hold = ok(await one.createHold({ seats: ['S1-A-3'] }, fresh()));
    broken = true;
    const internal = { ok: false, code: 'INTERNAL_ERROR' };
    expect(await one.readMap()).toStrictEqual(internal);
    expect(await one.readAvailability()).toStrictEqual(internal);
    expect(await one.readSectionTaken('S1')).toStrictEqual(internal);
    expect(await one.createHold({ seats: ['S1-A-4'] }, fresh())).toStrictEqual(internal);
    expect(await one.changeHold(hold.holdId, add(0, { seats: ['S1-A-4'] }), fresh())).toStrictEqual(internal);
    expect(await one.releaseHold(hold.holdId, fresh())).toStrictEqual(internal);
    expect(await one.readHold(hold.holdId)).toStrictEqual(internal);
    const nan = createMockService({ chart: THEATRE, now: () => Number.NaN }).adapter('buyer-1');
    expect(await nan.readHold('hold-1')).toStrictEqual(internal);
  });

  it('two services do not see each other', async () => {
    const first = rig({ lifetimesMs: FRESH });
    const second = rig({ lifetimesMs: FRESH });
    const hold = ok(await first.one.createHold({ seats: ['S1-A-3'] }, fresh()));
    first.service.setState('closed');
    first.service.takeAsOther(['S1-A-4']);
    first.service.failNext('readMap', { ok: false, code: 'SEATING_BUSY' });
    expect(ok(await second.one.readMap()).state).toBe('on_sale');
    expect(takenIds(await second.one.readSectionTaken('S1'))).toStrictEqual([]);
    const theirs = ok(await second.one.createHold({ seats: ['S1-A-3', 'S1-A-4'] }, fresh()));
    // Each service makes its own holds; with one seed, two services make the same ids.
    expect(theirs.holdId).toBe(hold.holdId);
    expect(ok(await first.one.readHold(hold.holdId)).seats.map((seat) => seat.seatId)).toStrictEqual(['S1-A-3']);
    expect(second.service.calls.map((call) => call.method)).toStrictEqual(['readMap', 'readSectionTaken', 'createHold']);
  });

  it('the mock reads no clock, no randomness and no crypto of the platform, and keeps nothing at the level of a module', () => {
    for (const file of ['service.ts', 'best-available.ts', 'sha256.ts', 'index.ts']) {
      const text = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(text, file).not.toMatch(/\bDate\b|Math\.random|performance\.|getRandomValues|randomUUID|\bcrypto\b|\bsubtle\b/);
      expect(text, file).not.toMatch(/^(?:export )?(?:let|var) /m);
      expect(text, file).not.toMatch(/^(?:export )?const \w+(?::[^=]+)? = new (?:Map|Set|WeakMap|Array)\b/m);
    }
  });
});
