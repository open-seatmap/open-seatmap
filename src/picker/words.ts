// The words of the map, in the texts of the picker: a seat, a place and what
// is free in it, as the line over the map and the status region say them,
// and the caption a place's plate carries on the map. The canvas draws no
// word of its own: the map view makes these and hands them to the draw.
//
// A function here holds nothing from one call to the next. The words of a
// seat and of a place are made from `Words`, which the view hands over as the
// store's state is when it asks; a caption from the store's state and the
// options the store was made with.

import { seatCategory, type Row, type Seat, type Section, type Table } from '../format/index';
import type { PickerOptions, PickerState } from './api';
import type { ModelLevel } from './canvas/model';
import type { Caption } from './canvas/renderer';
import { overlayCategory } from './documents';
import { STATUS_KEYS, askedOfHost, flagWords, knownStatus } from './list/section';
import { isName } from './shared';
import type { StringKey } from './strings';

/** The text of a key, the host's where it gave one, with its values filled in. */
export type TextFn = (key: StringKey, vars?: Record<string, string | number>) => string;

/** Where a seat of the chart is, for its name: its place, its row, the seat. */
export interface SeatInfo {
  placeId: string;
  /** What its place is called: `section.name` of a section, a table's own name. */
  name: string;
  row: Row | undefined;
  seat: Seat;
  place: Section | Table;
}

/** What the words of a seat and of a place are made from: the store's state, the seats of the hold, the seats the view knows, and the texts. */
export interface Words {
  state: PickerState | undefined;
  held: ReadonlySet<string>;
  seats: ReadonlyMap<string, SeatInfo>;
  text: TextFn;
  /** The parts of one name, joined by `text.separator`. */
  join: (parts: readonly string[]) => string;
}

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

/** The free places of each category, in words: the category's name and price where they are known. */
export function freeWords(counts: Record<string, number> | undefined, words: Words): string[] {
  const { state, text } = words;
  if (state === undefined || counts === undefined) return [];
  const said: string[] = [];
  for (const category of new Set([...Object.keys(state.map?.categories ?? {}), ...Object.keys(counts)])) {
    if (!own(counts, category)) continue;
    const known = state.categories[category];
    if (known?.name !== undefined) said.push(known.name);
    if (known?.price !== undefined) said.push(known.price);
    said.push(text('section.free', { count: counts[category] ?? 0 }));
  }
  return said;
}

/**
 * A seat in words: its place, its row and its label, its price and its
 * flags, and its state where that is known (`knownStatus`): a seat whose
 * place the store no longer reads is called neither free nor taken, and
 * neither is a seat the host is asked about (`askedOfHost`).
 */
export function seatName(seatId: string, words: Words): string | undefined {
  const { state, held, seats, text, join } = words;
  const info = seats.get(seatId);
  if (info === undefined || state === undefined) return undefined;
  const status = knownStatus(state, held, seatId, info.placeId);
  const parts = [info.name];
  if (info.row !== undefined) parts.push(text('row.name', { name: info.row.label }));
  parts.push(text('seat.name', { name: info.seat.label }));
  const category = overlayCategory(state.map, info.placeId, seatId) ?? seatCategory(info.seat, info.row, info.place);
  const price = state.categories[category]?.price;
  if (price !== undefined) parts.push(price);
  parts.push(...flagWords(words, info.seat.flags));
  if (status !== undefined && !askedOfHost(state, seatId)) parts.push(text(STATUS_KEYS[status]));
  return join(parts);
}

/** A place of a level in words: its name (`section.name` for a section), and what is free in it (`freeWords`). */
export function placeWords(level: ModelLevel, placeId: string, words: Words): string | undefined {
  const place = level.places.find((candidate) => candidate.id === placeId);
  if (place === undefined) return undefined;
  const name = place.kind === 'section' ? words.text('section.name', { name: place.name }) : place.name;
  return words.join([name, ...freeWords(words.state?.free[placeId], words)]);
}

/** A place of the store's index: a section, a table or a standing area, by id. */
function indexPlace(state: PickerState, placeId: string): { kind: 'section' | 'table' | 'area'; name: string; defaultCategory: string } | undefined {
  for (const level of state.index?.levels ?? []) {
    const section = level.sections?.find((one) => one.id === placeId);
    if (section !== undefined) return { kind: 'section', name: section.name, defaultCategory: section.defaultCategory };
    const table = level.tables?.find((one) => one.id === placeId);
    if (table !== undefined) return { kind: 'table', name: table.name, defaultCategory: table.defaultCategory };
    const area = level.areas?.find((one) => one.id === placeId);
    if (area !== undefined) return { kind: 'area', name: area.name, defaultCategory: area.defaultCategory };
  }
  return undefined;
}

/**
 * The caption of a place: `title`, its name (`section.name` of a section, a
 * table's or a standing area's own); `detail`, the name and price the host's
 * `categoryText` gives the category it is sold as (the map's overlay for it,
 * else its default category): both in `section.category`, either alone as it
 * is, and none where the host gives neither, whatever the chart calls it;
 * `free`, how many of its places are free, all its categories together, in
 * `section.free`, and none where availability says nothing of it. `null` for
 * a place the store's index has not.
 */
export function captionOf(placeId: string, state: PickerState, options: PickerOptions, text: TextFn): Caption | null {
  const place = indexPlace(state, placeId);
  if (place === undefined) return null;
  const title = place.kind === 'section' ? text('section.name', { name: place.name }) : place.name;
  const category = overlayCategory(state.map, placeId) ?? place.defaultCategory;
  const given: unknown = options.categoryText;
  const host: unknown = typeof given === 'object' && given !== null && own(given, category) ? (given as Record<string, unknown>)[category] : undefined;
  const words: { name?: unknown; price?: unknown } = typeof host === 'object' && host !== null ? host : {};
  const name = isName(words.name) ? words.name : undefined;
  const price = isName(words.price) ? words.price : undefined;
  const detail = name !== undefined && price !== undefined ? text('section.category', { name, price }) : (name ?? price ?? '');
  const counts: unknown = own(state.free, placeId) ? state.free[placeId] : undefined;
  let free = '';
  if (typeof counts === 'object' && counts !== null) {
    let sum = 0;
    for (const value of Object.values(counts)) if (typeof value === 'number' && value >= 0 && Number.isFinite(value)) sum += value;
    free = text('section.free', { count: sum });
  }
  return { title, detail, free };
}
