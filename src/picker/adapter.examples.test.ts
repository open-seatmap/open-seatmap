// `adapter.examples.json`, published as `open-seatmap/adapter-examples.json`:
// one example of every document, answer, request body and refusal of
// `docs/adapter.md`, as it is on the wire. Each is held here to the type of
// `adapter.ts` it is an example of, to what the store reads (`documents.ts`),
// and each refusal to the table of codes: so that a host's test can compare
// the shapes it meets with these, and the day a name of the adapter changes,
// this file has to change with it.

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AdapterResult, AvailabilityDocument, ChangeHoldRequest, CreateHoldRequest, Hold, MapDocument, MapState, SectionTakenDocument } from './adapter';
import { PICKER_CODES, SERVICE_CODES, actionFor } from './codes';
import { UNREADABLE, readAvailabilityDocument, readHoldDocument, readMapDocument, readRefusal, readReleased, readSectionTakenDocument } from './documents';
import examples from './adapter.examples.json';
import { POLL_SECONDS } from './polling';

/** An example: what it is an example of, as `value`, and where it was taken from. */
interface Example<T> {
  source: 'recorded' | 'published';
  value: T;
}

/** The body of a refusal on the wire: the code as `detail`, and the fields that come beside it. */
interface RefusalBody {
  detail: string;
  seats?: string[];
  area?: string;
  holdId?: string;
  expiresAt?: number;
  now?: number;
  max?: number;
  version?: number;
  retryAfterSec?: number;
}

// Each example assigned to the type of the adapter it is an example of: a field of another type does not type-check
// (`npm run typecheck`), besides failing the checks below.
const _map: MapDocument = examples.documents.map.value;
const _availability: AvailabilityDocument = examples.documents.availability.value;
const _taken: SectionTakenDocument = examples.documents.sectionTaken.value;
const _holds: Hold[] = [examples.holds.withSeats.value, examples.holds.withPlaces.value];
const _creates: CreateHoldRequest[] = [
  examples.requests['createHold.seats'].value,
  examples.requests['createHold.places'].value,
  examples.requests['createHold.bestAvailable'].value,
  examples.requests['createHold.bestAvailableWithWheelchairSpaces'].value,
];
const _changes: ChangeHoldRequest[] = [examples.requests['changeHold.add'].value, examples.requests['changeHold.removeSeats'].value, examples.requests['changeHold.removePlaces'].value];
const _releases: { released: boolean; state?: string }[] = [examples.releases.released.value, examples.releases.booked.value];
const _refusals: RefusalBody[] = Object.values(examples.refusals).map((example) => example.value);
void [_map, _availability, _taken, _holds, _creates, _changes, _releases, _refusals];

/**
 * The table of codes as `docs/adapter.md` has it, written out a third time: the codes a service answers, what each
 * carries, and its action. `seats|area` is one of the two.
 */
const TABLE: Record<string, { carries: string[]; action: string }> = {
  SEAT_NOT_AVAILABLE: { carries: ['seats|area'], action: 'mark-taken' },
  NOT_ON_SALE: { carries: [], action: 'view-only' },
  HOLD_IN_PAYMENT: { carries: ['holdId', 'expiresAt', 'now'], action: 'show-other-hold' },
  HOLD_LIMIT_REACHED: { carries: ['max'], action: 'revert' },
  COMPANION_NEEDS_WHEELCHAIR: { carries: ['seats'], action: 'reread-map' },
  HOLD_LOCKED: { carries: [], action: 'freeze' },
  HOLD_ENDED: { carries: [], action: 'restart' },
  HOLD_CHANGED: { carries: ['version'], action: 'reread-and-repeat' },
  HOLD_RATE_LIMITED: { carries: ['retryAfterSec'], action: 'wait' },
  SESSION_INVALID: { carries: [], action: 'refresh-session' },
  HOLD_NOT_FOUND: { carries: [], action: 'forget' },
  HOLD_NOT_YOURS: { carries: [], action: 'forget' },
  SEATING_BUSY: { carries: [], action: 'resend' },
  BAD_REQUEST: { carries: [], action: 'reject' },
  NOT_FOUND: { carries: [], action: 'unavailable' },
  ORIGIN_REFUSED: { carries: [], action: 'stop' },
  INTERNAL_ERROR: { carries: [], action: 'fault' },
};

/** The eight fields a refusal may carry, each with what it must be (`docs/adapter.md`, "Answers and refusals"). */
const FIELDS: Record<string, (value: unknown) => boolean> = {
  seats: (value) => Array.isArray(value) && value.every((seat) => typeof seat === 'string' && seat !== ''),
  area: (value) => typeof value === 'string' && value !== '',
  holdId: (value) => typeof value === 'string' && value !== '',
  expiresAt: (value) => Number.isInteger(value) && (value as number) > 0,
  now: (value) => Number.isInteger(value) && (value as number) > 0,
  max: (value) => Number.isInteger(value) && (value as number) >= 1,
  version: (value) => Number.isInteger(value) && (value as number) >= 0,
  retryAfterSec: (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0,
};

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const keysOf = (value: unknown): string[] => (isObject(value) ? Object.keys(value).sort() : []);
const isName = (value: unknown): boolean => typeof value === 'string' && value !== '';
const isWhole = (value: unknown, from: number): boolean => Number.isInteger(value) && (value as number) >= from;
const isNames = (value: unknown): boolean => Array.isArray(value) && value.every(isName);

/** Every example of the file, by its group and its name. */
const all = (): [string, unknown][] =>
  Object.entries(examples as Record<string, Record<string, unknown>>).flatMap(([group, entries]) => Object.entries(entries).map(([name, example]): [string, unknown] => [`${group}.${name}`, example]));

/** What an adapter answers for a refusal: `detail` as `code`, and those of the eight fields the body has. */
function resultOf(body: RefusalBody): AdapterResult<never> {
  const result: Record<string, unknown> = { ok: false, code: body.detail };
  for (const field of Object.keys(FIELDS)) if (own(body, field)) result[field] = (body as unknown as Record<string, unknown>)[field];
  return result as AdapterResult<never>;
}

/** A body of "Making a hold": exactly one of the three keys, each of its shape. */
function isCreate(value: unknown): boolean {
  if (!isObject(value) || Object.keys(value).length !== 1) return false;
  if (own(value, 'seats')) return isNames(value.seats) && (value.seats as unknown[]).length > 0;
  if (own(value, 'places')) return isObject(value.places) && keysOf(value.places).join() === 'areaId,quantity' && isName(value.places.areaId) && isWhole(value.places.quantity, 1);
  if (!own(value, 'bestAvailable') || !isObject(value.bestAvailable)) return false;
  const best = value.bestAvailable;
  const keys = keysOf(best).join();
  if (keys !== 'category,quantity' && keys !== 'accessible,category,quantity') return false;
  if (!isName(best.category) || !isWhole(best.quantity, 1)) return false;
  if (best.accessible === undefined) return true;
  return isObject(best.accessible) && keysOf(best.accessible).join() === 'wheelchair' && isWhole(best.accessible.wheelchair, 1) && (best.accessible.wheelchair as number) <= (best.quantity as number);
}

/** A body of "Changing a hold": a version and exactly one of `add` and `remove`. */
function isChange(value: unknown): boolean {
  if (!isObject(value) || !isWhole(value.version, 0)) return false;
  const keys = keysOf(value).join();
  if (keys === 'add,version') return isCreate(value.add);
  if (keys !== 'remove,version' || !isObject(value.remove) || Object.keys(value.remove).length !== 1) return false;
  const remove = value.remove;
  if (own(remove, 'seats')) return isNames(remove.seats) && (remove.seats as unknown[]).length > 0;
  return isObject(remove.places) && keysOf(remove.places).join() === 'areaId,quantity' && isName(remove.places.areaId) && isWhole(remove.places.quantity, 1);
}

describe('adapter.examples.json', () => {
  it('every example is its value and where it was taken from, recorded or published, and nothing more', () => {
    const found = all();
    expect(found.length).toBeGreaterThan(0);
    for (const [name, example] of found) {
      expect(keysOf(example), name).toEqual(['source', 'value']);
      expect(['recorded', 'published'], name).toContain((example as Example<unknown>).source);
    }
  });

  it('holds no null: an absent value is an absent key', () => {
    const text = readFileSync(new URL('./adapter.examples.json', import.meta.url), 'utf8');
    expect(JSON.stringify(JSON.parse(text))).not.toContain('null');
  });

  it('the map: every field of its type, the rule for accessible seats one of its two words, an interval the picker takes as it is, and no reserved field', () => {
    const map: unknown = examples.documents.map.value;
    expect(readMapDocument(map)).toBeDefined();
    if (!isObject(map) || !isObject(map.rules) || !isObject(map.categories)) throw new Error('the map is not an object');
    expect(keysOf(map)).toEqual(['categories', 'chartHash', 'chartPath', 'pollSeconds', 'rules', 'state']);
    const states: MapState[] = ['on_sale', 'paused_admissions', 'paused_holds', 'paused_payments', 'closed'];
    expect(states).toContain(map.state);
    expect(map.chartHash).toMatch(/^[0-9a-f]{64}$/);
    expect(map.chartPath).toBe(`/charts/${String(map.chartHash)}.json`);
    for (const [id, entry] of Object.entries(map.categories)) {
      expect(keysOf(entry), id).toEqual(['priceRef']);
      expect(isName((entry as Record<string, unknown>).priceRef), id).toBe(true);
    }
    expect(keysOf(map.rules)).toEqual(['accessibleSeats', 'holdSeconds', 'maxSeatsPerOrder']);
    expect(isWhole(map.rules.holdSeconds, 1)).toBe(true);
    expect(isWhole(map.rules.maxSeatsPerOrder, 1)).toBe(true);
    expect(['reserved', 'released']).toContain(map.rules.accessibleSeats);
    expect(isWhole(map.pollSeconds, POLL_SECONDS.min) && (map.pollSeconds as number) <= POLL_SECONDS.max).toBe(true);
  });

  it("availability and a section's taken seats: every section with its v and its free counts in the map's categories, and the taken seats as ids", () => {
    const availability: unknown = examples.documents.availability.value;
    expect(readAvailabilityDocument(availability)).toBeDefined();
    if (!isObject(availability) || !isObject(availability.sections)) throw new Error('availability is not an object');
    const categories = Object.keys(examples.documents.map.value.categories);
    for (const [id, entry] of Object.entries(availability.sections)) {
      expect(keysOf(entry), id).toEqual(['free', 'v']);
      const { v, free } = entry as Record<string, unknown>;
      expect(isName(v), id).toBe(true);
      if (!isObject(free)) throw new Error(`${id}: free is not an object`);
      for (const [category, count] of Object.entries(free)) {
        expect(categories, `${id} ${category}`).toContain(category);
        expect(isWhole(count, 0), `${id} ${category}`).toBe(true);
      }
    }
    const taken: unknown = examples.documents.sectionTaken.value;
    expect(readSectionTakenDocument(taken)).toBeDefined();
    expect(keysOf(taken)).toEqual(['taken', 'v']);
    expect(isName((taken as Record<string, unknown>).v)).toBe(true);
    expect(isNames((taken as Record<string, unknown>).taken)).toBe(true);
  });

  it('a hold with seats, one of them at a table and without a row, and a hold with places', () => {
    for (const [name, hold] of [['withSeats', examples.holds.withSeats.value], ['withPlaces', examples.holds.withPlaces.value]] as const) {
      expect(readHoldDocument(hold), name).toBeDefined();
      const value: unknown = hold;
      if (!isObject(value)) throw new Error(`${name} is not an object`);
      expect(isWhole(value.expiresAt, 1) && isWhole(value.now, 1), name).toBe(true);
      expect(isWhole(value.version, 0), name).toBe(true);
      for (const seat of value.seats as unknown[]) {
        const keys = keysOf(seat).join();
        expect(['category,row,seat,seatId,section', 'category,seat,seatId,section'], name).toContain(keys);
        expect(Object.values(seat as object).every(isName), name).toBe(true);
      }
      for (const places of (value.places ?? []) as unknown[]) {
        expect(keysOf(places), name).toEqual(['area', 'areaId', 'category', 'quantity']);
        const { area, areaId, category, quantity } = places as Record<string, unknown>;
        expect(isName(area) && isName(areaId) && isName(category) && isWhole(quantity, 1), name).toBe(true);
      }
    }
    const seats = examples.holds.withSeats.value.seats as { row?: string }[];
    expect(seats.some((seat) => seat.row === undefined)).toBe(true);
    expect(seats.some((seat) => seat.row !== undefined)).toBe(true);
    expect(own(examples.holds.withSeats.value, 'places')).toBe(false);
    expect(examples.holds.withPlaces.value.places.length).toBeGreaterThan(0);
  });

  it('every body of a new hold and of a change, each with exactly one of its keys', () => {
    const requests = examples.requests as Record<string, Example<unknown>>;
    expect(Object.keys(requests).sort()).toEqual([
      'changeHold.add',
      'changeHold.removePlaces',
      'changeHold.removeSeats',
      'createHold.bestAvailable',
      'createHold.bestAvailableWithWheelchairSpaces',
      'createHold.places',
      'createHold.seats',
    ]);
    for (const [name, example] of Object.entries(requests)) expect(name.startsWith('createHold.') ? isCreate(example.value) : isChange(example.value), name).toBe(true);
    // Each of the three kinds of a new hold, and each kind of a change, once at least.
    const creates = Object.entries(requests).filter(([name]) => name.startsWith('createHold.')).map(([, example]) => Object.keys(example.value as object)[0]);
    expect(new Set(creates)).toEqual(new Set(['seats', 'places', 'bestAvailable']));
    expect(keysOf(examples.requests['changeHold.removeSeats'].value.remove)).toEqual(['seats']);
    expect(keysOf(examples.requests['changeHold.removePlaces'].value.remove)).toEqual(['places']);
  });

  it("both answers of a release, as the store reads them", () => {
    expect(readReleased(examples.releases.released.value)).toEqual({ released: true });
    expect(readReleased(examples.releases.booked.value)).toEqual({ released: false, state: 'booked' });
    expect(keysOf(examples.releases.released.value)).toEqual(['released']);
    expect(keysOf(examples.releases.booked.value)).toEqual(['released', 'state']);
  });

  it('a refusal of every code a service answers, and of no other: SERVICE_CODES, each named by its key', () => {
    const refusals = examples.refusals as Record<string, Example<RefusalBody>>;
    const codes = Object.values(refusals).map((example) => example.value.detail);
    expect([...new Set(codes)].sort()).toEqual([...SERVICE_CODES].sort());
    expect(Object.keys(TABLE).sort()).toEqual([...SERVICE_CODES].sort());
    for (const [name, example] of Object.entries(refusals)) expect(name === example.value.detail || name.startsWith(`${example.value.detail}.`), name).toBe(true);
    for (const code of SERVICE_CODES) expect(own(refusals, code), code).toBe(true);
  });

  it('each refusal carries what its row of the table of codes says, each field of its type, and has the action of its row', () => {
    for (const [name, example] of Object.entries(examples.refusals as Record<string, Example<RefusalBody>>)) {
      const body: unknown = example.value;
      if (!isObject(body) || typeof body.detail !== 'string') throw new Error(`${name}: no detail`);
      const row = TABLE[body.detail];
      if (row === undefined) throw new Error(`${name}: ${body.detail} is no code of the table`);
      const carried = Object.keys(body).filter((key) => key !== 'detail').sort();
      // What it carries: every field of its row, and for SEAT_NOT_AVAILABLE one of `seats` and `area`.
      const wanted = row.carries.flatMap((field) => (field === 'seats|area' ? [carried.includes('area') ? 'area' : 'seats'] : [field])).sort();
      expect(carried, name).toEqual(wanted);
      for (const field of carried) expect([name, field, FIELDS[field]?.(body[field]) ?? false]).toEqual([name, field, true]);
      // As an adapter hands it on, and as the store reads it: by its own code, not as an answer nobody can read.
      const result = resultOf(example.value);
      expect(result, name).toStrictEqual({ ok: false, code: body.detail, ...Object.fromEntries(carried.map((field) => [field, body[field]])) });
      expect(readRefusal(result).code, name).toBe(body.detail);
      expect(readRefusal(result).code, name).not.toBe(UNREADABLE);
      expect(own(PICKER_CODES, body.detail), name).toBe(true);
      expect(actionFor(body.detail), name).toBe(row.action);
    }
    // The other hold of HOLD_IN_PAYMENT ends after the service's clock; the companion seat is named alone; and a
    // request for the best seats that found none is refused with no seat named.
    const payment = examples.refusals.HOLD_IN_PAYMENT.value;
    expect(payment.expiresAt).toBeGreaterThan(payment.now);
    expect(examples.refusals.COMPANION_NEEDS_WHEELCHAIR.value.seats).toHaveLength(1);
    expect(examples.refusals['SEAT_NOT_AVAILABLE.bestAvailable'].value.seats).toEqual([]);
  });

  it('is what the build publishes as open-seatmap/adapter-examples.json, byte for byte', () => {
    const root = new URL('../../', import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as { exports: Record<string, unknown> };
    expect(manifest.exports['./adapter-examples.json']).toBe('./dist/adapter-examples.json');
    const built = new URL('dist/adapter-examples.json', root);
    if (!existsSync(built)) throw new Error(`${built.pathname} is not there: run \`npm run build\` before the tests`);
    expect(readFileSync(built)).toEqual(readFileSync(new URL('./adapter.examples.json', import.meta.url)));
  });
});
