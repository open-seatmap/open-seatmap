// The reference validator of the format. It runs the published schema,
// compiled ahead of time into `schema.generated.js`, and then the rules a
// schema cannot state. `spec/v1/SPEC.md` lists them, each with its rule id.

import { resolveCeilings, type Ceilings } from './ceilings';
import { FORMAT_VERSION, type Chart, type Ext, type Point, type Seat } from './model';
import validateSchema, { type SchemaError } from './schema.generated.js';
import { labelKey, loneSurrogate, noncharacter, textProblem } from './text';

export type RuleId =
  | 'schema'
  | 'id-safe'
  | 'id-unique'
  | 'category-id-unique'
  | 'category-known'
  | 'coordinate-finite'
  | 'seat-label-unique'
  | 'row-label-unique'
  | 'place-name-unique'
  | 'text-printable'
  | 'companion-needs-wheelchair'
  | 'capacity-range'
  | 'ext-bounds'
  | 'ceiling';

export const RULE_IDS: readonly RuleId[] = Object.freeze([
  'schema',
  'id-safe',
  'id-unique',
  'category-id-unique',
  'category-known',
  'coordinate-finite',
  'seat-label-unique',
  'row-label-unique',
  'place-name-unique',
  'text-printable',
  'companion-needs-wheelchair',
  'capacity-range',
  'ext-bounds',
  'ceiling',
] as const);

/** One reason a chart is refused. */
export interface Problem {
  rule: RuleId;
  /** A JSON Pointer to the place in the chart; the empty string is the chart itself. */
  path: string;
  message: string;
}

export interface ValidateOptions {
  /** Ceilings below the format's own. A larger one throws `RangeError`. */
  ceilings?: Partial<Ceilings>;
}

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

/** A value as a message may show it: short, and never read deeper than itself. */
function shown(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}...` : value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) return String(value);
  return Array.isArray(value) ? 'a list' : `an ${typeof value === 'object' ? 'object' : 'unknown value'}`;
}

/** What a JSON Pointer of the schema layer names in the document. */
function valueAt(doc: unknown, parts: string[]): unknown {
  let node = doc;
  for (const part of parts) {
    if (node === null || typeof node !== 'object' || !own(node, part)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

const TEXT_KEYS = ['name', 'label', 'entrance'];
const ID_KEYS = ['id', 'defaultCategory', 'category'];
/** The keywords by which the schema states that a string matches as a whole string: its pattern, and no line end. */
const WHOLE_STRING = ['pattern', 'not'];
/** The lists whose `maxItems` is a ceiling. */
const CEILING_LISTS = ['categories', 'levels', 'rows', 'seats', 'shapes', 'points', 'shape'];

/**
 * The one problem of a document the schema refuses. The schema layer stops at
 * its first refusal; the last error of that refusal is the keyword that
 * failed outermost, which is the one to report. The rule comes from where the
 * refusal is and which keyword made it, so that a rule has one id whether the
 * schema or the code finds it.
 */
function schemaProblem(doc: unknown, errors: readonly SchemaError[]): Problem {
  const error = errors[errors.length - 1];
  if (error === undefined) return { rule: 'schema', path: '', message: 'it does not match the schema' };
  const { instancePath: path, keyword, params } = error;
  const parts = path
    .split('/')
    .slice(1)
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));
  const last = parts[parts.length - 1] ?? '';
  const holder = parts[parts.length - 3] ?? '';
  const value = valueAt(doc, parts);
  const isCoordinate =
    (holder === 'seats' && (last === 'x' || last === 'y')) || ((holder === 'points' || holder === 'shape') && (last === '0' || last === '1'));
  const isBound = keyword === 'maximum' || keyword === 'minimum';
  const tooLarge = (what: string): Problem => ({ rule: 'ceiling', path, message: `${what}, which is more than this reader takes` });

  if (parts.includes('ext')) {
    return { rule: 'ext-bounds', path, message: `it is outside the bounds of ext: ${extFault(keyword, params)}` };
  }
  // A number that is not finite is refused by the schema layer, because `scripts/build-schema.mjs` compiles it with `strictNumbers`.
  if (isCoordinate && typeof value === 'number' && !Number.isFinite(value)) {
    return { rule: 'coordinate-finite', path, message: 'it is not a finite number' };
  }
  if (isBound && isCoordinate) return tooLarge(`it is farther from zero than ${Math.abs(Number(params.limit))}`);
  if (keyword === 'maximum' && (last === 'rank' || last === 'capacity')) return tooLarge(`it is above ${String(params.limit)}`);
  if (keyword === 'maxItems' && CEILING_LISTS.includes(last)) return tooLarge(`it holds more than ${String(params.limit)}`);
  if (last === 'capacity') return { rule: 'capacity-range', path, message: 'a capacity is a whole number from 1 up' };
  if (TEXT_KEYS.includes(last) && (WHOLE_STRING.includes(keyword) || keyword === 'minLength' || keyword === 'maxLength')) {
    const problem = typeof value === 'string' ? textProblem(value) : null;
    return { rule: 'text-printable', path, message: `it is not printable text: ${problem ?? 'it breaks the rule of $defs/text'}` };
  }
  if (ID_KEYS.includes(last) && WHOLE_STRING.includes(keyword)) {
    return { rule: 'id-safe', path, message: 'it is not a safe id: a letter or a digit, then letters, digits, "_", "." and "-", 64 characters at most' };
  }
  // The schema's `if` and `then` on a list of seats: a companion seat, and no wheelchair seat in the list.
  if (last === 'seats' && (keyword === 'contains' || keyword === 'if')) {
    return { rule: 'companion-needs-wheelchair', path, message: 'a companion seat needs a wheelchair seat in the same row or at the same table' };
  }
  return { rule: 'schema', path, message: schemaFault(keyword, params) };
}

function schemaFault(keyword: string, params: Record<string, unknown>): string {
  switch (keyword) {
    case 'required':
      return `it has no ${shown(params.missingProperty)}`;
    case 'additionalProperties':
      return `it has a property the format does not know, ${shown(params.additionalProperty)}`;
    case 'type':
      return `it is not of the type ${Array.isArray(params.type) ? params.type.join(' or ') : String(params.type)}`;
    case 'enum':
      return `it is not one of ${Array.isArray(params.allowedValues) ? params.allowedValues.map(shown).join(', ') : 'the allowed values'}`;
    case 'const':
      return `it is not ${shown(params.allowedValue)}`;
    case 'minItems':
      return `it holds fewer than ${String(params.limit)}`;
    case 'maxItems':
      return `it holds more than ${String(params.limit)}`;
    case 'minimum':
      return `it is below ${String(params.limit)}`;
    case 'maximum':
      return `it is above ${String(params.limit)}`;
    case 'uniqueItems':
      return 'it holds an item twice';
    case 'anyOf':
      return 'a level holds at least one section, area or table';
    default:
      return `it does not match the schema (${keyword})`;
  }
}

function extFault(keyword: string, params: Record<string, unknown>): string {
  switch (keyword) {
    case 'maxProperties':
      return `it has more than ${String(params.limit)} keys`;
    case 'propertyNames':
      return `the key ${shown(params.propertyName)} is not, as a whole string, a lower-case name of at most 32 characters`;
    case 'maxLength':
      return `a string of it has more than ${String(params.limit)} code points`;
    case 'type':
      return params.type === 'object' ? 'it is not an object' : 'a value of it is not a string, a finite number, true or false';
    default:
      return `it does not match the schema (${keyword})`;
  }
}

/** The rules a schema cannot state. They read a document the schema has accepted. */
function crossChecks(chart: Chart, ceilings: Readonly<Ceilings>): Problem[] {
  const problems: Problem[] = [];
  const add = (rule: RuleId, path: string, message: string): void => {
    problems.push({ rule, path, message });
  };
  const over = (path: string, what: string, count: number, limit: number): void => {
    if (count > limit) add('ceiling', path, `${what}: ${count}, which is more than the ${limit} this reader takes`);
  };

  const text = (value: string, path: string): void => {
    const problem = textProblem(value);
    if (problem !== null) add('text-printable', path, `it is not printable text: ${problem}`);
  };

  // No rule but this one reads `ext`.
  const ext = (value: Ext | undefined, path: string): void => {
    if (value === undefined) return;
    for (const key of Object.keys(value)) {
      const item = value[key];
      if (typeof item === 'string' && loneSurrogate(item) !== -1) {
        add('ext-bounds', `${path}/ext/${key}`, 'it is outside the bounds of ext: a string of it holds a lone surrogate');
      }
      if (typeof item === 'string' && noncharacter(item) !== -1) {
        add('ext-bounds', `${path}/ext/${key}`, 'it is outside the bounds of ext: a string of it holds a noncharacter');
      }
    }
  };

  // One namespace for the ids of levels, sections, rows, seats, areas and tables.
  const ids = new Map<string, string>();
  const id = (kind: string, value: string, path: string): void => {
    const earlier = ids.get(value);
    if (earlier === undefined) ids.set(value, kind);
    else add('id-unique', path, `the id ${shown(value)} is used twice, by a ${earlier} and by a ${kind}`);
  };

  /** A label or a name that an earlier one of the same set already has, compared by its label key. */
  const repeated = (seen: Set<string>, value: string): boolean => {
    const key = labelKey(value);
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  };

  // The names of sections, areas and tables are one set, whatever the level: a ticket prints the name and not the level.
  const placeNames = new Set<string>();
  const place = (kind: string, value: string, path: string): void => {
    text(value, path);
    if (repeated(placeNames, value)) add('place-name-unique', path, `the ${kind} has the name of another section, area or table, ${shown(value)}`);
  };

  // A section, an area and a table name a category; a row and a seat may.
  const categories = new Set<string>();
  const knownCategory = (value: string | undefined, path: string): void => {
    if (value !== undefined && !categories.has(value)) add('category-known', path, `no category has the id ${shown(value)}`);
  };

  const coordinate = (value: number, path: string): void => {
    if (Math.abs(value) > ceilings.coordinateAbs) {
      add('ceiling', path, `it is farther from zero than ${ceilings.coordinateAbs}, which is more than this reader takes`);
    }
  };
  const outline = (points: Point[], path: string): void => {
    over(path, 'the corners of an outline', points.length, ceilings.pointsPerShape);
    points.forEach((point, index) => {
      coordinate(point[0], `${path}/${index}/0`);
      coordinate(point[1], `${path}/${index}/1`);
    });
  };

  /** The seats of one row or of one table. */
  const seatList = (seats: Seat[], path: string, unit: string): void => {
    const labels = new Set<string>();
    let wheelchairs = 0;
    for (const seat of seats) if (seat.flags.includes('wheelchair')) wheelchairs += 1;
    seats.forEach((seat, index) => {
      const at = `${path}/${index}`;
      id('seat', seat.id, `${at}/id`);
      knownCategory(seat.category, `${at}/category`);
      text(seat.label, `${at}/label`);
      if (repeated(labels, seat.label)) add('seat-label-unique', `${at}/label`, `another seat of the ${unit} has the label ${shown(seat.label)}`);
      coordinate(seat.x, `${at}/x`);
      coordinate(seat.y, `${at}/y`);
      if (seat.rank > ceilings.rank) add('ceiling', `${at}/rank`, `it is above ${ceilings.rank}, which is more than this reader takes`);
      // The wheelchair seat a companion seat needs is another seat than itself.
      if (seat.flags.includes('companion') && wheelchairs - (seat.flags.includes('wheelchair') ? 1 : 0) < 1) {
        add('companion-needs-wheelchair', `${at}/flags`, `a companion seat needs another seat of the ${unit} that is a wheelchair seat`);
      }
      ext(seat.ext, at);
    });
  };

  // No rule reads the address of the schema. But it is a string of the chart, and no string of a chart holds half a
  // surrogate pair, with which the chart could not be written again in UTF-8, or a noncharacter, with which it would
  // not be I-JSON. It is the one string of a chart that no other rule holds to that.
  if (chart.$schema !== undefined && loneSurrogate(chart.$schema) !== -1) {
    add('schema', '/$schema', 'it holds a lone surrogate, which a text in UTF-8 cannot hold');
  }
  if (chart.$schema !== undefined && noncharacter(chart.$schema) !== -1) {
    add('schema', '/$schema', 'it holds a noncharacter, which no string of a chart holds');
  }
  text(chart.name, '/name');
  ext(chart.ext, '');
  over('/categories', 'the categories of the chart', chart.categories.length, ceilings.categories);
  chart.categories.forEach((category, index) => {
    const at = `/categories/${index}`;
    if (categories.has(category.id)) add('category-id-unique', `${at}/id`, `the category id ${shown(category.id)} is used twice`);
    categories.add(category.id);
    text(category.name, `${at}/name`);
    ext(category.ext, at);
  });

  let seatCount = 0;
  let placeCount = 0;
  let sectionAndTableCount = 0;
  let areaCount = 0;
  over('/levels', 'the levels of the chart', chart.levels.length, ceilings.levels);
  chart.levels.forEach((level, levelIndex) => {
    const levelAt = `/levels/${levelIndex}`;
    id('level', level.id, `${levelAt}/id`);
    text(level.name, `${levelAt}/name`);
    ext(level.ext, levelAt);

    (level.sections ?? []).forEach((section, sectionIndex) => {
      const at = `${levelAt}/sections/${sectionIndex}`;
      sectionAndTableCount += 1;
      id('section', section.id, `${at}/id`);
      place('section', section.name, `${at}/name`);
      if (section.entrance !== undefined) text(section.entrance, `${at}/entrance`);
      knownCategory(section.defaultCategory, `${at}/defaultCategory`);
      ext(section.ext, at);
      over(`${at}/rows`, 'the rows of the section', section.rows.length, ceilings.rowsPerSection);
      const rowLabels = new Set<string>();
      let seatsOfSection = 0;
      section.rows.forEach((row, rowIndex) => {
        const rowAt = `${at}/rows/${rowIndex}`;
        id('row', row.id, `${rowAt}/id`);
        knownCategory(row.category, `${rowAt}/category`);
        text(row.label, `${rowAt}/label`);
        if (repeated(rowLabels, row.label)) add('row-label-unique', `${rowAt}/label`, `another row of the section has the label ${shown(row.label)}`);
        ext(row.ext, rowAt);
        over(`${rowAt}/seats`, 'the seats of the row', row.seats.length, ceilings.seatsPerRow);
        seatsOfSection += row.seats.length;
        seatList(row.seats, `${rowAt}/seats`, 'row');
      });
      over(at, 'the seats of the section', seatsOfSection, ceilings.seatsPerSection);
      seatCount += seatsOfSection;
    });

    (level.areas ?? []).forEach((area, areaIndex) => {
      const at = `${levelAt}/areas/${areaIndex}`;
      areaCount += 1;
      id('area', area.id, `${at}/id`);
      place('area', area.name, `${at}/name`);
      if (area.entrance !== undefined) text(area.entrance, `${at}/entrance`);
      over(`${at}/capacity`, 'the capacity of the area', area.capacity, ceilings.placesPerArea);
      placeCount += area.capacity;
      knownCategory(area.defaultCategory, `${at}/defaultCategory`);
      outline(area.shape, `${at}/shape`);
      ext(area.ext, at);
    });

    (level.tables ?? []).forEach((table, tableIndex) => {
      const at = `${levelAt}/tables/${tableIndex}`;
      sectionAndTableCount += 1;
      id('table', table.id, `${at}/id`);
      place('table', table.name, `${at}/name`);
      if (table.entrance !== undefined) text(table.entrance, `${at}/entrance`);
      knownCategory(table.defaultCategory, `${at}/defaultCategory`);
      ext(table.ext, at);
      over(`${at}/seats`, 'the seats of the table', table.seats.length, ceilings.seatsPerTable);
      seatCount += table.seats.length;
      seatList(table.seats, `${at}/seats`, 'table');
    });

    const shapes = level.shapes ?? [];
    over(`${levelAt}/shapes`, 'the shapes of the level', shapes.length, ceilings.shapesPerLevel);
    shapes.forEach((shape, shapeIndex) => {
      const at = `${levelAt}/shapes/${shapeIndex}`;
      if (shape.label !== undefined) text(shape.label, `${at}/label`);
      outline(shape.points, `${at}/points`);
      ext(shape.ext, at);
    });
  });

  // The totals of the chart.
  over('/levels', 'the sections and tables of the chart', sectionAndTableCount, ceilings.sectionsAndTables);
  over('/levels', 'the standing areas of the chart', areaCount, ceilings.areas);
  over('/levels', 'the seats of the chart', seatCount, ceilings.seats);
  over('/levels', 'the standing places of the chart', placeCount, ceilings.places);
  return problems;
}

/**
 * Every reason a document is not a chart of this format, or an empty list
 * when it is one. The schema is checked first, and its first refusal is the
 * one problem reported; the other rules run on a document the schema accepts,
 * and report every problem they find.
 *
 * It never throws on `doc`, whatever `doc` is, and never changes it.
 *
 * @throws {RangeError} when `options.ceilings` raises a ceiling.
 */
export function validateChart(doc: unknown, options?: ValidateOptions): Problem[] {
  const ceilings = resolveCeilings(options?.ceilings);
  try {
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
      return [{ rule: 'schema', path: '', message: 'a chart is an object' }];
    }
    if (own(doc, 'schemaVersion')) {
      const version: unknown = (doc as Record<string, unknown>).schemaVersion;
      if (version !== FORMAT_VERSION) {
        const message = `schemaVersion ${shown(version)} is not a version this reader implements: it reads ${FORMAT_VERSION}`;
        return [{ rule: 'schema', path: '/schemaVersion', message }];
      }
    }
    if (!validateSchema(doc)) return [schemaProblem(doc, validateSchema.errors ?? [])];
    return crossChecks(doc as Chart, ceilings);
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 200) : 'something that is not an error was thrown';
    return [{ rule: 'schema', path: '', message: `the chart could not be read (${reason})` }];
  }
}

/** The length of a text in UTF-8 bytes, without building the bytes. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length && (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

const refusal = (rule: RuleId, message: string): { chart: null; problems: Problem[] } => ({ chart: null, problems: [{ rule, path: '', message }] });

/**
 * Reads the text of a chart. The answer holds the chart when it is valid, and
 * otherwise `null` with the problems. A text above the `chartBytes` ceiling,
 * counted in UTF-8 bytes, is refused before it is parsed. A text that is not
 * JSON is one `schema` problem, and so is one that starts with a byte order
 * mark. A key that a JSON object holds twice is read as its last value.
 *
 * To read a file, hand its bytes to `parseChartBytes`: a text cannot say
 * whether it was decoded strictly.
 *
 * @throws {RangeError} when `options.ceilings` raises a ceiling.
 */
export function parseChart(text: string, options?: ValidateOptions): { chart: Chart | null; problems: Problem[] } {
  const ceilings = resolveCeilings(options?.ceilings);
  if (typeof text !== 'string') return refusal('schema', 'the text of a chart is a string');
  // A text has at least one byte for each code unit, so the count is needed only below the ceiling.
  if (text.length > ceilings.chartBytes || utf8Length(text) > ceilings.chartBytes) {
    return refusal('ceiling', `the text is longer than ${ceilings.chartBytes} bytes, which is more than this reader takes`);
  }
  // Every reader refuses the mark, so that a file has one answer whatever decoded it.
  if (text.charCodeAt(0) === 0xfeff) return refusal('schema', 'the text starts with a byte order mark, which is not JSON');
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 200) : 'it cannot be parsed';
    return refusal('schema', `the text is not JSON (${reason})`);
  }
  const problems = validateChart(doc, options);
  return { chart: problems.length === 0 ? (doc as Chart) : null, problems };
}

/**
 * Reads the bytes of a chart, as a file or an answer of a server holds them.
 * The bytes are UTF-8: bytes that are not well-formed UTF-8 are one `schema`
 * problem, and nothing is put in their place. Then it is `parseChart` of the
 * text, mark included, so that the answer is the same however a chart
 * arrives. The bytes are counted against `chartBytes` before they are read.
 *
 * @throws {RangeError} when `options.ceilings` raises a ceiling.
 */
export function parseChartBytes(bytes: Uint8Array, options?: ValidateOptions): { chart: Chart | null; problems: Problem[] } {
  const ceilings = resolveCeilings(options?.ceilings);
  // By its tag and not by `instanceof`, so that bytes made in another window or frame are bytes too.
  if (Object.prototype.toString.call(bytes) !== '[object Uint8Array]') return refusal('schema', 'the bytes of a chart are a Uint8Array');
  if (bytes.byteLength > ceilings.chartBytes) {
    return refusal('ceiling', `the text is longer than ${ceilings.chartBytes} bytes, which is more than this reader takes`);
  }
  let text: string;
  try {
    // `fatal` refuses what is not UTF-8 where the default would write U+FFFD; `ignoreBOM` keeps the mark for `parseChart` to refuse.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return refusal('schema', 'the bytes are not well-formed UTF-8');
  }
  return parseChart(text, options);
}

/**
 * Whether a chart was refused only for being larger than this reader takes:
 * there is a problem, and every problem is a ceiling. A reader of the format
 * tells by it a chart written under higher ceilings from an invalid one.
 */
export function isTooLarge(problems: Problem[]): boolean {
  return problems.length > 0 && problems.every((problem) => problem.rule === 'ceiling');
}
