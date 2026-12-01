// What the editor has selected, and what it calls things.
//
// A selection is items named by their ids (levels aside: sections, rows,
// seats, standing areas and tables, any mix of them), or one shape, which has
// no id and is held by the `ShapeRef` that `shapeRefs` gives. Across a change
// of the chart a selection is kept by two rules:
//
// - Items: the ids the new chart still has.
// - A shape: after the editor's own `moveShape` of that reference, the
//   reference at the same place, since a move makes a new object of the shape
//   and keeps its place; after any other change (an edit, an undo, a redo, a
//   chart opened, a draft restored), the reference whose shape is the very
//   object held, wherever it is now, and none where there is none. Never the
//   reference at the same place after such a change: that place may hold
//   another shape now.

import type { Chart, Level, Section, Shape, Table } from '../../format/index';
import type { ModelLevel } from '../../picker/canvas/model';
import { shapeRefs, type ShapeRef } from '../index';

export type ItemKind = 'level' | 'section' | 'row' | 'seat' | 'area' | 'table';

/** Something of the chart with an id, and what the editor needs to name it and find it. */
export interface Item {
  kind: ItemKind;
  id: string;
  levelId: string;
  /** The name of a level, a section, an area or a table; the label of a row or a seat. */
  name: string;
  /** For a row and a seat in a row: its section. */
  sectionId?: string;
  /** For a seat in a row: its row. */
  rowId?: string;
  /** For a seat at a table: its table. */
  tableId?: string;
  /** For a seat: where it is. */
  x?: number;
  y?: number;
}

export type ItemIndex = ReadonlyMap<string, Item>;

export type Selection = { kind: 'items'; ids: readonly string[] } | { kind: 'shape'; ref: ShapeRef } | null;

/** What a path of a problem names, for the editor to show: the chart, a category, a level, or something to select. */
export type Target = { kind: 'chart' } | { kind: 'category'; id: string } | { kind: 'level'; levelId: string } | { kind: 'select'; levelId: string; selection: Selection };

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Every item of the chart with an id, by its id. The first of two with one id is kept. */
export function itemsOf(chart: Chart): ItemIndex {
  const items = new Map<string, Item>();
  const add = (item: Item): void => {
    if (!items.has(item.id)) items.set(item.id, item);
  };
  for (const level of list<Level>(chart.levels)) {
    if (!isObject(level)) continue;
    add({ kind: 'level', id: level.id, levelId: level.id, name: level.name });
    for (const section of list<Section>(level.sections)) {
      if (!isObject(section)) continue;
      add({ kind: 'section', id: section.id, levelId: level.id, name: section.name });
      for (const row of list<Section['rows'][number]>(section.rows)) {
        if (!isObject(row)) continue;
        add({ kind: 'row', id: row.id, levelId: level.id, name: row.label, sectionId: section.id });
        for (const seat of list<Section['rows'][number]['seats'][number]>(row.seats)) {
          if (isObject(seat)) add({ kind: 'seat', id: seat.id, levelId: level.id, name: seat.label, sectionId: section.id, rowId: row.id, x: seat.x, y: seat.y });
        }
      }
    }
    for (const area of list<{ id: string; name: string }>(level.areas)) if (isObject(area)) add({ kind: 'area', id: area.id, levelId: level.id, name: area.name });
    for (const table of list<Table>(level.tables)) {
      if (!isObject(table)) continue;
      add({ kind: 'table', id: table.id, levelId: level.id, name: table.name });
      for (const seat of list<Table['seats'][number]>(table.seats)) if (isObject(seat)) add({ kind: 'seat', id: seat.id, levelId: level.id, name: seat.label, tableId: table.id, x: seat.x, y: seat.y });
    }
  }
  return items;
}

/** The selection kept across a change of the chart to `chart`, by the rules above. `moved` is the reference the editor itself just moved, if it did. */
export function reselect(selection: Selection, chart: Chart, items: ItemIndex, moved?: ShapeRef): Selection {
  if (selection === null) return null;
  if (selection.kind === 'items') {
    const ids = selection.ids.filter((id) => items.has(id));
    if (ids.length === 0) return null;
    return ids.length === selection.ids.length ? selection : { kind: 'items', ids };
  }
  const held = selection.ref;
  let refs: ShapeRef[];
  try {
    refs = shapeRefs(chart, held.levelId);
  } catch {
    return null;
  }
  if (moved !== undefined && moved.levelId === held.levelId && moved.index === held.index && moved.shape === held.shape) {
    const atPlace = refs[held.index];
    return atPlace === undefined ? null : { kind: 'shape', ref: atPlace };
  }
  const found = refs.find((ref) => ref.shape === held.shape);
  return found === undefined ? null : { kind: 'shape', ref: found };
}

/** The level a selection is on: that of its first item, or of its shape. */
export function levelOfSelection(selection: Selection, items: ItemIndex): string | undefined {
  if (selection === null) return undefined;
  if (selection.kind === 'shape') return selection.ref.levelId;
  for (const id of selection.ids) {
    const item = items.get(id);
    if (item !== undefined) return item.levelId;
  }
  return undefined;
}

/** A token of a JSON Pointer, as it names a key. */
const token = (part: string): string => part.replace(/~1/g, '/').replace(/~0/g, '~');
const indexAt = (value: string | undefined, of: unknown): number | undefined => {
  if (value === undefined || !/^(0|[1-9][0-9]*)$/.test(value)) return undefined;
  const at = Number(value);
  return at < list(of).length ? at : undefined;
};

/** What a JSON Pointer of a problem names: the deepest thing with an id, or a shape, a level, a category or the chart, that it reaches. */
export function targetOf(chart: Chart, path: string, items: ItemIndex): Target {
  const parts = path === '' ? [] : path.slice(1).split('/').map(token);
  if (parts[0] === 'categories') {
    const at = indexAt(parts[1], chart.categories);
    const category = at === undefined ? undefined : chart.categories[at];
    return isObject(category) ? { kind: 'category', id: category.id } : { kind: 'chart' };
  }
  if (parts[0] !== 'levels') return { kind: 'chart' };
  const levelAt = indexAt(parts[1], chart.levels);
  const level = levelAt === undefined ? undefined : chart.levels[levelAt];
  if (!isObject(level)) return { kind: 'chart' };
  const levelTarget: Target = { kind: 'level', levelId: level.id };
  const select = (id: string): Target => (items.has(id) ? { kind: 'select', levelId: level.id, selection: { kind: 'items', ids: [id] } } : levelTarget);
  const [, , kind, place, under, rowPlace, seats, seatPlace] = parts;
  if (kind === 'shapes') {
    const at = indexAt(place, level.shapes);
    const ref = at === undefined ? undefined : shapeRefs(chart, level.id)[at];
    return ref === undefined ? levelTarget : { kind: 'select', levelId: level.id, selection: { kind: 'shape', ref } };
  }
  if (kind === 'areas') {
    const at = indexAt(place, level.areas);
    const area = at === undefined ? undefined : level.areas?.[at];
    return isObject(area) ? select(area.id) : levelTarget;
  }
  if (kind === 'tables') {
    const at = indexAt(place, level.tables);
    const table = at === undefined ? undefined : level.tables?.[at];
    if (!isObject(table)) return levelTarget;
    const seatAt = under === 'seats' ? indexAt(rowPlace, table.seats) : undefined;
    const seat = seatAt === undefined ? undefined : table.seats[seatAt];
    return select(isObject(seat) ? seat.id : table.id);
  }
  if (kind === 'sections') {
    const at = indexAt(place, level.sections);
    const section = at === undefined ? undefined : level.sections?.[at];
    if (!isObject(section)) return levelTarget;
    const rowAt = under === 'rows' ? indexAt(rowPlace, section.rows) : undefined;
    const row = rowAt === undefined ? undefined : section.rows[rowAt];
    if (!isObject(row)) return select(section.id);
    const seatAt = seats === 'seats' ? indexAt(seatPlace, row.seats) : undefined;
    const seat = seatAt === undefined ? undefined : row.seats[seatAt];
    return select(isObject(seat) ? seat.id : row.id);
  }
  return levelTarget;
}

/** The seats of a selection, in the order of the chart: the seats it names, and those of the rows, sections and tables it names. */
export function seatsOf(chart: Chart, selection: Selection, items: ItemIndex): string[] {
  if (selection === null || selection.kind !== 'items') return [];
  const wanted = new Set(selection.ids);
  const levels = new Set<string>();
  for (const id of selection.ids) {
    const item = items.get(id);
    if (item !== undefined) levels.add(item.levelId);
  }
  const seats: string[] = [];
  for (const level of list<Level>(chart.levels)) {
    if (!isObject(level) || !levels.has(level.id)) continue;
    for (const section of list<Section>(level.sections)) {
      const whole = wanted.has(section.id);
      for (const row of list<Section['rows'][number]>(section.rows)) {
        const all = whole || wanted.has(row.id);
        for (const seat of list<Section['rows'][number]['seats'][number]>(row.seats)) if (all || wanted.has(seat.id)) seats.push(seat.id);
      }
    }
    for (const table of list<Table>(level.tables)) {
      const whole = wanted.has(table.id);
      for (const seat of list<Table['seats'][number]>(table.seats)) if (whole || wanted.has(seat.id)) seats.push(seat.id);
    }
  }
  return seats;
}

const KIND_WORDS: Record<Shape['kind'], string> = { stage: 'Stage', wall: 'Wall', decor: 'Decor' };

/** A shape as the editor names it: its kind, and its label where it has one. */
export function shapeTitle(shape: Shape, between = ': '): string {
  const kind = KIND_WORDS[shape.kind] ?? 'Shape';
  return shape.label === undefined ? kind : `${kind}${between}${shape.label}`;
}

/** An item as the editor names it in its own words: "Section: Stalls", "Seat 3, row B, Stalls"; with `between` " ", "Section Stalls". */
export function itemTitle(item: Item, items: ItemIndex, between = ': '): string {
  const sectionName = item.sectionId === undefined ? undefined : items.get(item.sectionId)?.name;
  switch (item.kind) {
    case 'seat': {
      if (item.tableId !== undefined) return `Seat ${item.name}, ${items.get(item.tableId)?.name ?? item.tableId}`;
      const rowName = item.rowId === undefined ? '' : (items.get(item.rowId)?.name ?? item.rowId);
      return `Seat ${item.name}, row ${rowName}, ${sectionName ?? ''}`;
    }
    case 'row':
      return `Row ${item.name}, ${sectionName ?? ''}`;
    case 'section':
      return `Section${between}${item.name}`;
    case 'area':
      return `Area${between}${item.name}`;
    case 'table':
      return `Table${between}${item.name}`;
    default:
      return item.name;
  }
}

/** The heading of a selection. */
export function selectionTitle(selection: Selection, items: ItemIndex): string {
  if (selection === null) return '';
  if (selection.kind === 'shape') return shapeTitle(selection.ref.shape);
  const first = items.get(selection.ids[0] ?? '');
  const title = first === undefined ? '' : itemTitle(first, items);
  return selection.ids.length === 1 ? title : `${selection.ids.length} selected: ${title} and ${selection.ids.length - 1} more`;
}

/** Where a problem is, in words: what its path names. */
export function placeOfProblem(chart: Chart, path: string, items: ItemIndex): string {
  const target = targetOf(chart, path, items);
  switch (target.kind) {
    case 'chart':
      return 'The chart';
    case 'category':
      return `Category ${chart.categories.find((category) => category.id === target.id)?.name ?? target.id}`;
    case 'level':
      return items.get(target.levelId)?.name ?? target.levelId;
    default: {
      const selection = target.selection;
      if (selection === null) return 'The chart';
      if (selection.kind === 'shape') return shapeTitle(selection.ref.shape, ' ');
      const item = items.get(selection.ids[0] ?? '');
      return item === undefined ? 'The chart' : itemTitle(item, items, ' ');
    }
  }
}

/** A line the canvas draws about the selection, in chart units: flat x, y pairs, closed or not, or a ring about a seat. */
export interface Mark {
  points: number[];
  closed: boolean;
  /** A ring of this radius, in chart units, about the one point. */
  ring?: number;
}

/** The marks of a selection on a level of the model: the outline of each place, area and shape, a line along each row, and a ring about each seat. */
export function marksOf(selection: Selection, chart: Chart, items: ItemIndex, level: ModelLevel | undefined): Mark[] {
  if (selection === null || level === undefined) return [];
  if (selection.kind === 'shape') {
    if (selection.ref.levelId !== level.id) return [];
    // Every kind of shape is drawn closed, decor as its outline alone.
    return [{ points: selection.ref.shape.points.flatMap((point) => [point[0], point[1]]), closed: true }];
  }
  const marks: Mark[] = [];
  const places = new Map(level.places.map((place) => [place.id, place]));
  const areas = new Map(level.areas.map((area) => [area.id, area]));
  const wanted = new Set(selection.ids);
  for (const id of selection.ids) {
    const item = items.get(id);
    if (item === undefined || item.levelId !== level.id) continue;
    if (item.kind === 'section' || item.kind === 'table') {
      const place = places.get(id);
      if (place !== undefined && place.outline.length >= 6) marks.push({ points: [...place.outline], closed: true });
    } else if (item.kind === 'area') {
      const area = areas.get(id);
      if (area !== undefined) marks.push({ points: area.shape.flatMap((point) => [point[0], point[1]]), closed: true });
    } else if (item.kind === 'seat' && item.x !== undefined && item.y !== undefined) {
      const holder = places.get(item.sectionId ?? item.tableId ?? '');
      marks.push({ points: [item.x, item.y], closed: false, ring: (holder?.pitch ?? level.pitch) * 0.5 });
    }
  }
  // A row: a line through its seats.
  for (const section of chart.levels.find((each) => each.id === level.id)?.sections ?? []) {
    for (const row of section.rows) if (wanted.has(row.id)) marks.push({ points: row.seats.flatMap((seat) => [seat.x, seat.y]), closed: false });
  }
  return marks;
}
