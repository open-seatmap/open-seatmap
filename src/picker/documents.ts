// What the store reads from an adapter, checked before it is acted on. The
// types of `adapter.ts` say what an adapter hands over; this file does not
// take their word for it. A document or a refusal whose fields are not of
// their types is an answer that cannot be read, which `docs/adapter.md`
// names `UNREADABLE`: no code of the table, so the picker undoes what it was
// doing, says so, and does not go on from a guess. A number that is a text,
// a list that is an object, a missing state: none of them is taken as zero,
// as empty, or as on sale.
//
// A reader never throws, whatever it is handed: a value whose fields cannot
// be read at all is an answer that cannot be read.

import type { Area, Category, ChartIndex, IndexLevel, IndexRow, IndexSection, Row, Seat, SeatFlag, Section, SectionDocument, Shape, Table } from '../format/index';
import type { AvailabilityDocument, HeldPlaces, HeldSeat, Hold, MapDocument, SectionTakenDocument } from './adapter';

/** The word for an answer that cannot be read. It is no code of the table of codes, so its action is `unknown`. */
export const UNREADABLE = 'UNREADABLE';

/** The word for an answer that did not come. */
export const NETWORK = 'NETWORK';

/** A refusal, with those of its fields the picker uses, each of its type. */
export interface Refusal {
  code: string;
  /** Beside `SEAT_NOT_AVAILABLE`: ids of seats that could not be had. */
  seats?: string[];
  /** Beside `SEAT_NOT_AVAILABLE`, for places: the id of the standing area. */
  area?: string;
  /** Beside `HOLD_IN_PAYMENT`: the buyer's other hold, when it ends, and the service's clock. */
  holdId?: string;
  expiresAt?: number;
  now?: number;
  /** Beside `HOLD_LIMIT_REACHED`: how many seats and places together one buyer may hold. */
  max?: number;
  /** Beside `HOLD_RATE_LIMITED`, and beside `SEATING_BUSY` where a service gives one: how many seconds to send nothing. */
  retryAfterSec?: number;
}

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isName = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const own = (object: Fields, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
/** A field that may be absent: absent, or of its type. */
const maybe = (object: Fields, key: string, check: (value: unknown) => boolean): boolean => object[key] === undefined || check(object[key]);

/** What a reader answers when it is handed something it cannot read, a value that throws when it is read included. */
function guarded<T>(read: () => T | undefined): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** An object that has no key of its own, and none that every object has: a category may be named `constructor`. */
export function record<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/**
 * A refusal as the picker reads it. Only the fields that come with the code
 * are read, and each of them must be of its type when it is there: with one
 * that is not, the refusal is `UNREADABLE`. A field of another code is not
 * looked at.
 */
export function readRefusal(result: unknown): Refusal {
  const read = guarded((): Refusal | undefined => {
    if (!isObject(result) || result.ok !== false || !isText(result.code)) return undefined;
    const refusal: Refusal = { code: result.code };
    const { seats, area, holdId, expiresAt, now, max, retryAfterSec } = result;
    switch (result.code) {
      case 'SEAT_NOT_AVAILABLE':
        if (seats !== undefined) {
          if (!isList(seats) || !seats.every(isText)) return undefined;
          refusal.seats = [...seats];
        }
        if (area !== undefined) {
          if (!isText(area)) return undefined;
          refusal.area = area;
        }
        break;
      case 'HOLD_IN_PAYMENT':
        if (holdId !== undefined) {
          if (!isName(holdId)) return undefined;
          refusal.holdId = holdId;
        }
        if (expiresAt !== undefined) {
          if (!isNumber(expiresAt)) return undefined;
          refusal.expiresAt = expiresAt;
        }
        if (now !== undefined) {
          if (!isNumber(now)) return undefined;
          refusal.now = now;
        }
        break;
      case 'HOLD_LIMIT_REACHED':
        if (max !== undefined) {
          if (!isCount(max)) return undefined;
          refusal.max = max;
        }
        break;
      case 'HOLD_RATE_LIMITED':
      case 'SEATING_BUSY':
        // How long to wait: a number from 0 up. Anything else is as if the refusal had named no wait, and the refusal
        // is what it is without it: a wait that cannot be read must not cost the buyer the call. With none, the store
        // waits its own time after HOLD_RATE_LIMITED, never none. The table of codes gives SEATING_BUSY no field; a
        // service that names a wait there all the same is heard.
        if (isNumber(retryAfterSec) && retryAfterSec >= 0) refusal.retryAfterSec = retryAfterSec;
        break;
      default:
    }
    return refusal;
  });
  return read ?? { code: UNREADABLE };
}

/**
 * The map, when every field the format of the document requires is of its
 * type. `pollSeconds` is not checked here: a value that is no interval is
 * the picker's own interval (`pollSecondsOf`). The reserved fields are not
 * checked either: a picker never requires them.
 */
export function readMapDocument(value: unknown): MapDocument | undefined {
  return guarded(() => {
    if (!isObject(value) || !isName(value.state) || !isName(value.chartHash) || !isText(value.chartPath)) return undefined;
    const { categories, rules } = value;
    if (!isObject(categories) || !Object.keys(categories).every((id) => isObject(categories[id]) && isText((categories[id] as Fields).priceRef))) return undefined;
    if (!isObject(rules) || !isNumber(rules.holdSeconds) || rules.holdSeconds <= 0 || !isNumber(rules.maxSeatsPerOrder) || rules.maxSeatsPerOrder < 1) return undefined;
    return value as unknown as MapDocument;
  });
}

/**
 * What a map's reserved `overlay` says a seat is sold as: the category of the
 * seat when it names one, else the category of its section; with no seat,
 * the category of the section. `undefined` when the map has no overlay, when
 * it names neither, or when it is not of its shape: the field is reserved,
 * and a picker goes without it.
 */
export function overlayCategory(map: MapDocument | null, sectionId: string, seatId?: string): string | undefined {
  return guarded(() => {
    const overlay: unknown = map?.overlay;
    if (!isObject(overlay)) return undefined;
    const { seats, sections } = overlay;
    if (seatId !== undefined && isObject(seats) && own(seats, seatId) && isText(seats[seatId])) return seats[seatId];
    if (isObject(sections) && own(sections, sectionId) && isText(sections[sectionId])) return sections[sectionId];
    return undefined;
  });
}

/** Availability, when every section has free counts that are numbers from 0 up, and a `v` that is a text when it has one. */
export function readAvailabilityDocument(value: unknown): AvailabilityDocument | undefined {
  return guarded(() => {
    if (!isObject(value) || !isObject(value.sections)) return undefined;
    const sections = value.sections;
    for (const id of Object.keys(sections)) {
      const entry = sections[id];
      if (!isObject(entry) || !isObject(entry.free) || !maybe(entry, 'v', isText)) return undefined;
      const free = entry.free;
      if (!Object.keys(free).every((category) => isNumber(free[category]) && (free[category] as number) >= 0)) return undefined;
    }
    return value as unknown as AvailabilityDocument;
  });
}

/** The taken seats of a section, when `taken` is a list of texts. */
export function readSectionTakenDocument(value: unknown): SectionTakenDocument | undefined {
  return guarded(() => {
    if (!isObject(value) || !isList(value.taken) || !value.taken.every(isText) || !maybe(value, 'v', isText)) return undefined;
    return value as unknown as SectionTakenDocument;
  });
}

const isHeldSeat = (value: unknown): value is HeldSeat =>
  isObject(value) && isName(value.seatId) && isText(value.section) && maybe(value, 'row', isText) && isText(value.seat) && isText(value.category);

const isHeldPlaces = (value: unknown): value is HeldPlaces =>
  isObject(value) && isName(value.areaId) && isText(value.area) && isText(value.category) && isCount(value.quantity);

/**
 * The most seconds a live hold may say it has left. A hold that says more
 * was answered with times that are not what they are said to be, in
 * milliseconds for one, or with no clock at all: a day is far above what any
 * hold lasts.
 */
export const MAX_HOLD_SECONDS = 86_400;

/** Whether a hold's state says that it holds its seats. Any other state is of a hold that has ended. */
export const holdsSeats = (state: string): boolean => state === 'active' || state === 'locked';

/**
 * A hold, when every field of it is of its type: the version a whole number
 * from 0 up, the two times numbers. For a hold that holds its seats the two
 * times must hold together too: it ends at the service's `now` or after it,
 * and no more than `MAX_HOLD_SECONDS` after it. One that ends at its `now`
 * has no time left, which the store takes as such. A hold that has ended may
 * end before its `now`. And a hold that holds its seats holds something: a
 * seat, or places of a quantity from 1, because a hold is never left empty.
 */
export function readHoldDocument(value: unknown): Hold | undefined {
  return guarded(() => {
    if (!isObject(value) || !isName(value.holdId) || !isName(value.state) || !isCount(value.version)) return undefined;
    if (!isNumber(value.expiresAt) || !isNumber(value.now)) return undefined;
    const left = value.expiresAt - value.now;
    if (holdsSeats(value.state) && !(left >= 0 && left <= MAX_HOLD_SECONDS)) return undefined;
    if (!isList(value.seats) || !value.seats.every(isHeldSeat)) return undefined;
    if (value.places !== undefined && (!isList(value.places) || !value.places.every(isHeldPlaces))) return undefined;
    if (holdsSeats(value.state) && value.seats.length === 0 && !(value.places ?? []).some((places) => places.quantity > 0)) return undefined;
    return value as unknown as Hold;
  });
}

/** The answer of a release, when `released` is true or false. */
export function readReleased(value: unknown): { released: boolean; state?: string } | undefined {
  return guarded(() => {
    if (!isObject(value) || typeof value.released !== 'boolean' || !maybe(value, 'state', isText)) return undefined;
    return value as unknown as { released: boolean; state?: string };
  });
}

const FLAGS: readonly string[] = ['wheelchair', 'companion', 'restricted_view'];
const isFlag = (value: unknown): value is SeatFlag => isText(value) && FLAGS.includes(value);
const isPoint = (value: unknown): boolean => isList(value) && value.length === 2 && value.every(isNumber);
const isExt = (value: unknown): boolean => isObject(value);

const isSeat = (value: unknown): value is Seat =>
  isObject(value) && isName(value.id) && isText(value.label) && maybe(value, 'category', isText) && isNumber(value.x) && isNumber(value.y) && isNumber(value.rank) &&
  isList(value.flags) && value.flags.every(isFlag) && maybe(value, 'ext', isExt);

const isRow = (value: unknown): value is Row =>
  isObject(value) && isName(value.id) && isText(value.label) && maybe(value, 'category', isText) && isList(value.seats) && value.seats.length > 0 && value.seats.every(isSeat) && maybe(value, 'ext', isExt);

const isSection = (value: unknown): value is Section =>
  isObject(value) && isName(value.id) && isText(value.name) && maybe(value, 'entrance', isText) && isText(value.defaultCategory) && isList(value.rows) && value.rows.length > 0 && value.rows.every(isRow) &&
  maybe(value, 'ext', isExt);

const isTable = (value: unknown): value is Table =>
  isObject(value) && isName(value.id) && isText(value.name) && maybe(value, 'entrance', isText) && isText(value.defaultCategory) && isList(value.seats) && value.seats.every(isSeat) && maybe(value, 'ext', isExt);

const isArea = (value: unknown): value is Area =>
  isObject(value) && isName(value.id) && isText(value.name) && maybe(value, 'entrance', isText) && isCount(value.capacity) && isText(value.defaultCategory) && isList(value.shape) && value.shape.every(isPoint) &&
  maybe(value, 'ext', isExt);

const isShape = (value: unknown): value is Shape =>
  isObject(value) && (value.kind === 'stage' || value.kind === 'wall' || value.kind === 'decor') && maybe(value, 'label', isText) && isList(value.points) && value.points.every(isPoint) && maybe(value, 'ext', isExt);

const isCategory = (value: unknown): value is Category => isObject(value) && isName(value.id) && isText(value.name) && isText(value.color) && maybe(value, 'ext', isExt);

const isIndexRow = (value: unknown): value is IndexRow =>
  isObject(value) && isName(value.id) && isText(value.label) && isCount(value.seatCount) && isList(value.span) && value.span.length === 6 && value.span.every(isNumber);

const isIndexSection = (value: unknown): value is IndexSection => {
  if (!isObject(value) || !isName(value.id) || !isText(value.name) || !maybe(value, 'entrance', isText) || !isText(value.defaultCategory) || !isCount(value.seatCount)) return false;
  const counts = value.seatsByCategory;
  if (!isObject(counts) || !Object.keys(counts).every((category) => isCount(counts[category]))) return false;
  return isList(value.bounds) && value.bounds.length === 4 && value.bounds.every(isNumber) && isList(value.rows) && value.rows.every(isIndexRow);
};

const isIndexLevel = (value: unknown): value is IndexLevel =>
  isObject(value) && isName(value.id) && isText(value.name) &&
  maybe(value, 'sections', (list) => isList(list) && list.every(isIndexSection)) &&
  maybe(value, 'areas', (list) => isList(list) && list.every(isArea)) &&
  maybe(value, 'tables', (list) => isList(list) && list.every(isTable)) &&
  maybe(value, 'shapes', (list) => isList(list) && list.every(isShape)) &&
  maybe(value, 'ext', isExt);

/** Whether a value says it is the index of a split chart, whatever else it holds. */
export const saysIndex = (value: unknown): boolean => guarded(() => isObject(value) && value.kind === 'chart-index') === true;

/**
 * The index of a split chart, when it has the shape of one: every field of
 * every level, section entry, table, area and shape of its type, and no id
 * twice among its levels, sections, tables, areas, rows and seats. That is
 * what a picker reads of it. It is not the validation of a chart: an index
 * comes from a service that validated the chart it split.
 */
export function readChartIndex(value: unknown): ChartIndex | undefined {
  return guarded(() => {
    if (!isObject(value) || value.schemaVersion !== 1 || value.kind !== 'chart-index' || !isText(value.name)) return undefined;
    if (!maybe(value, 'chartSchema', isText) || (value.units !== 'cm' && value.units !== 'm') || !maybe(value, 'ext', isExt)) return undefined;
    if (!isList(value.categories) || !value.categories.every(isCategory)) return undefined;
    if (!isList(value.levels) || value.levels.length === 0 || !value.levels.every(isIndexLevel)) return undefined;
    const ids = new Set<string>();
    const fresh = (id: string): boolean => !ids.has(id) && ids.add(id).has(id);
    for (const level of value.levels) {
      if (!fresh(level.id)) return undefined;
      for (const section of level.sections ?? []) if (!fresh(section.id) || !section.rows.every((row) => fresh(row.id))) return undefined;
      for (const table of level.tables ?? []) if (!fresh(table.id) || !table.seats.every((seat) => fresh(seat.id))) return undefined;
      for (const area of level.areas ?? []) if (!fresh(area.id)) return undefined;
    }
    return value as unknown as ChartIndex;
  });
}

/** One section of a split chart, when it is the section that was asked for, on the level the index has it on, and of its shape. */
export function readSectionDocument(value: unknown, sectionId: string, levelId: string): SectionDocument | undefined {
  return guarded(() => {
    if (!isObject(value) || value.schemaVersion !== 1 || value.kind !== 'chart-section' || value.levelId !== levelId) return undefined;
    if (!isSection(value.section) || value.section.id !== sectionId) return undefined;
    return value as unknown as SectionDocument;
  });
}
