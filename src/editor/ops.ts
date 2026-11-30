// The edits of a chart. Each takes a chart and gives a new one: the chart it
// was given is left as it was, and the new one shares with it every object
// the edit did not change. An edit of one seat makes a new seat, row,
// section, level and chart, and nothing else, so an edit costs the path to
// what it changes whatever the size of the chart, and a history can keep
// every chart it passed through.
//
// What an edit refuses, it refuses with an `EditorError` and changes nothing:
// an id that names nothing in the chart (`not_found`); an id it would add
// that the chart has already, or a category that something still names
// (`in_use`); and a value the format does not take on its own, or a target of
// another kind than the edit changes (`invalid`). No edit renames an id or
// changes an ext once it is in the chart, so ids, names, outlines and `ext`
// are held to the format when they are added. What depends on the rest of
// the chart is left to `validateChart`: that names and labels are unique,
// that a level holds something, that a companion seat has a wheelchair seat
// beside it, and the format's ceilings on counts. A chart passes through such
// states while a person edits it: two seats swap their labels through a
// moment in which they share one.

import { checkFinite, checkId, checkPoint, checkText, checkWhole, shown } from '../build/checks';
import { generateRows, generateTable, type RowsSpec } from '../build/index';
import { CEILINGS } from '../format/ceilings';
import type { Area, Category, Chart, Ext, Level, Point, Row, Seat, SeatFlag, Section, Shape, Table } from '../format/model';
import { loneSurrogate, noncharacter } from '../format/text';

/**
 * Why an edit was refused.
 *
 * - `not_found`: an id the edit was given names nothing in the chart: a
 *   level, a category, or what the edit changes or removes.
 * - `in_use`: an id the edit would add is the id of something in the chart
 *   already (a category id, of another category), or the category it would
 *   remove is still named by a section, an area, a table, a row or a seat.
 * - `invalid`: a value the edit was given is not one the format takes (a
 *   name, a label or an entrance that is not printable text, an id that is
 *   not an id, a colour, a unit, a flag, a capacity, an outline, an ext, a
 *   number that is not finite, a coordinate beyond the format's ceiling, a
 *   spec the builders refuse), or an id names something of another kind than
 *   the edit changes, such as a section given to `relabel`.
 */
export type EditorErrorCode = 'not_found' | 'in_use' | 'invalid';

/** What an edit throws when it refuses. The chart it was given is unchanged. */
export class EditorError extends Error {
  readonly code: EditorErrorCode;

  constructor(code: EditorErrorCode, message: string) {
    super(message);
    this.name = 'EditorError';
    this.code = code;
  }
}

/**
 * The keys of each object of the format, in the order of its properties in
 * `spec/v1/chart.schema.json`; a test holds this table to the schema. An edit
 * refuses an object with a key that is not here, and `serializeChart` writes
 * the keys in this order.
 */
export const KEYS = Object.freeze({
  chart: Object.freeze(['$schema', 'schemaVersion', 'name', 'units', 'categories', 'levels', 'ext']),
  category: Object.freeze(['id', 'name', 'color', 'ext']),
  seat: Object.freeze(['id', 'label', 'category', 'x', 'y', 'rank', 'flags', 'ext']),
  level: Object.freeze(['id', 'name', 'sections', 'areas', 'tables', 'shapes', 'ext']),
  section: Object.freeze(['id', 'name', 'entrance', 'defaultCategory', 'rows', 'ext']),
  row: Object.freeze(['id', 'label', 'category', 'seats', 'ext']),
  area: Object.freeze(['id', 'name', 'entrance', 'capacity', 'defaultCategory', 'shape', 'ext']),
  table: Object.freeze(['id', 'name', 'entrance', 'defaultCategory', 'seats', 'ext']),
  shape: Object.freeze(['kind', 'label', 'points', 'ext']),
});

export type ObjectKind = keyof typeof KEYS;

/** The values of the format's enumerations, as the schema lists them; a test holds them to it. */
export const ENUMS = Object.freeze({
  units: Object.freeze(['cm', 'm'] as const),
  kind: Object.freeze(['stage', 'wall', 'decor'] as const),
  flags: Object.freeze(['wheelchair', 'companion', 'restricted_view'] as const),
});

/** The bounds of an `ext`, as `$defs/ext` of the schema states them; a test holds them to it. */
export const EXT_BOUNDS = Object.freeze({ keys: 16, key: /^[a-z][a-z0-9_]{0,31}$/, stringCodePoints: 256 });

/** The colours the categories an editor makes are given, in turn: the first is the one of `emptyChart`. */
export const PALETTE: readonly string[] = Object.freeze(['#1F6FEB', '#D29922', '#8250DF', '#CF222E', '#1A7F37', '#6E7781', '#BF3989', '#0A7EA4']);

/** The name of the category of a seat that nothing else prices. */
export const STANDARD = 'Standard';

/** The one level of a new chart. */
export const FIRST_LEVEL = Object.freeze({ id: 'L1', name: 'Level 1' });

const COLOR = /^#[0-9A-Fa-f]{6}$/;

/** A refusal of a value, as an `EditorError`. */
export const invalid = (message: string): EditorError => new EditorError('invalid', message);

/** Runs a check of the builders, and makes its refusal an `EditorError` with its message. */
export function refusing<T>(check: () => T): T {
  try {
    return check();
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) throw invalid(error.message);
    throw error;
  }
}

/** Refuses a value that is not printable text, which every name, label and entrance is. */
export function checkLabel(value: unknown, what: string): void {
  refusing(() => checkText(value, what));
}

/** Refuses a coordinate farther from zero than the format allows. */
export function checkCoordinate(value: number, what: string): void {
  if (!(Math.abs(value) <= CEILINGS.coordinateAbs)) throw invalid(`${what} would be at ${String(value)}, farther from zero than the ${CEILINGS.coordinateAbs} the format allows`);
}

function checkObject(value: unknown, kind: ObjectKind, what: string, without: readonly string[] = []): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid(`${what} is an object`);
  const keys: readonly string[] = KEYS[kind];
  for (const key of Object.keys(value)) {
    if (!keys.includes(key) || without.includes(key)) throw invalid(`${what} has the key ${shown(key)}, which this edit does not take`);
  }
}

/** The number of code points of a text, a lone surrogate counted as one. */
function codePoints(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff && (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00) index += 1;
    count += 1;
  }
  return count;
}

/** Refuses an ext outside the bounds of `$defs/ext`, and its strings that hold a lone surrogate or a noncharacter. */
function checkExt(value: unknown, what: string): void {
  if (value === undefined) return;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid(`the ext of ${what} is an object`);
  const keys = Object.keys(value);
  if (keys.length > EXT_BOUNDS.keys) throw invalid(`the ext of ${what} has ${keys.length} keys, and an ext has ${EXT_BOUNDS.keys} at most`);
  for (const key of keys) {
    if (!EXT_BOUNDS.key.test(key)) throw invalid(`the key ${shown(key)} of the ext of ${what} is not a lower-case name of at most 32 characters`);
    const item: unknown = (value as Record<string, unknown>)[key];
    if (typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) continue;
    if (typeof item === 'string' && codePoints(item) <= EXT_BOUNDS.stringCodePoints && loneSurrogate(item) === -1 && noncharacter(item) === -1) continue;
    throw invalid(`the value of ${shown(key)} in the ext of ${what} is not a string of at most 256 code points with no lone surrogate and no noncharacter, a finite number, true or false`);
  }
}

/** The corners of an outline, refused unless they are 3 to the format's most, each an x and a y within its ceiling. A copy. */
function checkOutline(points: unknown, what: string): Point[] {
  if (!Array.isArray(points) || points.length < 3 || points.length > CEILINGS.pointsPerShape) {
    throw invalid(`${what} is a list of 3 to ${CEILINGS.pointsPerShape} corners`);
  }
  return points.map((point: unknown, index): Point => {
    refusing(() => checkPoint(point, `corner ${index + 1} of ${what}`));
    const [x, y] = point as Point;
    checkCoordinate(x, `corner ${index + 1} of ${what}`);
    checkCoordinate(y, `corner ${index + 1} of ${what}`);
    return [x, y];
  });
}

/** A copy of an object an edit was given, without its keys whose value is undefined; its ext is a copy too. */
function copyOf<T extends object>(item: T): T {
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(item)) {
    const value: unknown = (item as Record<string, unknown>)[key];
    if (value !== undefined) copy[key] = key === 'ext' ? { ...(value as Ext) } : value;
  }
  return copy as T;
}

type Kind = 'level' | 'section' | 'row' | 'seat' | 'area' | 'table';

/** Every id of a chart, with the kind of what has it: one namespace for levels, sections, rows, seats, areas and tables. */
function idsOf(chart: Chart): Map<string, Kind> {
  const ids = new Map<string, Kind>();
  const add = (id: string, kind: Kind): void => {
    if (!ids.has(id)) ids.set(id, kind);
  };
  for (const level of chart.levels) {
    add(level.id, 'level');
    for (const section of level.sections ?? []) {
      add(section.id, 'section');
      for (const row of section.rows) {
        add(row.id, 'row');
        for (const seat of row.seats) add(seat.id, 'seat');
      }
    }
    for (const area of level.areas ?? []) add(area.id, 'area');
    for (const table of level.tables ?? []) {
      add(table.id, 'table');
      for (const seat of table.seats) add(seat.id, 'seat');
    }
  }
  return ids;
}

/** Refuses ids an edit would add when the chart has one of them already, or when two of them are one. */
function checkUnused(chart: Chart, ids: readonly string[]): void {
  const used = idsOf(chart);
  const seen = new Set<string>();
  for (const id of ids) {
    const kind = used.get(id);
    if (kind !== undefined) throw new EditorError('in_use', `the id ${shown(id)} is the id of a ${kind} of the chart already`);
    if (seen.has(id)) throw new EditorError('in_use', `the id ${shown(id)} would be the id of two things that this edit adds`);
    seen.add(id);
  }
}

/** The ids an edit is given, as a set; refused unless they are a list of strings. */
function idSet(ids: unknown, what: string): Set<string> {
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) throw invalid(`${what} are a list of ids`);
  return new Set(ids as string[]);
}

/**
 * Refuses an edit that did not find every id it was given: `not_found` for
 * an id that names nothing in the chart, `invalid` for one of something the
 * edit does not change.
 */
function checkFound(chart: Chart, wanted: Iterable<string>, found: Set<string>, takes: string): void {
  let kinds: Map<string, Kind> | undefined;
  for (const id of wanted) {
    if (found.has(id)) continue;
    if (kinds === undefined) kinds = idsOf(chart);
    const kind = kinds.get(id);
    if (kind === undefined) throw new EditorError('not_found', `nothing in the chart has the id ${shown(id)}`);
    throw invalid(`${shown(id)} is the id of a ${kind}, and this edit changes ${takes}`);
  }
}

function levelIndex(chart: Chart, levelId: string): number {
  const index = chart.levels.findIndex((level) => level.id === levelId);
  if (index === -1) throw new EditorError('not_found', `no level of the chart has the id ${shown(levelId)}`);
  return index;
}

function withLevel(chart: Chart, index: number, level: Level): Chart {
  const levels = chart.levels.slice();
  levels[index] = level;
  return { ...chart, levels };
}

function checkCategory(chart: Chart, id: unknown, what: string): void {
  if (!chart.categories.some((category) => category.id === id)) throw new EditorError('not_found', `no category of the chart has the id ${shown(id)}, which ${what} names`);
}

/** What an edit does to each item of a kind: the item itself when it does not change it, a new one when it does, `null` to remove it. */
type Edit<T> = (item: T) => T | null;

interface Edits {
  level?: Edit<Level>;
  section?: Edit<Section>;
  row?: Edit<Row>;
  seat?: Edit<Seat>;
  area?: Edit<Area>;
  table?: Edit<Table>;
}

/** A list with an edit made to each item: the list itself when no item changed. */
function editList<T>(list: T[], edit: Edit<T>): T[] {
  let edited: T[] | undefined;
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index] as T;
    const next = edit(item);
    if (next === item && edited === undefined) continue;
    if (edited === undefined) edited = list.slice(0, index);
    if (next !== null) edited.push(next);
  }
  return edited ?? list;
}

/** A level with one of its lists replaced. A list the edit emptied is taken out, as if the level never had it. */
function withList(level: Level, key: 'sections' | 'areas' | 'tables', list: unknown[]): Level {
  if (list === level[key]) return level;
  const next = { ...level, [key]: list } as Level;
  if (list.length === 0) delete next[key];
  return next;
}

/**
 * The chart with the edits made to everything of their kinds. The seats of a
 * row are edited before the row, the rows of a section before the section,
 * and so on up to the level, so that each edit sees what is below it as
 * edited. Nothing is copied that no edit changed, and no part of the chart is
 * walked that no edit reads.
 */
function rewrite(chart: Chart, edits: Edits): Chart {
  const { seat, row } = edits;
  const deep = seat !== undefined || row !== undefined;
  const levels = editList(chart.levels, (level) => {
    let next = level;
    if (level.sections !== undefined && (deep || edits.section !== undefined)) {
      const sections = editList(level.sections, (section) => {
        let changed = section;
        if (deep) {
          const rows = editList(section.rows, (item) => {
            let edited = item;
            if (seat !== undefined) {
              const seats = editList(item.seats, seat);
              if (seats !== item.seats) edited = { ...item, seats };
            }
            return row === undefined ? edited : row(edited);
          });
          if (rows !== section.rows) changed = { ...section, rows };
        }
        return edits.section === undefined ? changed : edits.section(changed);
      });
      next = withList(next, 'sections', sections);
    }
    if (level.areas !== undefined && edits.area !== undefined) next = withList(next, 'areas', editList(level.areas, edits.area));
    if (level.tables !== undefined && (seat !== undefined || edits.table !== undefined)) {
      const tables = editList(level.tables, (table) => {
        let changed = table;
        if (seat !== undefined) {
          const seats = editList(table.seats, seat);
          if (seats !== table.seats) changed = { ...table, seats };
        }
        return edits.table === undefined ? changed : edits.table(changed);
      });
      next = withList(next, 'tables', tables);
    }
    return edits.level === undefined ? next : edits.level(next);
  });
  return levels === chart.levels ? chart : { ...chart, levels };
}

/**
 * A new chart: one level, `L1` named "Level 1", and one category, `C1`
 * named "Standard". It is not valid yet: a level holds at least one section,
 * area or table.
 *
 * @throws {EditorError} `invalid` for a name that is not printable text, or units other than `cm` and `m`.
 */
export function emptyChart(name: string, units: 'cm' | 'm'): Chart {
  checkLabel(name, 'the name of the chart');
  if (!ENUMS.units.includes(units)) throw invalid(`the units of a chart are "cm" or "m": ${shown(units)}`);
  return {
    schemaVersion: 1,
    name,
    units,
    categories: [{ id: 'C1', name: STANDARD, color: PALETTE[0] as string }],
    levels: [{ ...FIRST_LEVEL }],
  };
}

/**
 * The chart with a level after its others: a second floor, a balcony. It
 * holds nothing yet, and the chart is not valid until it does.
 *
 * @throws {EditorError} `in_use` for an id the chart has; `invalid` for an id, a name or an ext the format refuses.
 */
export function addLevel(chart: Chart, level: { id: string; name: string; ext?: Ext }): Chart {
  checkObject(level, 'level', 'the level', ['sections', 'areas', 'tables', 'shapes']);
  refusing(() => checkId(level.id, 'the id of the level'));
  checkLabel(level.name, 'the name of the level');
  checkExt(level.ext, 'the level');
  checkUnused(chart, [level.id]);
  return { ...chart, levels: [...chart.levels, copyOf(level)] };
}

/**
 * The chart with a category after its others.
 *
 * @throws {EditorError} `in_use` for the id of a category the chart has; `invalid` for an id, a name, a colour or an ext the format refuses.
 */
export function addCategory(chart: Chart, category: Category): Chart {
  checkObject(category, 'category', 'the category');
  refusing(() => checkId(category.id, 'the id of the category'));
  checkLabel(category.name, 'the name of the category');
  if (typeof category.color !== 'string' || !COLOR.test(category.color)) throw invalid(`the colour of a category is #RRGGBB: ${shown(category.color)}`);
  checkExt(category.ext, 'the category');
  if (chart.categories.some((item) => item.id === category.id)) throw new EditorError('in_use', `the chart has a category with the id ${shown(category.id)} already`);
  return { ...chart, categories: [...chart.categories, copyOf(category)] };
}

/** What names a category first, in the order of the chart: words for a message. */
function categoryUser(chart: Chart, id: string): string | undefined {
  for (const level of chart.levels) {
    for (const section of level.sections ?? []) {
      if (section.defaultCategory === id) return `the section ${shown(section.id)}`;
      for (const row of section.rows) {
        if (row.category === id) return `the row ${shown(row.id)}`;
        for (const seat of row.seats) if (seat.category === id) return `the seat ${shown(seat.id)}`;
      }
    }
    for (const area of level.areas ?? []) if (area.defaultCategory === id) return `the area ${shown(area.id)}`;
    for (const table of level.tables ?? []) {
      if (table.defaultCategory === id) return `the table ${shown(table.id)}`;
      for (const seat of table.seats) if (seat.category === id) return `the seat ${shown(seat.id)}`;
    }
  }
  return undefined;
}

/**
 * The chart without a category. It is refused while a section, an area or a
 * table has it as its `defaultCategory`, or a row or a seat as its own.
 *
 * @throws {EditorError} `not_found` for a category the chart does not have; `in_use` for one something names.
 */
export function removeCategory(chart: Chart, id: string): Chart {
  if (!chart.categories.some((category) => category.id === id)) throw new EditorError('not_found', `no category of the chart has the id ${shown(id)}`);
  const user = categoryUser(chart, id);
  if (user !== undefined) throw new EditorError('in_use', `the category ${shown(id)} is the category of ${user}, and of anything else that names it: give them another first`);
  return { ...chart, categories: chart.categories.filter((category) => category.id !== id) };
}

/**
 * The chart with a section after the others of a level, its rows made by
 * `generateRows` from `rows`: row ids are `${idPrefix}-R${n}` and seat ids
 * `${rowId}-${n}`.
 *
 * @throws {EditorError} `not_found` for a level or a category the chart does
 * not have; `in_use` for an id of the section, of its rows or of its seats
 * that the chart has; `invalid` for an id, a name, an entrance or an ext the
 * format refuses, a key `rows` on the section, and a spec `generateRows`
 * refuses.
 */
export function addSection(chart: Chart, levelId: string, section: Omit<Section, 'rows'>, rows: RowsSpec): Chart {
  const index = levelIndex(chart, levelId);
  checkObject(section, 'section', 'the section', ['rows']);
  refusing(() => checkId(section.id, 'the id of the section'));
  checkLabel(section.name, 'the name of the section');
  if (section.entrance !== undefined) checkLabel(section.entrance, 'the entrance of the section');
  checkExt(section.ext, 'the section');
  checkCategory(chart, section.defaultCategory, 'the section');
  const made = refusing(() => generateRows(rows));
  checkUnused(chart, [section.id, ...made.flatMap((row) => [row.id, ...row.seats.map((seat) => seat.id)])]);
  const level = chart.levels[index] as Level;
  return withLevel(chart, index, { ...level, sections: [...(level.sections ?? []), { ...copyOf(section), rows: made }] });
}

/**
 * The chart with a standing area after the others of a level.
 *
 * @throws {EditorError} `not_found` for a level or a category the chart does
 * not have; `in_use` for an id the chart has; `invalid` for an id, a name, an
 * entrance, a capacity, an outline or an ext the format refuses.
 */
export function addArea(chart: Chart, levelId: string, area: Area): Chart {
  const index = levelIndex(chart, levelId);
  checkObject(area, 'area', 'the area');
  refusing(() => checkId(area.id, 'the id of the area'));
  checkLabel(area.name, 'the name of the area');
  if (area.entrance !== undefined) checkLabel(area.entrance, 'the entrance of the area');
  refusing(() => checkWhole(area.capacity, 1, CEILINGS.placesPerArea, 'the capacity of the area'));
  const shape = checkOutline(area.shape, 'the outline of the area');
  checkExt(area.ext, 'the area');
  checkCategory(chart, area.defaultCategory, 'the area');
  checkUnused(chart, [area.id]);
  const level = chart.levels[index] as Level;
  return withLevel(chart, index, { ...level, areas: [...(level.areas ?? []), { ...copyOf(area), shape }] });
}

/** What `addTable` takes: the spec of `generateTable`, and the entrance and the ext of the table, which a spec does not have. */
export type TableToAdd = Parameters<typeof generateTable>[0] & { entrance?: string; ext?: Ext };

/**
 * The chart with a round table after the others of a level, made by
 * `generateTable`: seat ids are `${id}-${n}`.
 *
 * @throws {EditorError} `not_found` for a level or a category the chart does
 * not have; `in_use` for an id of the table or of its seats that the chart
 * has; `invalid` for a spec `generateTable` refuses, and an entrance or an
 * ext the format refuses.
 */
export function addTable(chart: Chart, levelId: string, table: TableToAdd): Chart {
  const index = levelIndex(chart, levelId);
  const made = refusing(() => generateTable(table));
  if (table.entrance !== undefined) checkLabel(table.entrance, 'the entrance of the table');
  checkExt(table.ext, 'the table');
  checkCategory(chart, made.defaultCategory, 'the table');
  checkUnused(chart, [made.id, ...made.seats.map((seat) => seat.id)]);
  const added: Table = {
    id: made.id,
    name: made.name,
    ...(table.entrance === undefined ? {} : { entrance: table.entrance }),
    defaultCategory: made.defaultCategory,
    seats: made.seats,
    ...(table.ext === undefined ? {} : { ext: { ...table.ext } }),
  };
  const level = chart.levels[index] as Level;
  return withLevel(chart, index, { ...level, tables: [...(level.tables ?? []), added] });
}

/**
 * The chart with a shape after the others of a level: a stage, a wall, a
 * decoration. A shape has no id, and no edit here finds one again.
 *
 * @throws {EditorError} `not_found` for a level the chart does not have; `invalid` for a kind, a label, an outline or an ext the format refuses.
 */
export function addShape(chart: Chart, levelId: string, shape: Shape): Chart {
  const index = levelIndex(chart, levelId);
  checkObject(shape, 'shape', 'the shape');
  if (!ENUMS.kind.includes(shape.kind)) throw invalid(`the kind of a shape is "stage", "wall" or "decor": ${shown(shape.kind)}`);
  if (shape.label !== undefined) checkLabel(shape.label, 'the label of the shape');
  const points = checkOutline(shape.points, 'the outline of the shape');
  checkExt(shape.ext, 'the shape');
  const level = chart.levels[index] as Level;
  return withLevel(chart, index, { ...level, shapes: [...(level.shapes ?? []), { ...copyOf(shape), points }] });
}

/**
 * The chart with another category for a section, an area or a table: its
 * `defaultCategory`. Rows and seats with a category of their own keep it.
 *
 * @throws {EditorError} `not_found` for a target or a category the chart does not have; `invalid` for a target that is a level, a row or a seat.
 */
export function setCategory(chart: Chart, targetId: string, categoryId: string): Chart {
  checkCategory(chart, categoryId, 'the edit');
  const found = new Set<string>();
  const set = <T extends Section | Area | Table>(place: T): T => {
    if (place.id !== targetId) return place;
    found.add(place.id);
    return { ...place, defaultCategory: categoryId };
  };
  const next = rewrite(chart, { section: set, area: set, table: set });
  checkFound(chart, [targetId], found, 'the category of a section, an area or a table');
  return next;
}

/**
 * The chart with the flags of seats, in rows or at tables, set to `flags`:
 * each flag once, in the order given. `[]` takes every flag off.
 *
 * @throws {EditorError} `not_found` for a seat the chart does not have; `invalid` for a flag the format does not know, and an id that is not of a seat.
 */
export function setFlags(chart: Chart, seatIds: string[], flags: SeatFlag[]): Chart {
  if (!Array.isArray(flags)) throw invalid('the flags are a list');
  const unique: SeatFlag[] = [];
  for (const flag of flags) {
    if (!ENUMS.flags.includes(flag)) throw invalid(`a flag is "wheelchair", "companion" or "restricted_view": ${shown(flag)}`);
    if (!unique.includes(flag)) unique.push(flag);
  }
  const wanted = idSet(seatIds, 'the seats');
  const found = new Set<string>();
  const next = rewrite(chart, {
    seat: (seat) => {
      if (!wanted.has(seat.id)) return seat;
      found.add(seat.id);
      return { ...seat, flags: unique.slice() };
    },
  });
  checkFound(chart, wanted, found, 'seats');
  return next;
}

/**
 * The chart with another label for a row or a seat. Its id does not change.
 *
 * @throws {EditorError} `not_found` for a target the chart does not have; `invalid` for a label that is not printable text, and a target that is not a row or a seat.
 */
export function relabel(chart: Chart, targetId: string, label: string): Chart {
  checkLabel(label, 'the label');
  const found = new Set<string>();
  const set = <T extends Row | Seat>(item: T): T => {
    if (item.id !== targetId) return item;
    found.add(item.id);
    return { ...item, label };
  };
  const next = rewrite(chart, { row: set, seat: set });
  checkFound(chart, [targetId], found, 'the label of a row or a seat');
  return next;
}

/**
 * The chart with seats, in rows or at tables, moved by `dx` and `dy` in the
 * units of the chart. A coordinate is the sum as a double, not rounded.
 *
 * @throws {EditorError} `not_found` for a seat the chart does not have;
 * `invalid` for a dx or a dy that is not a finite number, a seat it would put
 * beyond the format's ceiling of a coordinate, and an id that is not of a
 * seat.
 */
export function moveSeats(chart: Chart, seatIds: string[], dx: number, dy: number): Chart {
  refusing(() => checkFinite(dx, 'dx'));
  refusing(() => checkFinite(dy, 'dy'));
  const wanted = idSet(seatIds, 'the seats');
  const found = new Set<string>();
  const next = rewrite(chart, {
    seat: (seat) => {
      if (!wanted.has(seat.id)) return seat;
      found.add(seat.id);
      const x = seat.x + dx;
      const y = seat.y + dy;
      checkCoordinate(x, `the seat ${shown(seat.id)}`);
      checkCoordinate(y, `the seat ${shown(seat.id)}`);
      return { ...seat, x, y };
    },
  });
  checkFound(chart, wanted, found, 'seats');
  return next;
}

/**
 * The chart without the levels, sections, rows, seats, areas and tables
 * whose ids are given, and all they hold. A level's list of sections, areas
 * or tables that this empties is taken out; a section left with no row, a
 * row or a table with no seat, a level with nothing on it and a chart with no
 * level stay, for `validateChart` to say. A shape has no id: none is removed.
 *
 * @throws {EditorError} `not_found` for an id the chart does not have.
 */
export function removeItems(chart: Chart, ids: string[]): Chart {
  const wanted = idSet(ids, 'the ids to remove');
  const found = new Set<string>();
  const drop = <T extends { id: string }>(item: T): T | null => {
    if (!wanted.has(item.id)) return item;
    found.add(item.id);
    return null;
  };
  const next = rewrite(chart, { level: drop, section: drop, row: drop, seat: drop, area: drop, table: drop });
  checkFound(chart, wanted, found, 'levels, sections, rows, seats, areas and tables');
  return next;
}
