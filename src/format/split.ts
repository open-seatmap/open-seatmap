// Splitting a chart into an index and one document for each section, and
// putting it together again. `spec/v1/SPEC.md`, "Splitting a chart", is the
// rule; `spec/v1/split.vectors.json` holds this code to it, byte for byte.
//
// The split is a function of the chart and of nothing else. It copies and
// counts, and compares coordinates; it never computes one.

import { FORMAT_VERSION, seatCategory, type Area, type Category, type Chart, type Ext, type Level, type Row, type Seat, type Section, type Shape, type Table } from './model';
import { loneSurrogate } from './text';
import { validateChart, type Problem } from './validate';

/** A row, as the index has it: where it runs, and how many seats it has. */
export interface IndexRow {
  id: string;
  label: string;
  seatCount: number;
  /** The x and y of three seats of the row: its first, the one at index `floor(seatCount / 2)`, and its last. */
  span: [number, number, number, number, number, number];
}

/** A section, as the index has it: everything a map needs before it shows the seats. */
export interface IndexSection {
  id: string;
  name: string;
  entrance?: string;
  defaultCategory: string;
  /** The seats of the section, over all its rows. */
  seatCount: number;
  /** For each category a seat of the section has, by `seatCategory`, how many seats have it. */
  seatsByCategory: Record<string, number>;
  /** The smallest x, the smallest y, the largest x and the largest y among the seats of the section. */
  bounds: [number, number, number, number];
  rows: IndexRow[];
}

/** A level of the index: the level of the chart, with a section entry in place of each section. */
export interface IndexLevel {
  id: string;
  name: string;
  sections?: IndexSection[];
  areas?: Area[];
  tables?: Table[];
  shapes?: Shape[];
  ext?: Ext;
}

/** The chart without the rows and seats of its sections. Tables and standing areas are whole in it. */
export interface ChartIndex {
  schemaVersion: 1;
  kind: 'chart-index';
  /** The `$schema` of the chart, when it has one. */
  chartSchema?: string;
  name: string;
  units: 'cm' | 'm';
  categories: Category[];
  levels: IndexLevel[];
  ext?: Ext;
}

/** One section of the chart, whole, and the level it is on. */
export interface SectionDocument {
  schemaVersion: 1;
  kind: 'chart-section';
  levelId: string;
  section: Section;
}

/** What `splitChart` throws for a chart the validator refuses. `problems` is what the validator said. */
export class InvalidChartError extends Error {
  readonly problems: Problem[];

  constructor(problems: Problem[]) {
    const first = problems[0];
    const reason = first === undefined ? 'it is not valid' : `${first.rule} at ${first.path === '' ? 'the chart' : first.path}: ${first.message}`;
    const others = problems.length > 1 ? `, and ${problems.length - 1} more` : '';
    super(`the chart is not valid, so it is not split (${reason}${others})`);
    this.name = 'InvalidChartError';
    this.problems = problems;
  }
}

/**
 * What `documentText` and `documentBytes` throw for a value that no document
 * holds, and that therefore has no bytes: `null`, a key without a value, a
 * number that is not finite, a string or a key with a lone surrogate, or
 * something that is no JSON value at all. A document that `splitChart` made
 * never causes it, because every string and number of a valid chart can be
 * written. It is a `TypeError`, so a caller that caught one still does.
 */
export class DocumentError extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentError';
  }
}

/** A copy of a JSON value that shares no object with it. A key keeps its value, whatever the key is named. */
function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item: unknown) => copy(item)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)])) as T;
  }
  return value;
}

/** A seat of a row. A valid chart has one at every index that is asked for. */
function seatAt(row: Row, index: number): Seat {
  const seat = row.seats[index];
  if (seat === undefined) throw new RangeError(`the row ${row.id} has no seat at index ${index}`);
  return seat;
}

function indexRow(row: Row): IndexRow {
  const count = row.seats.length;
  const first = seatAt(row, 0);
  const middle = seatAt(row, Math.floor(count / 2));
  const last = seatAt(row, count - 1);
  // Copied, never computed: three seats of the row say where it runs and how it bends.
  return { id: row.id, label: row.label, seatCount: count, span: [first.x, first.y, middle.x, middle.y, last.x, last.y] };
}

function indexSection(section: Section): IndexSection {
  let seatCount = 0;
  // A Map, so that a category named like something every object has is a key like any other.
  const byCategory = new Map<string, number>();
  let bounds: [number, number, number, number] | undefined;
  for (const row of section.rows) {
    for (const seat of row.seats) {
      seatCount += 1;
      // The one rule for the category of a seat, and the one function that states it.
      const category = seatCategory(seat, row, section);
      byCategory.set(category, (byCategory.get(category) ?? 0) + 1);
      // By comparison only: each of the four is the x or the y of some seat.
      if (bounds === undefined) bounds = [seat.x, seat.y, seat.x, seat.y];
      else {
        if (seat.x < bounds[0]) bounds[0] = seat.x;
        if (seat.y < bounds[1]) bounds[1] = seat.y;
        if (seat.x > bounds[2]) bounds[2] = seat.x;
        if (seat.y > bounds[3]) bounds[3] = seat.y;
      }
    }
  }
  if (bounds === undefined) throw new RangeError(`the section ${section.id} has no seat`);

  const entry: IndexSection = { id: section.id, name: section.name, defaultCategory: section.defaultCategory, seatCount, seatsByCategory: Object.fromEntries(byCategory), bounds, rows: section.rows.map(indexRow) };
  // A key the chart does not have is absent, never present without a value.
  if (section.entrance !== undefined) entry.entrance = section.entrance;
  return entry;
}

function indexLevel(level: Level): IndexLevel {
  const entry: IndexLevel = { id: level.id, name: level.name };
  if (level.sections !== undefined) entry.sections = level.sections.map(indexSection);
  // Tables and standing areas stay whole: a table is small, and a venue of tables would otherwise be hundreds of documents.
  if (level.areas !== undefined) entry.areas = copy(level.areas);
  if (level.tables !== undefined) entry.tables = copy(level.tables);
  if (level.shapes !== undefined) entry.shapes = copy(level.shapes);
  if (level.ext !== undefined) entry.ext = copy(level.ext);
  return entry;
}

/**
 * Splits a chart into its index and one document for each section, in the
 * order of the chart. The chart is validated first. The answer shares no
 * object with the chart, and the chart is not changed.
 *
 * @throws {InvalidChartError} when the validator refuses the chart.
 */
export function splitChart(chart: unknown): { index: ChartIndex; sections: SectionDocument[] } {
  const problems = validateChart(chart);
  if (problems.length > 0) throw new InvalidChartError(problems);
  const valid = chart as Chart;

  const index: ChartIndex = { schemaVersion: FORMAT_VERSION, kind: 'chart-index', name: valid.name, units: valid.units, categories: copy(valid.categories), levels: valid.levels.map(indexLevel) };
  // The address is that of the schema of a chart, and the index is not a chart: it keeps the address under a name of its own.
  if (valid.$schema !== undefined) index.chartSchema = valid.$schema;
  if (valid.ext !== undefined) index.ext = copy(valid.ext);

  const sections: SectionDocument[] = [];
  for (const level of valid.levels) {
    for (const section of level.sections ?? []) {
      sections.push({ schemaVersion: FORMAT_VERSION, kind: 'chart-section', levelId: level.id, section: copy(section) });
    }
  }
  return { index, sections };
}

/**
 * Puts a chart together from its index and all of its section documents, in
 * any order. `joinChart` of what `splitChart(chart)` gave is equal to `chart`.
 * The counts, bounds and spans of the index are not read, and the answer is
 * not validated: documents that came from somewhere else are a chart only
 * once `validateChart` says so.
 *
 * @throws {Error} when a section of the index has no document, a section has
 * two documents, or a document is of no section of the index.
 */
export function joinChart(index: ChartIndex, sections: SectionDocument[]): Chart {
  const documents = new Map<string, SectionDocument>();
  for (const document of sections) {
    const id = document.section.id;
    if (documents.has(id)) throw new Error(`the chart is not joined: there are two documents for the section ${JSON.stringify(id)}`);
    documents.set(id, document);
  }

  const levels = index.levels.map((entry) => {
    const level: Level = { id: entry.id, name: entry.name };
    if (entry.sections !== undefined) {
      level.sections = entry.sections.map((section) => {
        const document = documents.get(section.id);
        if (document === undefined || document.levelId !== entry.id) {
          throw new Error(`the chart is not joined: there is no document for the section ${JSON.stringify(section.id)} of the level ${JSON.stringify(entry.id)}`);
        }
        documents.delete(section.id);
        return copy(document.section);
      });
    }
    if (entry.areas !== undefined) level.areas = copy(entry.areas);
    if (entry.tables !== undefined) level.tables = copy(entry.tables);
    if (entry.shapes !== undefined) level.shapes = copy(entry.shapes);
    if (entry.ext !== undefined) level.ext = copy(entry.ext);
    return level;
  });
  if (documents.size > 0) {
    const ids = [...documents.keys()].map((id) => JSON.stringify(id)).join(', ');
    throw new Error(`the chart is not joined: there is a section document that the index does not name: ${ids}`);
  }

  const chart: Chart = { schemaVersion: FORMAT_VERSION, name: index.name, units: index.units, categories: copy(index.categories), levels };
  if (index.chartSchema !== undefined) chart.$schema = index.chartSchema;
  if (index.ext !== undefined) chart.ext = copy(index.ext);
  return chart;
}

/** One value of a document, as "The bytes of a document" writes it. */
function written(value: unknown): string {
  if (typeof value === 'string') {
    if (loneSurrogate(value) !== -1) throw new DocumentError('a document holds no string with a lone surrogate');
    // `JSON.stringify` escapes the quote, the backslash and the code points below U+0020, the last as \u00xx in lower case, and nothing else.
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new DocumentError('a document holds no number that is not finite');
    // The fewest digits that read back as the same double, an exponent from 1e21 up and below 0.000001, and 0 for a negative zero.
    return JSON.stringify(value);
  }
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (Array.isArray(value)) return `[${value.map((item: unknown) => written(item)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    // By UTF-16 code unit, a key before a key it begins: the order of RFC 8785, and what `sort` does when it is given
    // no comparison. Every key of a document is ASCII, where this is also the order of its code points and of its bytes.
    const keys = Object.keys(object).sort();
    return `{${keys.map((key) => `${written(key)}:${written(object[key])}`).join(',')}}`;
  }
  throw new DocumentError(`a document holds no ${value === null ? 'null' : typeof value}: a key without a value is absent`);
}

/**
 * The text of an index or of a section document: JSON with no space and no
 * line end, the keys of every object in order, and each number and string in
 * its one form. Its UTF-8 bytes are the document, and `documentBytes` gives
 * them. This is the form of RFC 8785, and the same rules write any JSON
 * value that holds no `null`.
 *
 * @throws {DocumentError} for a value no document holds: `null`, a key without
 * a value, a number that is not finite, a string with a lone surrogate.
 */
export function documentText(document: unknown): string {
  return written(document);
}

/**
 * The bytes of an index or of a section document: what is stored, compared
 * and hashed. Every document that `splitChart` gives has bytes.
 *
 * @throws {DocumentError} for a value no document holds, as `documentText` does.
 */
export function documentBytes(document: unknown): Uint8Array {
  return new TextEncoder().encode(written(document));
}
