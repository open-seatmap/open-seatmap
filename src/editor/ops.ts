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
// another kind than the edit changes (`invalid`). Every value an edit writes
// is held to the format by that edit: an id or an ext when it is added, since
// no edit changes one afterwards; a name, a label, an entrance, a colour, a
// capacity, an outline or a coordinate whenever it is written. What depends
// on the rest of the chart is left to `validateChart`: that names and labels
// are unique, that a level holds something, that a companion seat has a
// wheelchair seat beside it, and the format's ceilings on counts. A chart
// passes through such states while a person edits it: two seats swap their
// labels through a moment in which they share one.
//
// An edit that would change no value gives back the chart it was given, the
// same object, so that a history given it takes no step.

import { checkFinite, checkId, checkMadeId, checkPoint, checkPositive, checkText, checkWhole, decimalsOf, rounded, shown } from '../build/checks';
import { generateRows, generateTable, labels, type Numbering, type RowsSpec } from '../build/index';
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
  /**
   * Which argument the edit refuses, where it knows: a path into its
   * arguments, by their names in the edit's signature and the keys of the
   * objects they are, joined by dots. For example `name`, `section.entrance`,
   * `rows.rowLabels.skip`, `area.shape.1`, `options.decimals`. Absent where
   * no one argument is at fault (two seats a move puts beyond the ceiling,
   * say), and on an error made without one. A screen marks the field it names.
   */
  declare readonly field?: string;

  constructor(code: EditorErrorCode, message: string, field?: string) {
    super(message);
    this.name = 'EditorError';
    this.code = code;
    if (field !== undefined) Object.defineProperty(this, 'field', { value: field, enumerable: true });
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
export const CATEGORY_COLORS: readonly string[] = Object.freeze(['#1F6FEB', '#D29922', '#8250DF', '#CF222E', '#1A7F37', '#6E7781', '#BF3989', '#0A7EA4']);

/** The name of the category of a seat that nothing else prices. */
export const STANDARD = 'Standard';

/** The one level of a new chart. */
export const FIRST_LEVEL = Object.freeze({ id: 'L1', name: 'Level 1' });

const COLOR = /^#[0-9A-Fa-f]{6}$/;

/** A refusal of a value, as an `EditorError`; `field` names the value, as `EditorError.field` does. */
export const invalid = (message: string, field?: string): EditorError => new EditorError('invalid', message, field);

/** Runs a check of the builders, and makes its refusal an `EditorError` with its message. */
export function refusing<T>(check: () => T): T {
  try {
    return check();
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) throw invalid(error.message);
    throw error;
  }
}

/**
 * Runs a check of the argument at `path`, and gives its refusal that path as
 * its field: before the field the check named itself, which is a path inside
 * the argument (a key it does not take, a part of a numbering rule). A
 * refusal of the builders becomes an `EditorError` as in `refusing`.
 */
export function at<T>(path: string, check: () => T): T {
  try {
    return check();
  } catch (error) {
    if (error instanceof EditorError) throw new EditorError(error.code, error.message, error.field === undefined ? path : `${path}.${error.field}`);
    if (error instanceof RangeError || error instanceof TypeError) throw invalid(error.message, path);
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

/** Refuses a value that is not an object, or one with a key that is not in `keys`. */
export function checkKeys(value: unknown, keys: readonly string[], what: string): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid(`${what} is an object`);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw invalid(`${what} has the key ${shown(key)}, which this edit does not take`, key);
  }
}

function checkObject(value: unknown, kind: ObjectKind, what: string, without: readonly string[] = []): void {
  checkKeys(
    value,
    KEYS[kind].filter((key) => !without.includes(key)),
    what,
  );
}

function checkColor(value: unknown): void {
  if (typeof value !== 'string' || !COLOR.test(value)) throw invalid(`the colour of a category is #RRGGBB: ${shown(value)}`);
}

/** How many decimal places an edit rounds the coordinates it writes to. Absent, it rounds nothing. */
export interface Rounding {
  /** A whole number from 0 to 3, as the builders take: 0 suits a chart in centimetres, and 2 one in metres. */
  decimals?: number;
}

/** A coordinate as an edit writes it: not rounded, and refused beyond the format's ceiling. */
function exact(value: number, what: string): number {
  checkCoordinate(value, what);
  return value;
}

/**
 * What writes the coordinates of an edit: `exact` without decimals, and
 * otherwise the rounding of the builders, Math.round(value * 10^decimals) /
 * 10^decimals and never a negative zero. The result is rounded, not the
 * distance moved, so that moves added up do not gather the error of doubles.
 */
export function placer(options: Rounding | undefined): (value: number, what: string) => number {
  if (options === undefined) return exact;
  at('options', () => checkKeys(options, ['decimals'], 'the options'));
  if (options.decimals === undefined) return exact;
  const decimals = at('options.decimals', () => decimalsOf(options.decimals));
  return (value, what) => refusing(() => rounded(value, decimals, what));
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
    at(String(index), () => {
      checkPoint(point, `corner ${index + 1} of ${what}`);
      checkCoordinate((point as Point)[0], `corner ${index + 1} of ${what}`);
      checkCoordinate((point as Point)[1], `corner ${index + 1} of ${what}`);
    });
    const [x, y] = point as Point;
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

/** Refuses ids an edit would add when the chart has one of them already, or when two of them are one; `fieldOf` names the argument an id comes from. */
function checkUnused(chart: Chart, ids: readonly string[], fieldOf: (id: string, index: number) => string): void {
  const used = idsOf(chart);
  const seen = new Set<string>();
  ids.forEach((id, index) => {
    const kind = used.get(id);
    if (kind !== undefined) throw new EditorError('in_use', `the id ${shown(id)} is the id of a ${kind} of the chart already`, fieldOf(id, index));
    if (seen.has(id)) throw new EditorError('in_use', `the id ${shown(id)} would be the id of two things that this edit adds`, fieldOf(id, index));
    seen.add(id);
  });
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
  /** A seat is given with the ids of what holds it: its row and its section, or its table. */
  seat?: (seat: Seat, holders: readonly string[]) => Seat | null;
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
              const holders = [item.id, section.id];
              const seats = editList(item.seats, (one) => seat(one, holders));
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
          const holders = [table.id];
          const seats = editList(table.seats, (one) => seat(one, holders));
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
  at('name', () => checkLabel(name, 'the name of the chart'));
  if (!ENUMS.units.includes(units)) throw invalid(`the units of a chart are "cm" or "m": ${shown(units)}`, 'units');
  return {
    schemaVersion: 1,
    name,
    units,
    categories: [{ id: 'C1', name: STANDARD, color: CATEGORY_COLORS[0] as string }],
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
  at('level', () => checkObject(level, 'level', 'the level', ['sections', 'areas', 'tables', 'shapes']));
  at('level.id', () => checkId(level.id, 'the id of the level'));
  at('level.name', () => checkLabel(level.name, 'the name of the level'));
  at('level.ext', () => checkExt(level.ext, 'the level'));
  checkUnused(chart, [level.id], () => 'level.id');
  return { ...chart, levels: [...chart.levels, copyOf(level)] };
}

/**
 * The chart with a category after its others.
 *
 * @throws {EditorError} `in_use` for the id of a category the chart has; `invalid` for an id, a name, a colour or an ext the format refuses.
 */
export function addCategory(chart: Chart, category: Category): Chart {
  at('category', () => checkObject(category, 'category', 'the category'));
  at('category.id', () => checkId(category.id, 'the id of the category'));
  at('category.name', () => checkLabel(category.name, 'the name of the category'));
  at('category.color', () => checkColor(category.color));
  at('category.ext', () => checkExt(category.ext, 'the category'));
  if (chart.categories.some((item) => item.id === category.id)) throw new EditorError('in_use', `the chart has a category with the id ${shown(category.id)} already`, 'category.id');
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
  if (!chart.categories.some((category) => category.id === id)) throw new EditorError('not_found', `no category of the chart has the id ${shown(id)}`, 'id');
  const user = categoryUser(chart, id);
  if (user !== undefined) throw new EditorError('in_use', `the category ${shown(id)} is the category of ${user}, and of anything else that names it: give them another first`, 'id');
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
 * format refuses, a key `rows` on the section, a key the spec of the rows or
 * a numbering of it does not take (a misspelt `decimals` or `skip` is
 * refused, not read as absent), and a spec `generateRows` refuses.
 */
export function addSection(chart: Chart, levelId: string, section: Omit<Section, 'rows'>, rows: RowsSpec): Chart {
  const index = at('levelId', () => levelIndex(chart, levelId));
  at('section', () => checkObject(section, 'section', 'the section', ['rows']));
  at('section.id', () => checkId(section.id, 'the id of the section'));
  at('section.name', () => checkLabel(section.name, 'the name of the section'));
  if (section.entrance !== undefined) at('section.entrance', () => checkLabel(section.entrance, 'the entrance of the section'));
  at('section.ext', () => checkExt(section.ext, 'the section'));
  at('section.defaultCategory', () => checkCategory(chart, section.defaultCategory, 'the section'));
  at('rows', () => checkKeys(rows, Object.keys(ROWS_KEYS), 'the spec of the rows'));
  at('rows.rowLabels', () => checkNumbering(rows.rowLabels, 'the numbering of the rows', rows.rows, CEILINGS.rowsPerSection));
  at('rows.seatLabels', () => checkNumbering(rows.seatLabels, 'the numbering of the seats', rows.seatsPerRow, CEILINGS.seatsPerRow));
  checkRowsFields(rows);
  const made = at('rows', () => generateRows(rows));
  // The section's own id, or one of the ids its prefix makes for the rows and the seats.
  checkUnused(chart, [section.id, ...made.flatMap((row) => [row.id, ...row.seats.map((seat) => seat.id)])], (_id, at) => (at === 0 ? 'section.id' : 'rows.idPrefix'));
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
  const index = at('levelId', () => levelIndex(chart, levelId));
  at('area', () => checkObject(area, 'area', 'the area'));
  at('area.id', () => checkId(area.id, 'the id of the area'));
  at('area.name', () => checkLabel(area.name, 'the name of the area'));
  if (area.entrance !== undefined) at('area.entrance', () => checkLabel(area.entrance, 'the entrance of the area'));
  at('area.capacity', () => checkWhole(area.capacity, 1, CEILINGS.placesPerArea, 'the capacity of the area'));
  const shape = at('area.shape', () => checkOutline(area.shape, 'the outline of the area'));
  at('area.ext', () => checkExt(area.ext, 'the area'));
  at('area.defaultCategory', () => checkCategory(chart, area.defaultCategory, 'the area'));
  checkUnused(chart, [area.id], () => 'area.id');
  const level = chart.levels[index] as Level;
  return withLevel(chart, index, { ...level, areas: [...(level.areas ?? []), { ...copyOf(area), shape }] });
}

/**
 * The keys of the spec of the rows. The type check holds this object to
 * `RowsSpec` both ways, as `TABLE_KEYS` below to `TableToAdd`. Of them only
 * `decimals` may be absent, and a misspelt `decimal` would otherwise be read
 * as no decimals at all.
 */
const ROWS_KEYS: { readonly [Key in keyof Required<RowsSpec>]: true } = {
  idPrefix: true,
  origin: true,
  rows: true,
  seatsPerRow: true,
  seatPitch: true,
  rowPitch: true,
  angle: true,
  curvature: true,
  rowLabels: true,
  seatLabels: true,
  rank: true,
  decimals: true,
};

/**
 * The keys of a numbering rule, by its kind, held to `Numbering` both ways by
 * the type check. A misspelt `skip` of a letter rule would otherwise skip
 * nothing.
 */
const NUMBERING_KEYS: { readonly [Kind in Numbering['kind']]: { readonly [Key in keyof Required<Extract<Numbering, { kind: Kind }>>]: true } } = {
  number: { kind: true, start: true, step: true },
  letter: { kind: true, start: true, skip: true },
};

/**
 * Refuses a numbering rule of a kind it knows with a key that kind does not
 * take, and a part of it that `labels` refuses, naming the part: its start,
 * the letters it skips, its step. Then the rule over the `count` labels it
 * gives, where that is a whole number up to `most`: a rule that runs out, or
 * counts down below 1, is the rule's as a whole. A rule of another kind is
 * left to `labels`, which refuses it.
 */
function checkNumbering(rule: unknown, what: string, count: unknown, most: number): void {
  if (rule === null || typeof rule !== 'object') return;
  const kind: unknown = (rule as { kind?: unknown }).kind;
  if (kind !== 'number' && kind !== 'letter') return;
  checkKeys(rule, Object.keys(NUMBERING_KEYS[kind]), what);
  const { start, step, skip } = rule as { start?: unknown; step?: unknown; skip?: unknown };
  // Part by part, each with the parts after it left out or made harmless: the first part refused is the one named.
  if (kind === 'letter') {
    at('start', () => labels({ kind, start } as Numbering, 1));
    if (skip !== undefined) at('skip', () => labels({ kind, start, skip } as Numbering, 1));
  } else {
    at('start', () => labels({ kind, start, step: 1 } as Numbering, 1));
    at('step', () => labels({ kind, start, step } as Numbering, 1));
  }
  if (typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= most) labels(rule as Numbering, count);
}

/**
 * Each field of a spec of rows held by the very checks `generateRows` holds it
 * by (`build/checks`), so that a refusal names the field: the counts, the
 * pitches, the angle, the origin, the rank, the decimals and the prefix of
 * the ids. What `generateRows` refuses after them is of the spec as a whole:
 * more seats than a section holds, a curvature that does not fit the pitch,
 * two seats on one point.
 */
function checkRowsFields(rows: RowsSpec): void {
  at('rows.rows', () => checkWhole(rows.rows, 1, CEILINGS.rowsPerSection, 'the number of rows'));
  at('rows.seatsPerRow', () => checkWhole(rows.seatsPerRow, 1, CEILINGS.seatsPerRow, 'the number of seats in a row'));
  at('rows.seatPitch', () => checkPositive(rows.seatPitch, 'the seat pitch'));
  at('rows.rowPitch', () => checkPositive(rows.rowPitch, 'the row pitch'));
  at('rows.angle', () => checkFinite(rows.angle, 'the angle'));
  at('rows.origin', () => checkPoint(rows.origin, 'the origin'));
  at('rows.rank', () => checkWhole(rows.rank, 1, CEILINGS.rank, 'the rank'));
  if (rows.decimals !== undefined) at('rows.decimals', () => decimalsOf(rows.decimals));
  at('rows.idPrefix', () => {
    if (typeof rows.idPrefix !== 'string') throw invalid(`the prefix of the ids is a string: ${shown(rows.idPrefix)}`);
    checkMadeId(`${rows.idPrefix}-R${rows.rows}-${rows.seatsPerRow}`, `the prefix ${shown(rows.idPrefix)}`);
  });
}

/** Each field of a table held by the very checks `generateTable` holds it by, so that a refusal names the field. */
function checkTableFields(table: TableToAdd): void {
  at('table.chairs', () => checkWhole(table.chairs, 1, CEILINGS.seatsPerTable, 'the number of chairs'));
  at('table.id', () => checkId(table.id, 'the id of the table'));
  at('table.id', () => checkMadeId(`${table.id}-${table.chairs}`, `the id ${shown(table.id)} of the table`));
  at('table.name', () => checkText(table.name, 'the name of the table'));
  at('table.defaultCategory', () => checkId(table.defaultCategory, 'the category of the table'));
  at('table.centre', () => checkPoint(table.centre, 'the centre'));
  at('table.radius', () => checkPositive(table.radius, 'the radius'));
  at('table.rank', () => checkWhole(table.rank, 1, CEILINGS.rank, 'the rank'));
  if (table.decimals !== undefined) at('table.decimals', () => decimalsOf(table.decimals));
}

/** What `addTable` takes: the spec of `generateTable`, and the entrance and the ext of the table, which a spec does not have. */
export type TableToAdd = Parameters<typeof generateTable>[0] & { entrance?: string; ext?: Ext };

/**
 * The keys `addTable` takes. The type check holds this object to `TableToAdd`
 * both ways: a key of the type missing here, or one here the type does not
 * have, fails it.
 */
const TABLE_KEYS: { readonly [Key in keyof Required<TableToAdd>]: true } = {
  id: true,
  name: true,
  defaultCategory: true,
  centre: true,
  chairs: true,
  radius: true,
  seatLabels: true,
  rank: true,
  decimals: true,
  entrance: true,
  ext: true,
};

/**
 * The chart with a round table after the others of a level, made by
 * `generateTable`: seat ids are `${id}-${n}`.
 *
 * @throws {EditorError} `not_found` for a level or a category the chart does
 * not have; `in_use` for an id of the table or of its seats that the chart
 * has; `invalid` for a key it does not take, of the table or of the
 * numbering of its chairs (a misspelt entrance or skip is refused, not lost),
 * a spec `generateTable` refuses, and an entrance or an ext the format
 * refuses.
 */
export function addTable(chart: Chart, levelId: string, table: TableToAdd): Chart {
  const index = at('levelId', () => levelIndex(chart, levelId));
  at('table', () => checkKeys(table, Object.keys(TABLE_KEYS), 'the table'));
  at('table.seatLabels', () => checkNumbering(table.seatLabels, 'the numbering of the chairs', table.chairs, CEILINGS.seatsPerTable));
  checkTableFields(table);
  const made = at('table', () => generateTable(table));
  if (table.entrance !== undefined) at('table.entrance', () => checkLabel(table.entrance, 'the entrance of the table'));
  at('table.ext', () => checkExt(table.ext, 'the table'));
  at('table.defaultCategory', () => checkCategory(chart, made.defaultCategory, 'the table'));
  // The table's id, and the ids of its seats, which are made of it.
  checkUnused(chart, [made.id, ...made.seats.map((seat) => seat.id)], () => 'table.id');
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
  const index = at('levelId', () => levelIndex(chart, levelId));
  at('shape', () => checkObject(shape, 'shape', 'the shape'));
  if (!ENUMS.kind.includes(shape.kind)) throw invalid(`the kind of a shape is "stage", "wall" or "decor": ${shown(shape.kind)}`, 'shape.kind');
  if (shape.label !== undefined) at('shape.label', () => checkLabel(shape.label, 'the label of the shape'));
  const points = at('shape.points', () => checkOutline(shape.points, 'the outline of the shape'));
  at('shape.ext', () => checkExt(shape.ext, 'the shape'));
  const level = chart.levels[index] as Level;
  return withLevel(chart, index, { ...level, shapes: [...(level.shapes ?? []), { ...copyOf(shape), points }] });
}

type Place = Section | Area | Table;

/**
 * The chart with `change` made to the section, area or table that has the
 * id `targetId` (to the area alone with `areasOnly`). `change` gives back the
 * place itself when it changes no value, and then so does the edit.
 */
function editPlace(chart: Chart, targetId: string, takes: string, change: (place: Place) => Place, areasOnly = false): Chart {
  const found = new Set<string>();
  const edit = <T extends Place>(place: T): T => {
    if (place.id !== targetId) return place;
    found.add(place.id);
    return change(place) as T;
  };
  const next = rewrite(chart, areasOnly ? { area: edit } : { section: edit, area: edit, table: edit });
  at(areasOnly ? 'areaId' : 'targetId', () => checkFound(chart, [targetId], found, takes));
  return next;
}

/**
 * The chart with another category for a section, an area or a table: its
 * `defaultCategory`. Rows and seats with a category of their own keep it:
 * `setOwnCategory` changes or clears those.
 *
 * @throws {EditorError} `not_found` for a target or a category the chart does not have; `invalid` for a target that is a level, a row or a seat.
 */
export function setCategory(chart: Chart, targetId: string, categoryId: string): Chart {
  at('categoryId', () => checkCategory(chart, categoryId, 'the edit'));
  return editPlace(chart, targetId, 'the category of a section, an area or a table', (place) =>
    place.defaultCategory === categoryId ? place : { ...place, defaultCategory: categoryId },
  );
}

/**
 * The chart with a category of their own for rows and seats, in rows or at
 * tables, or, with `null`, without one, so that each takes the category of
 * its row, its section or its table again (`seatCategory`). A seat list that
 * gives a seat another category than its section's makes such a seat, and
 * this is how it is given back.
 *
 * @throws {EditorError} `not_found` for an id or a category the chart does
 * not have; `invalid` for a category that is neither an id nor `null`, and
 * an id that is not of a row or a seat.
 */
export function setOwnCategory(chart: Chart, ids: string[], categoryId: string | null): Chart {
  if (categoryId !== null) {
    if (typeof categoryId !== 'string') throw invalid(`the category is the id of one, or null to take it away: ${shown(categoryId)}`, 'categoryId');
    at('categoryId', () => checkCategory(chart, categoryId, 'the edit'));
  }
  const wanted = at('ids', () => idSet(ids, 'the rows and seats'));
  const found = new Set<string>();
  const set = <T extends Row | Seat>(item: T): T => {
    if (!wanted.has(item.id)) return item;
    found.add(item.id);
    if (categoryId !== null) return item.category === categoryId ? item : { ...item, category: categoryId };
    if (item.category === undefined) return item;
    const without = { ...item };
    delete without.category;
    return without;
  };
  const next = rewrite(chart, { row: set, seat: set });
  at('ids', () => checkFound(chart, wanted, found, 'the category of rows and seats'));
  return next;
}

const sameFlags = (a: readonly SeatFlag[], b: readonly SeatFlag[]): boolean => a.length === b.length && a.every((flag, index) => flag === b[index]);

/**
 * The chart with the flags of seats, in rows or at tables, set to `flags`:
 * each flag once, in the order given. `[]` takes every flag off.
 *
 * @throws {EditorError} `not_found` for a seat the chart does not have; `invalid` for a flag the format does not know, and an id that is not of a seat.
 */
export function setFlags(chart: Chart, seatIds: string[], flags: SeatFlag[]): Chart {
  if (!Array.isArray(flags)) throw invalid('the flags are a list', 'flags');
  const unique: SeatFlag[] = [];
  for (const flag of flags) {
    if (!ENUMS.flags.includes(flag)) throw invalid(`a flag is "wheelchair", "companion" or "restricted_view": ${shown(flag)}`, 'flags');
    if (!unique.includes(flag)) unique.push(flag);
  }
  const wanted = at('seatIds', () => idSet(seatIds, 'the seats'));
  const found = new Set<string>();
  const next = rewrite(chart, {
    seat: (seat) => {
      if (!wanted.has(seat.id)) return seat;
      found.add(seat.id);
      return sameFlags(seat.flags, unique) ? seat : { ...seat, flags: unique.slice() };
    },
  });
  at('seatIds', () => checkFound(chart, wanted, found, 'seats'));
  return next;
}

/**
 * The chart with another label for a row or a seat. Its id does not change.
 *
 * @throws {EditorError} `not_found` for a target the chart does not have; `invalid` for a label that is not printable text, and a target that is not a row or a seat.
 */
export function relabel(chart: Chart, targetId: string, label: string): Chart {
  at('label', () => checkLabel(label, 'the label'));
  const found = new Set<string>();
  const set = <T extends Row | Seat>(item: T): T => {
    if (item.id !== targetId) return item;
    found.add(item.id);
    return item.label === label ? item : { ...item, label };
  };
  const next = rewrite(chart, { row: set, seat: set });
  at('targetId', () => checkFound(chart, [targetId], found, 'the label of a row or a seat'));
  return next;
}

/** An outline moved by dx and dy, each corner written by `place`: the outline itself when no corner changes. */
function movedOutline(points: Point[], dx: number, dy: number, place: (value: number, what: string) => number, what: string): Point[] {
  let changed = false;
  const moved = points.map((point): Point => {
    const x = place(point[0] + dx, what);
    const y = place(point[1] + dy, what);
    if (x !== point[0] || y !== point[1]) changed = true;
    return [x, y];
  });
  return changed ? moved : points;
}

/**
 * Moves what the ids name. With `seatsOnly`, an id is of a seat; otherwise
 * of a section, a row, a seat, an area or a table, and a seat moves once
 * whether it is named itself or by what holds it, or both.
 */
function move(chart: Chart, ids: unknown, dx: number, dy: number, options: Rounding | undefined, seatsOnly: boolean): Chart {
  at('dx', () => checkFinite(dx, 'dx'));
  at('dy', () => checkFinite(dy, 'dy'));
  const place = placer(options);
  const wanted = at(seatsOnly ? 'seatIds' : 'ids', () => idSet(ids, 'the ids to move'));
  const found = new Set<string>();
  const mark = <T extends { id: string }>(item: T): T => {
    if (wanted.has(item.id)) found.add(item.id);
    return item;
  };
  const next = rewrite(chart, {
    seat: (seat, holders) => {
      const named = wanted.has(seat.id);
      if (named) found.add(seat.id);
      if (!named && (seatsOnly || !holders.some((id) => wanted.has(id)))) return seat;
      const what = `the seat ${shown(seat.id)}`;
      const x = place(seat.x + dx, what);
      const y = place(seat.y + dy, what);
      return x === seat.x && y === seat.y ? seat : { ...seat, x, y };
    },
    ...(seatsOnly
      ? {}
      : {
          section: mark,
          row: mark,
          table: mark,
          area: (area: Area): Area => {
            if (!wanted.has(area.id)) return area;
            found.add(area.id);
            const shape = movedOutline(area.shape, dx, dy, place, `the area ${shown(area.id)}`);
            return shape === area.shape ? area : { ...area, shape };
          },
        }),
  });
  at(seatsOnly ? 'seatIds' : 'ids', () => checkFound(chart, wanted, found, seatsOnly ? 'seats' : 'sections, rows, seats, areas and tables'));
  return next;
}

/**
 * The chart with sections, rows, seats, areas and tables moved by `dx` and
 * `dy`, in the units of the chart: a section, a row or a table by all its
 * seats, an area by its outline. A seat named and held by something named
 * moves once. A coordinate is the sum as a double, or, with `decimals`, that
 * sum rounded as the builders round. A move that changes no coordinate gives
 * back the chart it was given. A move may put a seat on the point of
 * another, rounded or not: the format allows it, and a screen that does not
 * want it checks before it moves.
 *
 * @throws {EditorError} `not_found` for an id the chart does not have;
 * `invalid` for a dx or a dy that is not a finite number, decimals the
 * builders do not take, a coordinate it would put beyond the format's
 * ceiling, and the id of a level.
 */
export function moveItems(chart: Chart, ids: string[], dx: number, dy: number, options?: Rounding): Chart {
  return move(chart, ids, dx, dy, options, false);
}

/**
 * `moveItems` for seats alone, in rows or at tables: every id is of a seat.
 *
 * @throws {EditorError} what `moveItems` throws, and `invalid` for an id that is not of a seat.
 */
export function moveSeats(chart: Chart, seatIds: string[], dx: number, dy: number, options?: Rounding): Chart {
  return move(chart, seatIds, dx, dy, options, true);
}

/**
 * The chart without the levels, sections, rows, seats, areas and tables
 * whose ids are given, and all they hold. A level's list of sections, areas
 * or tables that this empties is taken out; a section left with no row, a
 * row or a table with no seat, a level with nothing on it and a chart with no
 * level stay, for `validateChart` to say. A shape has no id: `removeShape`
 * removes one.
 *
 * @throws {EditorError} `not_found` for an id the chart does not have.
 */
export function removeItems(chart: Chart, ids: string[]): Chart {
  const wanted = at('ids', () => idSet(ids, 'the ids to remove'));
  const found = new Set<string>();
  const drop = <T extends { id: string }>(item: T): T | null => {
    if (!wanted.has(item.id)) return item;
    found.add(item.id);
    return null;
  };
  const next = rewrite(chart, { level: drop, section: drop, row: drop, seat: drop, area: drop, table: drop });
  at('ids', () => checkFound(chart, wanted, found, 'levels, sections, rows, seats, areas and tables'));
  return next;
}

/**
 * A shape, which has no id: the level it is on, its place in the list
 * `shapes` of that level, from 0, and the shape itself, the object read from
 * that place. `shapeRefs` gives them. An edit takes a reference only while
 * its place still holds that very object: after a shape before it is
 * removed, the place holds another shape, and the reference is refused, not
 * read as naming that other shape. An edit of anything else leaves the shape
 * the same object, so a reference stays good across it. A screen that holds
 * a reference keeps it by two rules:
 *
 * - After its own `moveShape` of that reference, it takes the reference at
 *   the same place, `shapeRefs(next, ref.levelId)[ref.index]`: a move makes
 *   a new object of the shape and keeps its place.
 * - After any other change of the chart it shows (an edit, an undo, a redo,
 *   another chart opened), it finds the reference by its shape object,
 *   `shapeRefs(chart, ref.levelId).find((each) => each.shape === ref.shape)`,
 *   and holds none when there is none. It never takes the reference at the
 *   same place after such a change: that place may hold another shape now.
 */
export interface ShapeRef {
  levelId: string;
  index: number;
  shape: Shape;
}

/**
 * A reference to each shape of a level, in the order of the level: what an
 * edit of a shape takes. None for a level without shapes.
 *
 * @throws {EditorError} `not_found` for a level the chart does not have.
 */
export function shapeRefs(chart: Chart, levelId: string): ShapeRef[] {
  const level = chart.levels[levelIndex(chart, levelId)] as Level;
  return (level.shapes ?? []).map((shape, index) => ({ levelId: level.id, index, shape }));
}

/** The shape a reference names, with its level: refused unless its place holds the object the reference was read from. */
function shapeAt(chart: Chart, ref: ShapeRef): { at: number; level: Level; shapes: Shape[]; index: number } {
  if (ref === null || typeof ref !== 'object') throw invalid('a shape is named by a reference that shapeRefs gives: { levelId, index, shape }');
  const { index } = ref;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) throw invalid(`the place of a shape is a whole number from 0 up: ${shown(index)}`);
  if (ref.shape === null || typeof ref.shape !== 'object') throw invalid('a reference to a shape holds the shape it was read from, as shapeRefs gives it');
  const at = levelIndex(chart, ref.levelId);
  const level = chart.levels[at] as Level;
  const shapes = level.shapes ?? [];
  if (index >= shapes.length) throw new EditorError('not_found', `the level ${shown(level.id)} has ${shapes.length} shapes, and none at the place ${index}`);
  if (shapes[index] !== ref.shape) {
    throw new EditorError(
      'not_found',
      `the place ${index} of the level ${shown(level.id)} holds another shape than the one the reference was read from: find the reference by its shape object among those shapeRefs gives, not by its place`,
    );
  }
  return { at, level, shapes, index };
}

/**
 * The chart with a shape moved by `dx` and `dy`, every corner of it, as
 * `moveItems` moves an area.
 *
 * @throws {EditorError} `not_found` for a level the chart does not have, a
 * place past its last shape, and a place that holds another shape than the
 * reference's; `invalid` for a reference without its place or its shape, and
 * for what `moveItems` refuses of a move.
 */
export function moveShape(chart: Chart, ref: ShapeRef, dx: number, dy: number, options?: Rounding): Chart {
  at('dx', () => checkFinite(dx, 'dx'));
  at('dy', () => checkFinite(dy, 'dy'));
  const place = placer(options);
  const { at: levelAt, level, shapes, index } = at('ref', () => shapeAt(chart, ref));
  const shape = shapes[index] as Shape;
  const points = movedOutline(shape.points, dx, dy, place, `the shape at the place ${index} of the level ${shown(level.id)}`);
  if (points === shape.points) return chart;
  const list = shapes.slice();
  list[index] = { ...shape, points };
  return withLevel(chart, levelAt, { ...level, shapes: list });
}

/**
 * The chart without a shape. The shapes after it move down one place. A
 * level whose last shape this removes has no list of shapes, as if it never
 * had one.
 *
 * @throws {EditorError} `not_found` for a level the chart does not have, a
 * place past its last shape, and a place that holds another shape than the
 * reference's; `invalid` for a reference without its place or its shape.
 */
export function removeShape(chart: Chart, ref: ShapeRef): Chart {
  const { at: levelAt, level, shapes, index } = at('ref', () => shapeAt(chart, ref));
  const next: Level = { ...level, shapes: shapes.filter((_, place) => place !== index) };
  if (next.shapes?.length === 0) delete next.shapes;
  return withLevel(chart, levelAt, next);
}

/**
 * The chart with another name for a section, an area or a table, held to the
 * format as `addSection` holds a name. That it is unique is `validateChart`'s
 * to say. The label of a row or a seat is `relabel`'s.
 *
 * @throws {EditorError} `not_found` for a target the chart does not have; `invalid` for a name that is not printable text, and a target that is not a section, an area or a table.
 */
export function rename(chart: Chart, targetId: string, name: string): Chart {
  at('name', () => checkLabel(name, 'the name'));
  return editPlace(chart, targetId, 'the name of a section, an area or a table', (place) => (place.name === name ? place : { ...place, name }));
}

/**
 * The chart with the entrance of a section, an area or a table set, or, with
 * `null`, taken away: the format lets each of them have none.
 *
 * @throws {EditorError} `not_found` for a target the chart does not have;
 * `invalid` for an entrance that is neither printable text nor `null`, and a
 * target that is not a section, an area or a table.
 */
export function setEntrance(chart: Chart, targetId: string, entrance: string | null): Chart {
  if (entrance !== null) at('entrance', () => checkLabel(entrance, 'the entrance'));
  return editPlace(chart, targetId, 'the entrance of a section, an area or a table', (place) => {
    if (entrance !== null) return place.entrance === entrance ? place : { ...place, entrance };
    if (place.entrance === undefined) return place;
    const without = { ...place };
    delete without.entrance;
    return without;
  });
}

/**
 * The chart with another capacity for a standing area: a whole number from 1
 * to the format's ceiling of an area.
 *
 * @throws {EditorError} `not_found` for an area the chart does not have; `invalid` for a capacity the format refuses, and a target that is not an area.
 */
export function setCapacity(chart: Chart, areaId: string, capacity: number): Chart {
  at('capacity', () => checkWhole(capacity, 1, CEILINGS.placesPerArea, 'the capacity of the area'));
  return editPlace(chart, areaId, 'the capacity of a standing area', (area) => ((area as Area).capacity === capacity ? area : { ...(area as Area), capacity }), true);
}

/** What `updateCategory` changes of a category: its name, its colour, or both. */
export interface CategoryPatch {
  name?: string;
  color?: string;
}

/**
 * The chart with another name, colour, or both, for a category. Its id does
 * not change, nor does anything that names it.
 *
 * @throws {EditorError} `not_found` for a category the chart does not have;
 * `invalid` for a name that is not printable text, a colour that is not
 * #RRGGBB, and a key other than `name` and `color`.
 */
export function updateCategory(chart: Chart, id: string, patch: CategoryPatch): Chart {
  at('patch', () => checkKeys(patch, ['name', 'color'], 'the change of the category'));
  if (patch.name !== undefined) at('patch.name', () => checkLabel(patch.name, 'the name of the category'));
  if (patch.color !== undefined) at('patch.color', () => checkColor(patch.color));
  const index = chart.categories.findIndex((category) => category.id === id);
  if (index === -1) throw new EditorError('not_found', `no category of the chart has the id ${shown(id)}`, 'id');
  const category = chart.categories[index] as Category;
  const name = patch.name ?? category.name;
  const color = patch.color ?? category.color;
  if (name === category.name && color === category.color) return chart;
  const categories = chart.categories.slice();
  categories[index] = { ...category, name, color };
  return { ...chart, categories };
}

/**
 * The chart with another name.
 *
 * @throws {EditorError} `invalid` for a name that is not printable text.
 */
export function renameChart(chart: Chart, name: string): Chart {
  at('name', () => checkLabel(name, 'the name of the chart'));
  return chart.name === name ? chart : { ...chart, name };
}

/**
 * The chart with other units. Only the units the chart says it is in
 * change: no coordinate is converted, so a chart drawn in metres and set to
 * centimetres reads a hundred times smaller. To change what a chart measures,
 * edit its coordinates too.
 *
 * @throws {EditorError} `invalid` for units other than `cm` and `m`.
 */
export function setUnits(chart: Chart, units: 'cm' | 'm'): Chart {
  if (!ENUMS.units.includes(units)) throw invalid(`the units of a chart are "cm" or "m": ${shown(units)}`, 'units');
  return chart.units === units ? chart : { ...chart, units };
}
