// The editor's draft: the chart it shows, kept in the browser's storage so
// that a person who leaves the page finds it offered again on return. It is
// the chart's text, as `serializeChart` writes it, under `DRAFT_KEY`, written
// `DRAFT_DELAY_MS` after the last change (one write for a burst of changes),
// and at once when the page is hidden or the editor goes.
//
// The storage may be missing, full, or refused to the page: reaching it can
// throw, and so can each read and write. Every call here catches that, so the
// editor works the same without a storage, and only keeps no draft.
//
// What is read back is the editor's own writing, though anything else may
// have written that key: it is taken only where it has the shape of a chart
// an editor could hold, a valid one or one still being made, and is otherwise
// left as if there were none.

import type { Chart } from '../../format/index';
import { serializeChart } from '../serialize';
import type { Timers } from './timers';

/** The key of the draft in the browser's storage. */
export const DRAFT_KEY = 'open-seatmap.editor.draft';
/** How long after the last change the draft is written, in milliseconds. */
export const DRAFT_DELAY_MS = 500;

/** Where a draft is kept. No call of it throws. */
export interface DraftStore {
  /** The text kept, or `null` where there is none or it cannot be read. */
  read(): string | null;
  /** Keeps `text`; false where it could not. */
  write(text: string): boolean;
  /** Forgets what is kept. */
  clear(): void;
}

/** The timers a draft is written by: the page's own (`pageTimers`), or a test's. */
export type DraftTimers = Timers;

/**
 * A store over a `Storage` that `get` reaches at each call: none where it gives `null`. Reaching it may throw as a
 * read or a write may, and each call catches all three.
 */
export function storageStore(get: () => Storage | null | undefined, key: string = DRAFT_KEY): DraftStore {
  const storage = (): Storage | null => get() ?? null;
  return {
    read() {
      try {
        return storage()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    write(text) {
      try {
        const reached = storage();
        if (reached === null) return false;
        reached.setItem(key, text);
        return true;
      } catch {
        return false;
      }
    },
    clear() {
      try {
        storage()?.removeItem(key);
      } catch {
        // Nothing is kept that could be forgotten.
      }
    },
  };
}

/** The page's `localStorage`, reached at each call. */
export const browserStore = (): DraftStore => storageStore(() => (typeof window === 'undefined' ? null : window.localStorage));


export interface DraftKeeper {
  /** Keeps `chart`, `delayMs` after the last call of this. */
  schedule(chart: Chart): void;
  /** Keeps at once the chart a call of `schedule` is waiting with, if any. */
  flush(): void;
  /** Forgets the chart a call of `schedule` is waiting with. */
  cancel(): void;
}

export function createDraftKeeper(store: DraftStore, timers: DraftTimers, delayMs: number = DRAFT_DELAY_MS): DraftKeeper {
  let waiting: Chart | undefined;
  let handle: unknown;
  let armed = false;
  const disarm = (): void => {
    if (armed) timers.clear(handle);
    armed = false;
  };
  const write = (): void => {
    armed = false;
    const chart = waiting;
    waiting = undefined;
    if (chart === undefined) return;
    let text: string;
    try {
      text = serializeChart(chart);
    } catch {
      // A value no file can hold (a number that is not finite): no draft, rather than an error in a timer.
      return;
    }
    store.write(text);
  };
  return {
    schedule(chart) {
      waiting = chart;
      disarm();
      handle = timers.set(write, delayMs);
      armed = true;
    },
    flush() {
      disarm();
      write();
    },
    cancel() {
      disarm();
      waiting = undefined;
    },
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const optionalText = (value: unknown): boolean => value === undefined || isText(value);
const listOf = (value: unknown, each: (item: unknown) => boolean): boolean => Array.isArray(value) && value.every(each);
const optionalList = (value: unknown, each: (item: unknown) => boolean): boolean => value === undefined || listOf(value, each);
const isPoint = (value: unknown): boolean => Array.isArray(value) && value.length === 2 && isNumber(value[0]) && isNumber(value[1]);

const isSeat = (seat: unknown): boolean =>
  isObject(seat) && isText(seat.id) && isText(seat.label) && isNumber(seat.x) && isNumber(seat.y) && isNumber(seat.rank) && listOf(seat.flags, isText) && optionalText(seat.category);
const isRow = (row: unknown): boolean => isObject(row) && isText(row.id) && isText(row.label) && optionalText(row.category) && listOf(row.seats, isSeat);
const isPlace = (place: Record<string, unknown>): boolean => isText(place.id) && isText(place.name) && isText(place.defaultCategory) && optionalText(place.entrance);
const isSection = (section: unknown): boolean => isObject(section) && isPlace(section) && listOf(section.rows, isRow);
const isArea = (area: unknown): boolean => isObject(area) && isPlace(area) && isNumber(area.capacity) && listOf(area.shape, isPoint);
const isTable = (table: unknown): boolean => isObject(table) && isPlace(table) && listOf(table.seats, isSeat);
const isShape = (shape: unknown): boolean => isObject(shape) && isText(shape.kind) && optionalText(shape.label) && listOf(shape.points, isPoint);
const isLevel = (level: unknown): boolean =>
  isObject(level) && isText(level.id) && isText(level.name) && optionalList(level.sections, isSection) && optionalList(level.areas, isArea) && optionalList(level.tables, isTable) && optionalList(level.shapes, isShape);
const isCategory = (category: unknown): boolean => isObject(category) && isText(category.id) && isText(category.name) && isText(category.color);

/** Whether a value has the shape of a chart an editor holds: every value the editor reads of the type it reads. A valid chart has it. */
export function isChartLike(value: unknown): value is Chart {
  return isObject(value) && isText(value.name) && (value.units === 'cm' || value.units === 'm') && listOf(value.categories, isCategory) && listOf(value.levels, isLevel);
}

/** The chart a draft's text holds, or `null` where there is none, or it is not JSON or not of the shape of a chart. */
export function readDraft(text: string | null): Chart | null {
  if (text === null || text === '') return null;
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  return isChartLike(doc) ? doc : null;
}
