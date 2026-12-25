// The mock: a seating service kept in memory, behind the adapter interface of
// `src/picker/adapter.ts`, so that a picker can be tested, and shown, against
// the rules of holding seats without a server. `docs/adapter.md` says what
// each document, call, field and code means; this says what the mock does.
// It shows how a picker meets those rules, and proves nothing about any
// particular service.
//
// The chart. The mock is handed a chart and validates it. It serves the chart
// as a file whose text is the chart as `documentText` writes it (the form of
// "The bytes of a document" in `spec/v1/SPEC.md`), and `chartHash` is the
// SHA-256 of that text's UTF-8 bytes, worked out once, when the service is
// made, by the mock's own `sha256.ts`: the mock needs nothing of the platform
// for a hash, and answers the map as soon as any other document. What
// `readChart` answers is that text, read again with `parseChartBytes`, so it
// equals the chart handed in, and shares nothing with it.
//
// The categories. The mock sells the chart as the chart's own categories: the
// map document has one entry for each category of the chart, whose
// `priceRef` is `mock-` and the category's id, a reference of the mock's own
// making. A seat's category is `seatCategory` of the format.
//
// The clock. The service's clock is `options.now()` in whole seconds, rounded
// down. Every `now` and `expiresAt` it answers is on that clock. A hold is in
// time while the clock is below its `expiresAt`, and has ended when the clock
// reaches it. A document's lifetime is counted in milliseconds of `now()`.
// The clock is taken to move forward.
//
// See `MockOptions`, `MockService` and `createMockService` for the rest: what
// the mock keeps, what a service answers that the mock answers only when a
// test asks, and the choices of this mock, on which a picker must not lean.

import {
  documentText,
  parseChartBytes,
  seatCategory,
  splitChart,
  validateChart,
  type Area,
  type Chart,
  type ChartIndex,
  type Row,
  type Seat,
  type Section,
  type SectionDocument,
  type Table,
} from '../format/index';
import type {
  AdapterResult,
  AvailabilityDocument,
  HeldPlaces,
  HeldSeat,
  Hold,
  MapDocument,
  MapState,
  SeatingAdapter,
  SectionTakenDocument,
} from '../picker/adapter';
import { companionsNewlyAlone } from '../picker/accessible';
import { bestAvailable } from './best-available';
import { sha256 } from './sha256';

/** What a mock service is made from. */
export interface MockOptions {
  /** The chart the event is sold on. It is validated, and an invalid chart throws. The mock keeps a copy of its own. */
  chart: Chart;
  /**
   * Whether the chart is served split, as an index and one document for each
   * section, which are exactly `splitChart`'s. The map document then names
   * `chartIndexPath`, `readChart` answers the index for it, and the adapters
   * have `readChartSection`. Default `false`: the map names no index, and the
   * adapters leave `readChartSection` out, as an adapter that never answers
   * an index does.
   */
  split?: boolean;
  /** The time now, in milliseconds since the epoch. The mock reads no other clock. */
  now: () => number;
  /**
   * How long every call takes to be answered, in milliseconds, through
   * `setTimeout`, so that a test moves it with fake timers. A call is
   * recorded when it is made and carried out when it arrives, after this
   * long, by the clock of then. Default 0: no timer, and a write is carried
   * out before the call returns its promise.
   */
  latencyMs?: number;
  /**
   * How long a document is served before it is built again, in milliseconds
   * of `now()`: the map, availability, and the taken seats of each section,
   * each of its own. Default `{ map: 5000, availability: 2000, section: 2000 }`.
   */
  lifetimesMs?: { map: number; availability: number; section: number };
  /** The map document's `pollSeconds`. Default 2. */
  pollSeconds?: number;
  /**
   * The rules the mock keeps, which the map document gives. Default
   * `{ holdSeconds: 600, maxSeatsPerOrder: 8 }`. Whatever `maxSeatsPerOrder`
   * says, a hold never holds more than 20 seats and places together: a
   * larger rule shows in the map document, and a hold meets
   * `HOLD_LIMIT_REACHED` with `max: 20`.
   *
   * `accessibleSeats` is the rule of the event for the seats its chart flags
   * `wheelchair` and `companion`. `reserved`, and left out: a request for the
   * best seats is given none of them unless it asks for wheelchair spaces,
   * and a companion seat is held only with a wheelchair space of its row or
   * table. `released`: they are chosen and held like any seat. The map
   * document carries the rule when it was given here, or set since with
   * `setAccessibleSeats`, and leaves it out when it was not, as a service
   * may: a picker reads a map without it as `reserved`.
   */
  rules?: { holdSeconds: number; maxSeatsPerOrder: number; accessibleSeats?: 'reserved' | 'released' };
  /**
   * The buyer's limit: the most seats and places one hold of any buyer may
   * have, which `HOLD_LIMIT_REACHED` gives as `max`. A service may hold a
   * buyer to less than the map's `maxSeatsPerOrder`, and a picker reads the
   * limit it met from the refusal; this lets a test show that. A limit above
   * the rule is the rule. Default: the rule.
   */
  buyerLimit?: number;
  /**
   * What the mock's ids and orders are made from: a hold's id, and the order
   * of a section's `taken`. They look like a service's, long and in no
   * order, and they are the same from run to run for one seed, so that tests
   * stay the same. Two services with one seed make the same ids. Default
   * `'mock'`.
   */
  seed?: string;
  /**
   * Whether a write that repeats the idempotency key of an earlier write gets
   * that write's answer again and changes nothing. A key is one buyer's and
   * one method's. The body is not compared: the same key with another body
   * gets the first answer, and the new body is dropped. A refusal is kept
   * too, so a corrected body under the same key is refused again. A write
   * without a key is carried out. An answer that did not come from carrying
   * the call out (one of `failNext`, or one for a call given up) is not kept
   * under its key. Default `false`: a repeated key is not recognised, as by a
   * service that accepts the header without acting on it. Then a repeated
   * `createHold` makes a second hold that replaces the first, and a repeated
   * `changeHold` meets `HOLD_CHANGED`.
   */
  honourIdempotencyKey?: boolean;
  /**
   * Whether the adapters have `readCurrentHold`, which answers the buyer's
   * live hold. Default `true`. `false`: the adapters leave it out, as an
   * adapter does whose service cannot answer it, so that a picker's
   * behaviour without it can be tested.
   */
  currentHold?: boolean;
}

/** A mock service: adapters for buyers, and the controls of a test. */
export interface MockService {
  /**
   * An adapter for one buyer, the subject: what the session of that buyer
   * would be. Two adapters of one subject are two windows of one buyer, and
   * share the buyer's holds. Each adapter has all eleven methods, but
   * `readChartSection` only when the service is split, and `readCurrentHold`
   * unless `options.currentHold` is `false`. It never throws and
   * never rejects: whatever it is handed, it answers a result. Each call
   * reads what it was handed as JSON would send it, when it is made. Every
   * answer is frozen, so a picker that changes what it was answered fails
   * here, where an adapter that parses each answer anew would let it pass.
   *
   * @throws {TypeError} when `subject` is not a string that is not empty.
   */
  adapter(subject: string): SeatingAdapter;
  /**
   * Sets the state of the map. Any state but `on_sale`, one a later release
   * may add included, refuses a take (`createHold`, and a `changeHold` that
   * adds) with `NOT_ON_SALE` at once. A remove, a release and a read are
   * answered in every state. The map document shows the state when it is
   * next built.
   */
  setState(state: MapState): void;
  /**
   * Sets the rule of the event for accessible seats, `reserved` or
   * `released`, as a seller does who releases them, or takes them back. It
   * holds for every request that arrives from now on, and the map document
   * shows it when it is next built. A hold made under the other rule is
   * left as it is.
   *
   * @throws {TypeError} for any other value.
   */
  setAccessibleSeats(rule: 'reserved' | 'released'): void;
  /**
   * Takes seats for good, as sold to another buyer. Every seat must be a seat
   * of the chart and free: a seat that a buyer holds, that is booked, or that
   * was taken this way already throws, and then none of the seats is taken.
   */
  takeAsOther(seatIds: string[]): void;
  /**
   * Puts a hold in payment: its state is `locked`, it can no longer be
   * changed, and its time is extended once, so that `holdSeconds` remain,
   * never past twice `holdSeconds` from its creation. A hold that is locked
   * already is left as it is; one that has ended throws.
   */
  lock(holdId: string): void;
  /**
   * Books a hold that is active or locked: its seats and places are sold to
   * its buyer for good, its state is `booked`. A booked hold is left as it is;
   * one that has ended otherwise throws.
   */
  book(holdId: string): void;
  /**
   * Makes the next call of a method answer `result` in place of carrying it
   * out, once. This is the service's: the next call of that method fails
   * whichever adapter of this service makes it, and no other service is
   * touched. Each call of `failNext` queues one failure. The answer is the
   * code and those of the eight fields of a refusal that `result` has (an
   * adapter copies no other), checked and copied now.
   *
   * `refreshSession` answers nothing, so a failure given to it stands for a
   * session that could not be renewed: the refresh resolves all the same, and
   * the next hold call of that adapter (`createHold`, `changeHold`,
   * `releaseHold` or `readHold`, which carry the session's token) answers
   * `result`.
   *
   * @throws {TypeError} for a method an adapter of this service does not have,
   * or a result that is not a refusal with fields of the right types.
   */
  failNext(method: keyof SeatingAdapter, result: { ok: false; code: string; [k: string]: unknown }): void;
  /**
   * Every call of every adapter, in the order they were made, with what it
   * was handed as JSON would send it: an `AbortSignal` is not recorded, and a
   * value that JSON cannot write is `undefined`. Each record is frozen and
   * shares nothing with the caller's values. The service appends to this
   * list, and a test may empty it. It grows for as long as the service
   * lives, and so does the record of every hold the service made: a page
   * that keeps a mock for hours, polling all the while, empties this list
   * from time to time.
   */
  calls: { method: string; args: unknown[] }[];
}

/** The most seats and places one hold ever has, whatever the rules say. */
const HOLD_CEILING = 20;

/** The SHA-256 of a text's UTF-8 bytes, in hexadecimal. */
const hashOf = (text: string): string => sha256(new TextEncoder().encode(text));

/**
 * Hexadecimal digits written as letters, `0` as `a` to `f` as `p`: four bits a letter, and no digit, so that an id
 * written down in a test holds no run of digits.
 */
const lettersOf = (hex: string): string => hex.replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));

/** A refusal, whatever the call. */
type Refusal = Exclude<AdapterResult<never>, { ok: true }>;
type Released = { released: boolean; state?: string };
type Method = keyof SeatingAdapter;
type Status = 'active' | 'locked' | 'released' | 'booked';

/** The eleven methods of an adapter, and which of them carry the session's token. */
const METHODS: Readonly<Record<Method, 'document' | 'hold' | 'session'>> = Object.freeze({
  readMap: 'document',
  readChart: 'document',
  readChartSection: 'document',
  readAvailability: 'document',
  readSectionTaken: 'document',
  createHold: 'hold',
  changeHold: 'hold',
  releaseHold: 'hold',
  readHold: 'hold',
  readCurrentHold: 'hold',
  refreshSession: 'session',
});

const isMethod = (value: unknown): value is Method => typeof value === 'string' && Object.prototype.hasOwnProperty.call(METHODS, value);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const isWhole = (value: unknown, min: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min;

const isAtLeast = (value: unknown, min: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min;

const isSignal = (value: unknown): value is AbortSignal => typeof AbortSignal !== 'undefined' && value instanceof AbortSignal;

/** Whether an object has exactly these keys. */
const exactly = (value: Record<string, unknown>, ...keys: string[]): boolean => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
};

/** The value, and everything in it, frozen. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) frozen(item);
  }
  return value;
}

/** A value as JSON would send it: a copy, with no key that has no value and no signal; `undefined` when JSON cannot write it. */
function wire(value: unknown): unknown {
  try {
    const text = JSON.stringify(value, (_key, item: unknown) => (isSignal(item) ? undefined : item));
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    // A cycle, or a getter that throws: nothing that could be sent.
    return undefined;
  }
}

const refusal = (code: string): Refusal => ({ ok: false, code });

/** The adapter's own answer for a call that was given up. */
const network = (): Refusal => ({ ok: false, code: 'NETWORK' });

/** A refusal for `failNext`, checked and copied. */
function refusalOf(result: unknown): Refusal {
  if (!isRecord(result) || result.ok !== false || typeof result.code !== 'string') {
    throw new TypeError('failNext takes a refusal: { ok: false, code }, with a code that is a string');
  }
  const answer: Refusal = { ok: false, code: result.code };
  const { seats, area, holdId } = result;
  if (seats !== undefined) {
    if (!Array.isArray(seats) || !seats.every((seat): seat is string => typeof seat === 'string')) throw new TypeError('failNext: seats is a list of strings');
    answer.seats = [...seats];
  }
  if (area !== undefined) {
    if (typeof area !== 'string') throw new TypeError('failNext: area is a string');
    answer.area = area;
  }
  if (holdId !== undefined) {
    if (typeof holdId !== 'string') throw new TypeError('failNext: holdId is a string');
    answer.holdId = holdId;
  }
  const numbers: ('expiresAt' | 'now' | 'max' | 'version' | 'retryAfterSec')[] = ['expiresAt', 'now', 'max', 'version', 'retryAfterSec'];
  for (const name of numbers) {
    const value = result[name];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`failNext: ${name} is a finite number`);
    answer[name] = value;
  }
  return frozen(answer);
}

/** A seat, where it is, and what it is sold as. */
interface SeatInfo {
  seat: Seat;
  row: Row | undefined;
  place: Section | Table;
  category: string;
  /** Its place in the order of the chart. */
  order: number;
}

/** A section or a table, or a standing area: a key of availability. */
type Place = { kind: 'seats'; id: string; seatIds: string[]; categories: string[] } | { kind: 'area'; id: string; area: Area };
type SeatPlace = Extract<Place, { kind: 'seats' }>;

/** What a hold holds. */
interface Content {
  seats: Set<string>;
  /** Places by area id. */
  places: Map<string, number>;
}

interface HoldRecord extends Content {
  id: string;
  subject: string;
  version: number;
  /** On the service's clock, in seconds. */
  createdAt: number;
  expiresAt: number;
  status: Status;
  /** The second it was released or booked. */
  endedAt?: number;
}

/** What a request asks to take. `wheelchair` is how many wheelchair spaces a request for the best seats asks for, when it asks for any. */
type Ask =
  | { kind: 'seats'; seats: string[] }
  | { kind: 'places'; areaId: string; quantity: number }
  | { kind: 'best'; category: string; quantity: number; wheelchair?: number };

type Change = { version: number } & ({ kind: 'add'; ask: Ask } | { kind: 'remove-seats'; seats: string[] } | { kind: 'remove-places'; areaId: string; quantity: number });

/** Seats and places that are not free. */
interface Taken {
  seats: Set<string>;
  places: Map<string, number>;
}

interface Cached<T> {
  value: T;
  builtAt: number;
}

/** What the next hold call of one adapter answers, after a refresh that failed. */
interface Session {
  refused?: Refusal;
}

/**
 * Makes a mock service for one event, sold on `options.chart`. Two services
 * share nothing: each has its own holds.
 *
 * What it keeps:
 *
 * - **Documents are served stale.** The map, availability and each section's
 *   taken seats are built at a read and served, the same frozen object, until
 *   their lifetime has passed; then the next read builds them again. Every
 *   adapter of the service is served the same documents, but that a
 *   section's document never lists a seat of the reader's own live hold,
 *   active or locked, as taken: it is the buyer's, not taken. Another
 *   buyer's held seats, a booked hold's, the reader's too, and those taken
 *   with `takeAsOther` are listed. A held seat whose
 *   hold's time has passed is free when a document is built, with no write. A
 *   section's document holds seat ids only, in no promised order. `v` is
 *   eight hexadecimal digits worked out from the place's id and its taken
 *   set: it changes whenever the taken set of that section, table or area
 *   changes (two sets share eight digits with a chance of one in 2^32, as
 *   any `v` of eight characters may), is the same for the same set, in
 *   availability and in the section's document, the reader's own seats left
 *   out of what it lists or not, and has no order (it is no count). A standing area, or an id the chart does
 *   not have, has no section document: `NOT_FOUND`.
 * - **Holds.** A hold lasts `holdSeconds` from its creation, which is its
 *   first seat; a change does not restart the clock. One buyer has one live
 *   hold: a `createHold` replaces the buyer's active hold, whose seats are
 *   free for the new one, and ends it (`released`); a hold that is locked and
 *   in time refuses it with `HOLD_IN_PAYMENT`, with that hold's `holdId`,
 *   `expiresAt` and `now`. A refused create changes nothing. A hold's id is
 *   24 lower-case letters from `a` to `p` worked out from `options.seed`,
 *   four bits a letter, 96 bits in all: opaque, in no order, and with no
 *   digit.
 * - **Refusals of a take**, in this order: a request that is not one of the
 *   shapes, or names a seat, an area or a category the chart does not have,
 *   or asks for a quantity that is not a whole number from 1, or for a seat
 *   twice, or whose `accessible` is not exactly a `wheelchair` that is a
 *   whole number from 1 to the quantity: `BAD_REQUEST`. A state other than
 *   `on_sale`: `NOT_ON_SALE`. For a create, a hold of the buyer's that is
 *   locked and in time: `HOLD_IN_PAYMENT`. More seats and places together
 *   than the limit: `HOLD_LIMIT_REACHED` with `max`, the limit, which is the
 *   least of `maxSeatsPerOrder`, `options.buyerLimit` and 20. Seats that
 *   would leave a companion seat in the hold without a wheelchair space
 *   (the companion rule, below): `COMPANION_NEEDS_WHEELCHAIR` with `seats`.
 *   A seat that is taken: `SEAT_NOT_AVAILABLE` with `seats`, which names the
 *   first taken seat of the request, in its order, and only that one,
 *   though others may be taken too. More places than are free:
 *   `SEAT_NOT_AVAILABLE` with `area`, the id of the area. A best available
 *   that finds no seats (`bestAvailable` of this module): `SEAT_NOT_AVAILABLE`
 *   with `seats` an empty list.
 * - **`changeHold`**, in this order: a body that is not one of the shapes,
 *   `BAD_REQUEST`; no such hold, `HOLD_NOT_FOUND`; another buyer's hold,
 *   `HOLD_NOT_YOURS`; a hold that has ended (released, lapsed or booked),
 *   `HOLD_ENDED`; a locked hold, `HOLD_LOCKED`; an add while not `on_sale`,
 *   `NOT_ON_SALE`; another `version`, `HOLD_CHANGED` with the version now;
 *   an add of a seat the hold has, a remove of what it has not, or a remove
 *   that would leave it with no seat and no place, `BAD_REQUEST`; then, for
 *   an add, the refusals of a take from `HOLD_LIMIT_REACHED` on, and for a
 *   remove of seats the companion rule, `COMPANION_NEEDS_WHEELCHAIR`. A
 *   refused change leaves the hold's seats, places and version as they
 *   were; an accepted one adds 1 to the version. A hold is never left
 *   empty: to give up the last of what it holds, a picker releases it.
 * - **Accessible seats.** The rule of the event is `reserved` unless
 *   `options.rules.accessibleSeats` or `setAccessibleSeats` says `released`,
 *   and is read when a request arrives. While `reserved`:
 *   a request for the best seats is given no seat flagged `wheelchair` or
 *   `companion` unless it carries `accessible`; and the companion rule is
 *   kept: a hold holds a companion seat, one flagged `companion` and not
 *   `wheelchair`, only while it holds a seat of the same row, or at the
 *   same table, that is flagged `wheelchair`. A seat with both flags is a
 *   wheelchair space: it is held alone, and a companion seat goes with it.
 *   Seats asked for by id, on a create or an add, and a remove of seats are
 *   refused with `COMPANION_NEEDS_WHEELCHAIR` when the hold as the request
 *   would leave it has a companion seat without such a space that the hold
 *   as it is has not: `seats` names one of those seats, the first in the
 *   order of the chart, in a list of one. So a hold that breaks the rule already, made while the
 *   rule was `released`, can be changed in every way that leaves no further
 *   companion seat alone. The rule is of the request and the hold alone, and
 *   is said before anything is looked up that another buyer can change:
 *   after the limit, before a taken seat. A request for the best seats is
 *   never refused with it: what `bestAvailable` answers keeps the rule.
 *   While `released`, flagged seats are chosen like any seat and the
 *   companion rule is not kept. A request with `accessible` is answered the
 *   same under both. A wheelchair space is taken by its id like any seat:
 *   the mock asks nothing about the buyer and keeps nothing about them.
 * - **`releaseHold`** is answered in every state of the map. An active or
 *   locked hold is released: `{ released: true }`. A hold that had already
 *   ended, released or lapsed, answers `{ released: true }` and stays as it
 *   was. A booked hold answers `{ released: false, state: 'booked' }`.
 * - **`readHold`** answers the buyer's own hold in whatever state it is:
 *   `active`, `locked`, `released`, `lapsed` or `booked`. A hold that has
 *   ended has as `expiresAt` the second it ended; a released or lapsed one
 *   holds nothing (`seats` empty, no `places`), a booked one holds what it
 *   held.
 * - **`readCurrentHold`** answers the buyer's one live hold, `active` or
 *   `locked`, as `readHold` would, or `null` when the buyer has none: never
 *   made one, or the last one was released, lapsed or booked. It makes
 *   nothing and changes nothing.
 * - **Every hold answer** carries `now` in epoch seconds. Seats are in the
 *   order of the chart, with `section`, `row`, `seat` and `area` the printed
 *   names and labels, and no `row` for a seat at a table.
 * - **A call given up** through `options.signal` before it arrives answers
 *   `NETWORK` and is not carried out. A call whose carrying out fails, for
 *   one when `now()` throws, answers `INTERNAL_ERROR`.
 *
 * A service answers these; here only on request. The mock never answers
 * them by itself, and a test makes it answer them with `failNext` (or, for
 * the limit, with `options.buyerLimit`):
 *
 * - `HOLD_RATE_LIMITED` with `retryAfterSec`: the mock takes any number of
 *   changes a minute;
 * - `SESSION_INVALID`: a session never runs out here;
 * - `HOLD_ENDED` on a create, when another request of the buyer replaced the
 *   hold while it was being made;
 * - `SEATING_BUSY`, `ORIGIN_REFUSED`, and `NOT_FOUND` for the map or
 *   availability;
 * - `INTERNAL_ERROR`, but for a clock that fails;
 * - `HOLD_LIMIT_REACHED` with a `max` below the map's `maxSeatsPerOrder`.
 *
 * Choices of this mock. Where a service may answer otherwise, the mock has
 * chosen as below, and a picker must not lean on any of these:
 *
 * - A read of a hold that has ended: a released or lapsed one has `seats`
 *   empty and no `places`, and as `expiresAt` the second it ended; a booked
 *   one has what it held, and as `expiresAt` the second it was booked.
 * - A create by a buyer whose last hold was booked makes a new hold.
 * - An add of a seat the hold already has is `BAD_REQUEST`. A service may
 *   answer `SEAT_NOT_AVAILABLE` naming the buyer's own seat: a picker never
 *   sends such an add, and never marks a seat of its own hold taken.
 * - A create that asks for seats of the buyer's own active hold may have
 *   them: they count as free for the new hold. A service may refuse them.
 * - A section's document leaves out the seats of the reader's own live hold,
 *   its `v` that of the section's whole taken set. A service's document is
 *   public (`docs/adapter.md`, "The three documents") and lists them, as a
 *   picker must expect.
 * - When several refusals apply, the first of the orders above.
 * - With `honourIdempotencyKey`: the body is not compared, a refusal is kept
 *   under its key, and a write without a key is carried out.
 * - A best available that finds nothing names neither `seats` nor `area`.
 * - A hold's seats are answered in the order of the chart, its places in the
 *   order of the chart's areas.
 * - `BAD_REQUEST` is strict: a body with a key that is none of its shape's,
 *   a seat named twice, a remove of what the hold has not, a category the
 *   map does not sell, and a quantity that is not a whole number from 1 are
 *   each refused.
 * - A change of a booked hold is `HOLD_ENDED`, as of a released or lapsed
 *   one.
 * - Documents only move forward: there is one cache, so a read never meets a
 *   document older than one read before it. Caches in front of a service
 *   need not agree.
 * - The order of `taken` and a hold's id come from `options.seed`; `v` is
 *   worked out from the place and its taken set alone.
 *
 * @throws {Error} when the chart is not valid.
 * @throws {TypeError} or {RangeError} when an option is not of its kind.
 */
export function createMockService(options: MockOptions): MockService {
  if (!isRecord(options)) throw new TypeError('createMockService takes its options as an object');
  const now = options.now;
  if (typeof now !== 'function') throw new TypeError('options.now is a function that answers the time now in milliseconds');
  if (options.split !== undefined && typeof options.split !== 'boolean') throw new TypeError('options.split is true or false');
  if (options.honourIdempotencyKey !== undefined && typeof options.honourIdempotencyKey !== 'boolean') {
    throw new TypeError('options.honourIdempotencyKey is true or false');
  }
  if (options.currentHold !== undefined && typeof options.currentHold !== 'boolean') throw new TypeError('options.currentHold is true or false');
  const answersCurrent = options.currentHold !== false;
  const split = options.split === true;
  const honour = options.honourIdempotencyKey === true;
  const latency = options.latencyMs ?? 0;
  if (!isAtLeast(latency, 0)) throw new RangeError('options.latencyMs is a finite number of milliseconds from 0 up');
  const lifetimes = options.lifetimesMs ?? { map: 5000, availability: 2000, section: 2000 };
  if (!isRecord(lifetimes) || !isAtLeast(lifetimes.map, 0) || !isAtLeast(lifetimes.availability, 0) || !isAtLeast(lifetimes.section, 0)) {
    throw new RangeError('options.lifetimesMs holds map, availability and section, each a finite number of milliseconds from 0 up');
  }
  const pollSeconds = options.pollSeconds ?? 2;
  if (!isAtLeast(pollSeconds, 0) || pollSeconds === 0) throw new RangeError('options.pollSeconds is a finite number of seconds above 0');
  const rules = options.rules ?? { holdSeconds: 600, maxSeatsPerOrder: 8 };
  if (!isRecord(rules) || !isWhole(rules.holdSeconds, 1) || !isWhole(rules.maxSeatsPerOrder, 1)) {
    throw new RangeError('options.rules holds holdSeconds and maxSeatsPerOrder, each a whole number from 1 up');
  }
  const isRule = (value: unknown): value is 'reserved' | 'released' => value === 'reserved' || value === 'released';
  if (rules.accessibleSeats !== undefined && !isRule(rules.accessibleSeats)) throw new RangeError('options.rules.accessibleSeats is reserved or released');
  const holdSeconds = rules.holdSeconds;
  if (options.buyerLimit !== undefined && !isWhole(options.buyerLimit, 1)) throw new RangeError('options.buyerLimit is a whole number from 1 up');
  if (options.seed !== undefined && typeof options.seed !== 'string') throw new TypeError('options.seed is a string');
  const seed = options.seed ?? 'mock';
  // The most seats and places one hold may have: the map's rule, the buyer's limit, and never more than 20.
  const limit = Math.min(rules.maxSeatsPerOrder, options.buyerLimit ?? rules.maxSeatsPerOrder, HOLD_CEILING);

  const problems = validateChart(options.chart);
  const first = problems[0];
  if (first !== undefined) {
    const others = problems.length > 1 ? `, and ${problems.length - 1} more` : '';
    throw new Error(`the mock is handed a chart that is not valid: ${first.rule} at ${first.path === '' ? 'the chart' : first.path}: ${first.message}${others}`);
  }

  // The chart file: the chart as `documentText` writes it. What is served is that file, read again.
  const bytes = new TextEncoder().encode(documentText(options.chart));
  const read = parseChartBytes(bytes);
  if (read.chart === null) throw new Error('the mock could not read back the chart it writes');
  const chart: Chart = frozen(read.chart);
  const parts = split ? splitChart(chart) : undefined;
  const index: ChartIndex | undefined = parts === undefined ? undefined : frozen(parts.index);
  const sectionDocuments = new Map<string, SectionDocument>((parts?.sections ?? []).map((document) => [document.section.id, frozen(document)]));
  const chartHash = sha256(bytes);
  const chartPath = `/charts/${chartHash}.json`;
  const indexPath = `/charts/${chartHash}.index.json`;
  const categories: MapDocument['categories'] = frozen(Object.fromEntries(chart.categories.map((category) => [category.id, { priceRef: `mock-${category.id}` }])));

  // The seats and places of the chart, in its order: in each level its sections, its tables, its standing areas.
  const seats = new Map<string, SeatInfo>();
  const places: Place[] = [];
  const placeById = new Map<string, Place>();
  const areas = new Map<string, Area>();
  const seatPlace = (id: string, inPlace: Section | Table, rows: { row: Row | undefined; seats: Seat[] }[]): SeatPlace => {
    const seatIds: string[] = [];
    const present = new Set<string>();
    for (const { row, seats: list } of rows) {
      for (const seat of list) {
        const category = seatCategory(seat, row, inPlace);
        seats.set(seat.id, { seat, row, place: inPlace, category, order: seats.size });
        seatIds.push(seat.id);
        present.add(category);
      }
    }
    return { kind: 'seats', id, seatIds, categories: chart.categories.map((category) => category.id).filter((category) => present.has(category)) };
  };
  for (const level of chart.levels) {
    const inLevel: Place[] = [
      ...(level.sections ?? []).map((section) => seatPlace(section.id, section, section.rows.map((row) => ({ row, seats: row.seats })))),
      ...(level.tables ?? []).map((table) => seatPlace(table.id, table, [{ row: undefined, seats: table.seats }])),
      ...(level.areas ?? []).map((area): Place => ({ kind: 'area', id: area.id, area })),
    ];
    for (const place of inLevel) {
      places.push(place);
      placeById.set(place.id, place);
      if (place.kind === 'area') areas.set(place.id, place.area);
    }
  }
  const seatInfo = (id: string): SeatInfo => {
    const info = seats.get(id);
    if (info === undefined) throw new Error(`the mock holds a seat its chart does not have: ${id}`);
    return info;
  };
  const areaOf = (id: string): Area => {
    const area = areas.get(id);
    if (area === undefined) throw new Error(`the mock holds places in an area its chart does not have: ${id}`);
    return area;
  };

  // What changes.
  let state: string = 'on_sale';
  /** The rule of the event for accessible seats; `undefined` while nobody has said, which is `reserved`. */
  let accessibleSeats: 'reserved' | 'released' | undefined = rules.accessibleSeats;
  const otherTaken = new Set<string>();
  const holds = new Map<string, HoldRecord>();
  const failures = new Map<Method, Refusal[]>();
  const createAnswers = new Map<string, Map<string, AdapterResult<Hold>>>();
  const changeAnswers = new Map<string, Map<string, AdapterResult<Hold>>>();
  const releaseAnswers = new Map<string, Map<string, AdapterResult<Released>>>();
  const sectionCache = new Map<string, Cached<SectionTakenDocument>>();
  let mapCache: Cached<MapDocument> | undefined;
  let availabilityCache: Cached<AvailabilityDocument> | undefined;

  /** The time now: in milliseconds, and on the service's clock in whole seconds. */
  const clock = (): { ms: number; s: number } => {
    const ms = now();
    if (typeof ms !== 'number' || !Number.isFinite(ms)) throw new TypeError(`options.now() answered ${String(ms)}, which is no time`);
    return { ms, s: Math.floor(ms / 1000) };
  };

  // Holds and time.
  const stateOf = (hold: HoldRecord, s: number): Status | 'lapsed' =>
    (hold.status === 'active' || hold.status === 'locked') && s >= hold.expiresAt ? 'lapsed' : hold.status;
  const isLive = (hold: HoldRecord, s: number): boolean => {
    const status = stateOf(hold, s);
    return status === 'active' || status === 'locked';
  };
  const isHolding = (hold: HoldRecord, s: number): boolean => isLive(hold, s) || hold.status === 'booked';
  const liveHoldOf = (subject: string, s: number): HoldRecord | undefined => [...holds.values()].find((hold) => hold.subject === subject && isLive(hold, s));
  const end = (hold: HoldRecord, status: 'released' | 'booked', s: number): void => {
    hold.status = status;
    hold.endedAt = s;
  };
  /** The seats and places that are not free at `s`, leaving out what `except` holds. */
  const takenAt = (s: number, except?: HoldRecord): Taken => {
    const taken: Taken = { seats: new Set(otherTaken), places: new Map() };
    for (const hold of holds.values()) {
      if (hold === except || !isHolding(hold, s)) continue;
      for (const id of hold.seats) taken.seats.add(id);
      for (const [areaId, quantity] of hold.places) taken.places.set(areaId, (taken.places.get(areaId) ?? 0) + quantity);
    }
    return taken;
  };

  // Answers.
  const heldSeat = (id: string): HeldSeat => {
    const { seat, row, place, category } = seatInfo(id);
    return row === undefined
      ? { seatId: id, section: place.name, seat: seat.label, category }
      : { seatId: id, section: place.name, row: row.label, seat: seat.label, category };
  };
  const heldPlaces = (hold: HoldRecord): HeldPlaces[] =>
    places.flatMap((place) => {
      const quantity = place.kind === 'area' ? hold.places.get(place.id) : undefined;
      return place.kind === 'area' && quantity !== undefined ? [{ areaId: place.id, area: place.area.name, category: place.area.defaultCategory, quantity }] : [];
    });
  const holdAnswer = (hold: HoldRecord, s: number): Hold => {
    const status = stateOf(hold, s);
    const holding = status === 'active' || status === 'locked' || status === 'booked';
    const answer: Hold = {
      holdId: hold.id,
      state: status,
      version: hold.version,
      expiresAt: status === 'released' || status === 'booked' ? (hold.endedAt ?? hold.expiresAt) : hold.expiresAt,
      now: s,
      seats: holding ? [...hold.seats].sort((a, b) => seatInfo(a).order - seatInfo(b).order).map(heldSeat) : [],
    };
    if (holding && hold.places.size > 0) answer.places = heldPlaces(hold);
    return answer;
  };

  // Requests, as they arrived.
  const parseSeats = (value: unknown): string[] | undefined => {
    if (!Array.isArray(value) || value.length === 0) return undefined;
    const ids = new Set<string>();
    for (const item of value) {
      if (typeof item !== 'string' || !seats.has(item) || ids.has(item)) return undefined;
      ids.add(item);
    }
    return [...ids];
  };
  const parsePlaces = (value: unknown): { areaId: string; quantity: number } | undefined => {
    if (!isRecord(value) || !exactly(value, 'areaId', 'quantity')) return undefined;
    const { areaId, quantity } = value;
    if (typeof areaId !== 'string' || !areas.has(areaId) || !isWhole(quantity, 1)) return undefined;
    return { areaId, quantity };
  };
  const parseAsk = (value: unknown): Ask | undefined => {
    if (!isRecord(value)) return undefined;
    if (exactly(value, 'seats')) {
      const ids = parseSeats(value.seats);
      return ids === undefined ? undefined : { kind: 'seats', seats: ids };
    }
    if (exactly(value, 'places')) {
      const asked = parsePlaces(value.places);
      return asked === undefined ? undefined : { kind: 'places', ...asked };
    }
    if (exactly(value, 'bestAvailable')) {
      const best = value.bestAvailable;
      if (!isRecord(best) || !(exactly(best, 'category', 'quantity') || exactly(best, 'category', 'quantity', 'accessible'))) return undefined;
      const { category, quantity } = best;
      if (typeof category !== 'string' || !Object.prototype.hasOwnProperty.call(categories, category) || !isWhole(quantity, 1)) return undefined;
      if (!Object.prototype.hasOwnProperty.call(best, 'accessible')) return { kind: 'best', category, quantity };
      // How many of them are wheelchair spaces: a whole number from 1 to the quantity, and nothing beside it.
      const accessible = best.accessible;
      if (!isRecord(accessible) || !exactly(accessible, 'wheelchair') || !isWhole(accessible.wheelchair, 1) || accessible.wheelchair > quantity) return undefined;
      return { kind: 'best', category, quantity, wheelchair: accessible.wheelchair };
    }
    return undefined;
  };
  const parseChange = (value: unknown): Change | undefined => {
    if (!isRecord(value) || !isWhole(value.version, 0)) return undefined;
    const version = value.version;
    if (exactly(value, 'version', 'add')) {
      const ask = parseAsk(value.add);
      return ask === undefined ? undefined : { version, kind: 'add', ask };
    }
    if (!exactly(value, 'version', 'remove') || !isRecord(value.remove)) return undefined;
    const remove = value.remove;
    if (exactly(remove, 'seats')) {
      const ids = parseSeats(remove.seats);
      return ids === undefined ? undefined : { version, kind: 'remove-seats', seats: ids };
    }
    if (exactly(remove, 'places')) {
      const asked = parsePlaces(remove.places);
      return asked === undefined ? undefined : { version, kind: 'remove-places', ...asked };
    }
    return undefined;
  };

  /**
   * The companion rule: the refusal of a change that would leave a companion
   * seat in the hold without a wheelchair space of its row or table, when
   * the hold as it is has not left it so already; `undefined` when the
   * change keeps the rule, and always while the event's rule is `released`.
   */
  const companionRule = (before: ReadonlySet<string>, after: ReadonlySet<string>): Refusal | undefined => {
    if (accessibleSeats === 'released') return undefined;
    const alone = companionsNewlyAlone(before, after, (id) => seats.get(id));
    if (alone.length === 0) return undefined;
    // One seat is named, the first of them in the order of the chart, though there may be others.
    const first = alone.sort((a, b) => seatInfo(a).order - seatInfo(b).order)[0] as string;
    return { ok: false, code: 'COMPANION_NEEDS_WHEELCHAIR', seats: [first] };
  };

  /** What `content` holds once `ask` is added to it, or why not. `taken` holds what is not free to it. */
  const take = (ask: Ask, content: Content, taken: Taken): { ok: true; content: Content } | Refusal => {
    if (ask.kind === 'seats' && ask.seats.some((id) => content.seats.has(id))) return refusal('BAD_REQUEST');
    let count = content.seats.size;
    for (const quantity of content.places.values()) count += quantity;
    if (count + (ask.kind === 'seats' ? ask.seats.length : ask.quantity) > limit) return { ok: false, code: 'HOLD_LIMIT_REACHED', max: limit };
    const next: Content = { seats: new Set(content.seats), places: new Map(content.places) };
    if (ask.kind === 'seats') {
      // The rule of the request and the hold first: it needs no look at what is free.
      const alone = companionRule(content.seats, new Set([...content.seats, ...ask.seats]));
      if (alone !== undefined) return alone;
      // The first seat refused, in the order of the request, and only that one: others may be taken too.
      const refused = ask.seats.find((id) => taken.seats.has(id));
      if (refused !== undefined) return { ok: false, code: 'SEAT_NOT_AVAILABLE', seats: [refused] };
      for (const id of ask.seats) next.seats.add(id);
    } else if (ask.kind === 'places') {
      const free = areaOf(ask.areaId).capacity - (taken.places.get(ask.areaId) ?? 0);
      if (ask.quantity > free) return { ok: false, code: 'SEAT_NOT_AVAILABLE', area: ask.areaId };
      next.places.set(ask.areaId, (next.places.get(ask.areaId) ?? 0) + ask.quantity);
    } else {
      // For an add, `taken` holds the hold's own seats; for a create, `content` is empty. What is chosen keeps the
      // companion rule by the way it is chosen, so the rule is not asked again here.
      const takesFlagged = accessibleSeats === 'released';
      const chosen = bestAvailable(chart, taken.seats, ask.category, ask.quantity, ask.wheelchair === undefined ? { takesFlagged } : { takesFlagged, accessible: { wheelchair: ask.wheelchair } });
      // No seat is named: none was refused, there were too few to choose from.
      if (chosen === null) return { ok: false, code: 'SEAT_NOT_AVAILABLE', seats: [] };
      for (const id of chosen) next.seats.add(id);
    }
    return { ok: true, content: next };
  };

  const find = (subject: string, holdId: unknown): { ok: true; hold: HoldRecord } | Refusal => {
    const hold = typeof holdId === 'string' ? holds.get(holdId) : undefined;
    if (hold === undefined) return refusal('HOLD_NOT_FOUND');
    if (hold.subject !== subject) return refusal('HOLD_NOT_YOURS');
    return { ok: true, hold };
  };

  // The four hold calls.
  const createHold = (subject: string, request: unknown): AdapterResult<Hold> => {
    const { s } = clock();
    const ask = parseAsk(request);
    if (ask === undefined) return refusal('BAD_REQUEST');
    if (state !== 'on_sale') return refusal('NOT_ON_SALE');
    const current = liveHoldOf(subject, s);
    if (current !== undefined && current.status === 'locked') {
      return { ok: false, code: 'HOLD_IN_PAYMENT', holdId: current.id, expiresAt: current.expiresAt, now: s };
    }
    // The hold this one replaces holds nothing that the new one may not have.
    const result = take(ask, { seats: new Set(), places: new Map() }, takenAt(s, current));
    if (!result.ok) return result;
    if (current !== undefined) end(current, 'released', s);
    // Opaque and in no order, like a service's, and the same from run to run for one seed.
    const hold: HoldRecord = { id: lettersOf(hashOf(`${seed}\nhold\n${holds.size + 1}`).slice(0, 24)), subject, version: 0, createdAt: s, expiresAt: s + holdSeconds, status: 'active', ...result.content };
    holds.set(hold.id, hold);
    return { ok: true, value: holdAnswer(hold, s) };
  };

  const changeHold = (subject: string, holdId: unknown, request: unknown): AdapterResult<Hold> => {
    const { s } = clock();
    const change = parseChange(request);
    if (change === undefined) return refusal('BAD_REQUEST');
    const found = find(subject, holdId);
    if (!found.ok) return found;
    const hold = found.hold;
    const status = stateOf(hold, s);
    if (status !== 'active' && status !== 'locked') return refusal('HOLD_ENDED');
    if (status === 'locked') return refusal('HOLD_LOCKED');
    if (change.kind === 'add' && state !== 'on_sale') return refusal('NOT_ON_SALE');
    if (change.version !== hold.version) return { ok: false, code: 'HOLD_CHANGED', version: hold.version };
    let content: Content;
    if (change.kind === 'add') {
      const result = take(change.ask, hold, takenAt(s));
      if (!result.ok) return result;
      content = result.content;
    } else if (change.kind === 'remove-seats') {
      if (!change.seats.every((id) => hold.seats.has(id))) return refusal('BAD_REQUEST');
      content = { seats: new Set([...hold.seats].filter((id) => !change.seats.includes(id))), places: new Map(hold.places) };
    } else {
      const held = hold.places.get(change.areaId) ?? 0;
      if (change.quantity > held) return refusal('BAD_REQUEST');
      content = { seats: new Set(hold.seats), places: new Map(hold.places) };
      if (change.quantity === held) content.places.delete(change.areaId);
      else content.places.set(change.areaId, held - change.quantity);
    }
    // A hold is never left empty: to give up the last of what it holds, a picker releases it.
    if (content.seats.size === 0 && content.places.size === 0) return refusal('BAD_REQUEST');
    if (change.kind === 'remove-seats') {
      // A wheelchair space is not taken from beside its companion seat: the two go together.
      const alone = companionRule(hold.seats, content.seats);
      if (alone !== undefined) return alone;
    }
    hold.seats = content.seats;
    hold.places = content.places;
    hold.version += 1;
    return { ok: true, value: holdAnswer(hold, s) };
  };

  const releaseHold = (subject: string, holdId: unknown): AdapterResult<Released> => {
    const { s } = clock();
    const found = find(subject, holdId);
    if (!found.ok) return found;
    const status = stateOf(found.hold, s);
    if (status === 'booked') return { ok: true, value: { released: false, state: 'booked' } };
    if (status === 'active' || status === 'locked') end(found.hold, 'released', s);
    return { ok: true, value: { released: true } };
  };

  const readHold = (subject: string, holdId: unknown): AdapterResult<Hold> => {
    const { s } = clock();
    const found = find(subject, holdId);
    if (!found.ok) return found;
    return { ok: true, value: holdAnswer(found.hold, s) };
  };

  const readCurrentHold = (subject: string): AdapterResult<Hold | null> => {
    const { s } = clock();
    const hold = liveHoldOf(subject, s);
    return { ok: true, value: hold === undefined ? null : holdAnswer(hold, s) };
  };

  // The documents.
  const served = <T>(entry: Cached<T> | undefined, ms: number, lifetime: number, build: () => T): Cached<T> =>
    entry !== undefined && ms - entry.builtAt < lifetime ? entry : { value: frozen(build()), builtAt: ms };
  /**
   * The `v` of a place: eight hexadecimal digits of the SHA-256 of its id and its taken set, so that it changes whenever
   * the set does, is the same for the same set, and has no order.
   */
  const versionOf = (id: string, taken: string): string => hashOf(`${id}\n${taken}`).slice(0, 8);
  /** The taken seats of a place, in the chart's order, which the `v` is worked out from. */
  const takenIn = (place: SeatPlace, taken: Taken): string[] => place.seatIds.filter((id) => taken.seats.has(id));
  /** Where a seat stands in the order of `taken`: no order a picker can lean on, the same for one seed. */
  const orderKeys = new Map<string, string>();
  const orderKey = (id: string): string => {
    const known = orderKeys.get(id);
    if (known !== undefined) return known;
    const key = hashOf(`${seed}\ntaken\n${id}`);
    orderKeys.set(id, key);
    return key;
  };
  const availabilityEntry = (place: Place, taken: Taken): { v: string; free: Record<string, number> } => {
    if (place.kind === 'area') {
      const held = taken.places.get(place.id) ?? 0;
      return { v: versionOf(place.id, `places ${held}`), free: { [place.area.defaultCategory]: place.area.capacity - held } };
    }
    const free: Record<string, number> = {};
    for (const category of place.categories) free[category] = 0;
    for (const id of place.seatIds) {
      const { category } = seatInfo(id);
      if (!taken.seats.has(id)) free[category] = (free[category] ?? 0) + 1;
    }
    return { v: versionOf(place.id, takenIn(place, taken).join(',')), free };
  };
  const mapDocument = (): MapDocument => {
    // The rule for accessible seats only when somebody said what it is: a service may leave it out.
    const shown = accessibleSeats === undefined ? { holdSeconds, maxSeatsPerOrder: rules.maxSeatsPerOrder } : { holdSeconds, maxSeatsPerOrder: rules.maxSeatsPerOrder, accessibleSeats };
    const map: MapDocument = { state, chartHash, chartPath, categories, rules: shown, pollSeconds };
    if (split) map.chartIndexPath = indexPath;
    return map;
  };

  const readMap = (): AdapterResult<MapDocument> => {
    const { ms } = clock();
    mapCache = served(mapCache, ms, lifetimes.map, mapDocument);
    return { ok: true, value: mapCache.value };
  };
  const readChart = (map: unknown): AdapterResult<Chart | ChartIndex> => {
    if (!isRecord(map)) return refusal('NOT_FOUND');
    // The index only when the map names it, and only when the chart is split.
    if (map.chartIndexPath !== undefined) return index !== undefined && map.chartIndexPath === indexPath ? { ok: true, value: index } : refusal('NOT_FOUND');
    return map.chartPath === chartPath ? { ok: true, value: chart } : refusal('NOT_FOUND');
  };
  const readChartSection = (map: unknown, sectionId: unknown): AdapterResult<SectionDocument> => {
    const document = typeof sectionId === 'string' ? sectionDocuments.get(sectionId) : undefined;
    if (!isRecord(map) || map.chartIndexPath !== indexPath || document === undefined) return refusal('NOT_FOUND');
    return { ok: true, value: document };
  };
  const readAvailability = (): AdapterResult<AvailabilityDocument> => {
    const { ms, s } = clock();
    availabilityCache = served(availabilityCache, ms, lifetimes.availability, () => {
      const taken = takenAt(s);
      const sections: AvailabilityDocument['sections'] = {};
      for (const place of places) sections[place.id] = availabilityEntry(place, taken);
      return { sections };
    });
    return { ok: true, value: availabilityCache.value };
  };
  const readSectionTaken = (subject: string, sectionId: unknown): AdapterResult<SectionTakenDocument> => {
    const { ms, s } = clock();
    const place = typeof sectionId === 'string' ? placeById.get(sectionId) : undefined;
    // A standing area has no seats and so no such document.
    if (place === undefined || place.kind === 'area') return refusal('NOT_FOUND');
    const entry = served(sectionCache.get(place.id), ms, lifetimes.section, () => {
      const taken = takenIn(place, takenAt(s));
      // No order is promised, and none is given: a picker that leans on one fails here.
      const scrambled = [...taken].sort((a, b) => (orderKey(a) < orderKey(b) ? -1 : 1));
      return { v: versionOf(place.id, taken.join(',')), taken: scrambled };
    });
    sectionCache.set(place.id, entry);
    // The seats of the reader's own live hold are the buyer's, not taken: left out of what the document lists, its `v`
    // kept, which is the section's whole taken set's, as availability gives it.
    const own = liveHoldOf(subject, s)?.seats;
    const listed = own === undefined ? entry.value.taken : entry.value.taken.filter((id) => !own.has(id));
    return { ok: true, value: listed.length === entry.value.taken.length ? entry.value : { v: entry.value.v, taken: listed } };
  };

  // Calls: recorded when made, failed or carried out when they arrive, never thrown.
  const deliver = <T>(answer: () => AdapterResult<T> | Promise<AdapterResult<T>>, signal: AbortSignal | undefined): Promise<AdapterResult<T>> => {
    const carry = async (): Promise<AdapterResult<T>> => {
      if (signal?.aborted === true) return network();
      try {
        return frozen(await answer());
      } catch {
        return refusal('INTERNAL_ERROR');
      }
    };
    if (latency === 0) return carry();
    return new Promise((resolve) => {
      const givenUp = (): void => {
        clearTimeout(timer);
        resolve(network());
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', givenUp);
        resolve(carry());
      }, latency);
      signal?.addEventListener('abort', givenUp, { once: true });
    });
  };
  const dispatch = <T>(
    session: Session,
    method: Method,
    args: unknown[],
    options: unknown,
    work: (sent: unknown[]) => AdapterResult<T> | Promise<AdapterResult<T>>,
  ): Promise<AdapterResult<T>> => {
    try {
      const sent = frozen(args.map(wire));
      service.calls.push(frozen({ method, args: sent }));
      const signal = isRecord(options) && isSignal(options.signal) ? options.signal : undefined;
      // Given up before it was sent: it reaches the service not at all.
      if (signal?.aborted === true) return Promise.resolve(network());
      const failure = failures.get(method)?.shift();
      if (failure !== undefined) return deliver(() => failure, signal);
      const refused = METHODS[method] === 'hold' ? session.refused : undefined;
      if (refused !== undefined) {
        session.refused = undefined;
        return deliver(() => refused, signal);
      }
      return deliver(() => work(sent), signal);
    } catch {
      return Promise.resolve(refusal('INTERNAL_ERROR'));
    }
  };
  /** A write's answer, or with `honourIdempotencyKey` the first answer to its key. */
  const idempotent = <T>(store: Map<string, Map<string, AdapterResult<T>>>, subject: string, sentOptions: unknown, work: () => AdapterResult<T>): AdapterResult<T> => {
    const key = isRecord(sentOptions) && typeof sentOptions.idempotencyKey === 'string' ? sentOptions.idempotencyKey : undefined;
    if (!honour || key === undefined) return work();
    const answers = store.get(subject) ?? new Map<string, AdapterResult<T>>();
    store.set(subject, answers);
    const first = answers.get(key);
    if (first !== undefined) return first;
    const answer = frozen(work());
    answers.set(key, answer);
    return answer;
  };
  const refresh = async (session: Session): Promise<void> => {
    try {
      service.calls.push(frozen({ method: 'refreshSession', args: [] }));
      const failure = failures.get('refreshSession')?.shift();
      if (latency > 0) await new Promise<void>((resolve) => setTimeout(resolve, latency));
      // A session that could not be renewed: the next hold call of this adapter is refused.
      if (failure !== undefined) session.refused = failure;
    } catch {
      // refreshSession resolves whatever happens, as the interface says.
    }
  };

  const adapter = (subject: string): SeatingAdapter => {
    if (typeof subject !== 'string' || subject === '') throw new TypeError('adapter takes a subject: a string that is not empty');
    const session: Session = {};
    const methods: SeatingAdapter = {
      readMap: () => dispatch(session, 'readMap', [], undefined, () => readMap()),
      readChart: (map) => dispatch(session, 'readChart', [map], undefined, ([sent]) => readChart(sent)),
      readAvailability: () => dispatch(session, 'readAvailability', [], undefined, () => readAvailability()),
      readSectionTaken: (sectionId) => dispatch(session, 'readSectionTaken', [sectionId], undefined, ([sent]) => readSectionTaken(subject, sent)),
      createHold: (request, options) =>
        dispatch(session, 'createHold', [request, options], options, ([sent, sentOptions]) => idempotent(createAnswers, subject, sentOptions, () => createHold(subject, sent))),
      changeHold: (holdId, request, options) =>
        dispatch(session, 'changeHold', [holdId, request, options], options, ([id, sent, sentOptions]) =>
          idempotent(changeAnswers, subject, sentOptions, () => changeHold(subject, id, sent)),
        ),
      releaseHold: (holdId, options) =>
        dispatch(session, 'releaseHold', [holdId, options], options, ([id, sentOptions]) => idempotent(releaseAnswers, subject, sentOptions, () => releaseHold(subject, id))),
      readHold: (holdId) => dispatch(session, 'readHold', [holdId], undefined, ([id]) => readHold(subject, id)),
      refreshSession: () => refresh(session),
    };
    if (answersCurrent) methods.readCurrentHold = () => dispatch(session, 'readCurrentHold', [], undefined, () => readCurrentHold(subject));
    if (split) {
      methods.readChartSection = (map, sectionId) => dispatch(session, 'readChartSection', [map, sectionId], undefined, ([sentMap, sentId]) => readChartSection(sentMap, sentId));
    }
    return methods;
  };

  // The controls.
  const holdFor = (control: string, holdId: string): HoldRecord => {
    const hold = holds.get(holdId);
    if (hold === undefined) throw new Error(`${control}: there is no hold ${String(holdId)}`);
    return hold;
  };
  const service: MockService = {
    adapter,
    setState: (next) => {
      // Any name is taken, as a later release may add a state; a caller in plain JavaScript may hand anything.
      const name: unknown = next;
      if (typeof name !== 'string' || name === '') throw new TypeError('setState takes the name of a state');
      state = name;
    },
    setAccessibleSeats: (rule) => {
      const value: unknown = rule;
      if (!isRule(value)) throw new TypeError('setAccessibleSeats takes reserved or released');
      accessibleSeats = value;
    },
    takeAsOther: (seatIds) => {
      if (!Array.isArray(seatIds)) throw new TypeError('takeAsOther takes a list of seat ids');
      const taken = takenAt(clock().s);
      const chosen = new Set<string>();
      for (const id of seatIds) {
        if (typeof id !== 'string' || !seats.has(id)) throw new Error(`takeAsOther: ${String(id)} is not a seat of the chart, so no seat is taken`);
        if (chosen.has(id)) throw new Error(`takeAsOther: the seat ${id} is given twice, so no seat is taken`);
        if (taken.seats.has(id)) throw new Error(`takeAsOther: the seat ${id} is not free, so no seat is taken`);
        chosen.add(id);
      }
      for (const id of chosen) otherTaken.add(id);
    },
    lock: (holdId) => {
      const hold = holdFor('lock', holdId);
      const { s } = clock();
      const status = stateOf(hold, s);
      if (status === 'locked') return;
      if (status !== 'active') throw new Error(`lock: the hold ${hold.id} has ended (${status})`);
      hold.status = 'locked';
      // Once, so that holdSeconds remain, never past twice holdSeconds from creation. A lock comes only in time and only
      // once, so the second bound does not bind while the clock moves forward: it states the rule.
      hold.expiresAt = Math.min(s + holdSeconds, hold.createdAt + 2 * holdSeconds);
    },
    book: (holdId) => {
      const hold = holdFor('book', holdId);
      const { s } = clock();
      const status = stateOf(hold, s);
      if (status === 'booked') return;
      if (status !== 'active' && status !== 'locked') throw new Error(`book: the hold ${hold.id} has ended (${status})`);
      end(hold, 'booked', s);
    },
    failNext: (method, result) => {
      if (!isMethod(method)) throw new TypeError(`failNext: ${String(method)} is not a method of an adapter`);
      if (method === 'readChartSection' && !split) throw new TypeError('failNext: the chart of this service is not split, so its adapters have no readChartSection');
      if (method === 'readCurrentHold' && !answersCurrent) throw new TypeError('failNext: the adapters of this service have no readCurrentHold');
      const answer = refusalOf(result);
      failures.set(method, [...(failures.get(method) ?? []), answer]);
    },
    calls: [],
  };
  return service;
}
