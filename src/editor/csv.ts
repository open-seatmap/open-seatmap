// The seat list: the seats of a venue as a box office lists them, one line of
// CSV for each seat. Its first line is the header `section,row,seat`, with an
// optional fourth column `category`; its values are the names and labels a
// ticket prints, not ids. It is how a chart is checked against what is sold,
// and how a chart is started from what is sold.
//
// The list holds the seats of the rows of sections. A seat at a table and a
// standing area are in no seat list: a comparison leaves them out.

import { checkPositive, onePointEach, shown } from '../build/checks';
import { seatCategory, type Category, type Chart, type Row, type Seat, type Section } from '../format/model';
import { labelKey, textProblem } from '../format/text';
import { CATEGORY_COLORS, FIRST_LEVEL, STANDARD, at, checkLabel, invalid, placer, refusing, type Rounding } from './ops';

/** One seat of a seat list: the names its section, row and category print, and its label. */
export interface SeatListRow {
  section: string;
  row: string;
  seat: string;
  /** The name of its category, when the list has the column and the line a value in it. */
  category?: string;
}

/** A seat of the chart, in an answer of `compareWithSeatList`: as a row of a seat list, with the id of the chart's seat. */
export type SeatListMatch = SeatListRow & { seatId: string };

/** Why a line of a seat list was not read. `line` counts from 1, the header's. */
export interface SeatListProblem {
  line: number;
  message: string;
}

const HEADER = ['section', 'row', 'seat'];

/** One record of CSV: the line it starts on, its fields, and why it cannot be read, when it cannot. */
interface CsvRecord {
  line: number;
  fields: string[];
  fault?: string;
}

/** Whether a line ends at `index`: LF, or CR and LF. */
const lineEndAt = (text: string, index: number): boolean => text.charCodeAt(index) === 0x0a || (text.charCodeAt(index) === 0x0d && text.charCodeAt(index + 1) === 0x0a);

/**
 * The records of a text of CSV, as RFC 4180 has them: fields between commas;
 * a field in double quotes holds commas, line ends, and a double quote
 * written twice; a record ends at LF or at CR and LF. A text that ends with a
 * line end has no empty record after it. A byte order mark at the start is
 * not read.
 */
function recordsOf(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let index = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let line = 1;
  while (index < text.length) {
    const record: CsvRecord = { line, fields: [] };
    const fault = (message: string): void => {
      if (record.fault === undefined) record.fault = message;
    };
    for (;;) {
      let value = '';
      if (text.charCodeAt(index) === 0x22) {
        index += 1;
        let closed = false;
        while (index < text.length) {
          const unit = text.charCodeAt(index);
          if (unit === 0x22 && text.charCodeAt(index + 1) === 0x22) {
            value += '"';
            index += 2;
          } else if (unit === 0x22) {
            index += 1;
            closed = true;
            break;
          } else {
            if (unit === 0x0a) line += 1;
            value += text.charAt(index);
            index += 1;
          }
        }
        if (!closed) fault('a field that starts with a double quote has no closing quote');
        if (index < text.length && text.charCodeAt(index) !== 0x2c && !lineEndAt(text, index)) {
          fault('a closing double quote is followed by something other than a comma or the end of the line');
          while (index < text.length && text.charCodeAt(index) !== 0x2c && !lineEndAt(text, index)) index += 1;
        }
      } else {
        while (index < text.length && text.charCodeAt(index) !== 0x2c && !lineEndAt(text, index)) {
          if (text.charCodeAt(index) === 0x22) fault('a double quote is inside a field that does not start with one');
          value += text.charAt(index);
          index += 1;
        }
      }
      record.fields.push(value);
      if (text.charCodeAt(index) !== 0x2c) break;
      index += 1;
    }
    if (index < text.length) {
      index += text.charCodeAt(index) === 0x0d ? 2 : 1;
      line += 1;
    }
    records.push(record);
  }
  return records;
}

/** A name of the header as it is compared: without the spaces and tabs around it, in small letters. */
const headerName = (field: string): string => field.replace(/^[ \t]+|[ \t]+$/g, '').toLowerCase();

const isHeader = (fields: string[]): boolean =>
  (fields.length === 3 || fields.length === 4) && fields.every((field, index) => headerName(field) === (HEADER[index] ?? 'category'));

const NOT_A_HEADER = 'the first line is not the header section,row,seat or section,row,seat,category';

/** The key a seat is the same seat by: the label keys of its section, row and seat. */
const seatKey = (section: string, row: string, seat: string): string => JSON.stringify([labelKey(section), labelKey(row), labelKey(seat)]);

/**
 * Reads a seat list. Its first line is the header `section,row,seat` or
 * `section,row,seat,category`, in any case, with spaces and tabs around its
 * names or none: `Section, Row, Seat` is a header. A header that is not one
 * of them is a problem on line 1, and then no row is read; the problem says
 * so when the names are separated by semicolons. Each line
 * after it is one seat, with as many fields as the header has. The text is
 * CSV as RFC 4180 has it, with CR and LF or LF alone at the end of a line, a
 * byte order mark at the start or none, and a line end after the last line or
 * none.
 *
 * A line that cannot be read is a problem that names it, and is left out:
 * one with another number of fields, a section, a row or a seat that is not
 * printable text (an empty one among them), a category that is neither
 * empty nor printable text, broken quoting, and a seat that an earlier line
 * names, compared by label keys. An empty category is none. A problem names
 * the line a record starts on, and a quoted field may hold a line end. Never
 * throws for what the text holds.
 */
export function parseSeatList(text: string): { rows: SeatListRow[]; problems: SeatListProblem[] } {
  const rows: SeatListRow[] = [];
  const problems: SeatListProblem[] = [];
  const records = typeof text === 'string' ? recordsOf(text) : [];
  const header = records[0];
  if (header === undefined || header.fault !== undefined || !isHeader(header.fields)) {
    const semicolons = header !== undefined && header.fault === undefined && header.fields.length === 1 && isHeader((header.fields[0] as string).split(';'));
    const message = semicolons ? `${NOT_A_HEADER}: its names are separated by semicolons, and a seat list separates its fields by commas` : NOT_A_HEADER;
    return { rows, problems: [{ line: 1, message }] };
  }
  const width = header.fields.length;
  const seen = new Map<string, number>();
  for (const record of records.slice(1)) {
    const problem = (message: string): void => {
      problems.push({ line: record.line, message });
    };
    if (record.fault !== undefined) {
      problem(record.fault);
      continue;
    }
    if (record.fields.length !== width) {
      problem(`it has ${record.fields.length} field${record.fields.length === 1 ? '' : 's'}, and the header has ${width}`);
      continue;
    }
    const [section, row, seat, category] = record.fields as [string, string, string, string | undefined];
    const values: [string, string][] = [
      ['section', section],
      ['row', row],
      ['seat', seat],
    ];
    if (category !== undefined && category !== '') values.push(['category', category]);
    let wrong: string | undefined;
    for (const [what, value] of values) {
      const reason = textProblem(value);
      if (reason !== null) {
        wrong = `the ${what} ${shown(value)} is not printable text: ${reason}`;
        break;
      }
    }
    if (wrong !== undefined) {
      problem(wrong);
      continue;
    }
    const key = seatKey(section, row, seat);
    const first = seen.get(key);
    if (first !== undefined) {
      problem(`it names the seat that line ${first} names`);
      continue;
    }
    seen.set(key, record.line);
    rows.push(category === undefined || category === '' ? { section, row, seat } : { section, row, seat, category });
  }
  return { rows, problems };
}

/**
 * A chart held against a seat list, by the label keys of the names of
 * sections, the labels of rows and seats, and the names of categories.
 *
 * - `missingInChart`: the rows of the list whose seat the chart does not
 *   have, a row whose section the chart does not have among them.
 * - `extraInChart`: the seats of the rows of the chart's sections that the
 *   list does not have, as rows of a seat list, each with the name of its
 *   category and the id of the seat (`seatId`), in the order of the chart.
 * - `categoryDiffers`: the rows of the list with a category whose seat the
 *   chart has with another category, by `seatCategory`: each a copy of the
 *   row of the list, with the id of the chart's seat (`seatId`).
 *
 * All three are empty when the chart and the list hold the same seats. A
 * seat at a table is in no seat list, and is in none of the three. The rows
 * of the list are not changed: `missingInChart` holds them as they are.
 */
export function compareWithSeatList(
  chart: Chart,
  list: SeatListRow[],
): { missingInChart: SeatListRow[]; extraInChart: SeatListMatch[]; categoryDiffers: SeatListMatch[] } {
  const names = new Map<string, string>();
  for (const category of chart.categories) if (!names.has(category.id)) names.set(category.id, category.name);
  const inChart = new Map<string, SeatListMatch>();
  for (const level of chart.levels) {
    for (const section of level.sections ?? []) {
      for (const row of section.rows) {
        for (const seat of row.seats) {
          const key = seatKey(section.name, row.label, seat.label);
          if (inChart.has(key)) continue;
          const category = names.get(seatCategory(seat, row, section));
          const listed: SeatListRow = category === undefined ? { section: section.name, row: row.label, seat: seat.label } : { section: section.name, row: row.label, seat: seat.label, category };
          inChart.set(key, { ...listed, seatId: seat.id });
        }
      }
    }
  }
  const missingInChart: SeatListRow[] = [];
  const categoryDiffers: SeatListMatch[] = [];
  const listed = new Set<string>();
  for (const item of list) {
    const key = seatKey(item.section, item.row, item.seat);
    listed.add(key);
    const found = inChart.get(key);
    if (found === undefined) missingInChart.push(item);
    else if (item.category !== undefined && (found.category === undefined || labelKey(found.category) !== labelKey(item.category))) categoryDiffers.push({ ...item, seatId: found.seatId });
  }
  const extraInChart = [...inChart].filter(([key]) => !listed.has(key)).map(([, row]) => row);
  return { missingInChart, extraInChart, categoryDiffers };
}

/** A section of a seat list, as `chartFromSeatList` gathers it: its rows by their label keys, each with its seats in the order of the list. */
interface Gathered {
  name: string;
  rows: Map<string, { label: string; seats: Map<string, { label: string; category: string }> }>;
}

/**
 * A chart of the seats of a seat list, laid out as a plain grid for a person
 * to arrange: how a seat list is imported. The chart has one level, `L1`, in
 * centimetres, and on it one section for each section of the list, in the
 * order they first come: `S1`, `S2` and on, named as the list first names
 * them. A section holds its rows in the order they first come, `S1-R1` and
 * on, and a row its seats in the order of the list, `S1-R1-1` and on, every
 * seat of rank 1 and with no flag. Seat n of a row is (n - 1) * seatPitch
 * along x; the rows run down y, rowPitch apart, each section under the one
 * before with one row left empty between them, the first seat of the first
 * row at 0, 0.
 *
 * There is a category for each name the list gives, in the order they first
 * come (`C1` and on, coloured in turn), and one named "Standard" for the
 * seats of rows that give none. A section's `defaultCategory` is the
 * category of its first seat; a seat of another category has its own. So
 * `compareWithSeatList` of the chart and the list finds nothing.
 *
 * A coordinate is the product as a double, or, with `decimals`, that product
 * rounded as the builders round: a grid of 0.55 m writes 1.65, and not
 * 1.6500000000000001, at 2 decimals. As the builders do, it refuses decimals
 * that would put two seats on one point: seats 0.4 apart at 0 decimals.
 *
 * What the format counts (the seats of a row, the rows of a section, the
 * seats of the chart) is left to `validateChart`.
 *
 * @throws {EditorError} `invalid` for a name that is not printable text, a
 * pitch that is not a finite number above 0, decimals the builders do not
 * take, an empty list, a value of it that is not printable text, a seat it
 * names twice (by label keys), a seat that would be beyond the format's
 * ceiling of a coordinate, and two seats that the decimals would put on one
 * point.
 */
export function chartFromSeatList(name: string, list: SeatListRow[], layout: { seatPitch: number; rowPitch: number }, options?: Rounding): Chart {
  at('name', () => checkLabel(name, 'the name of the chart'));
  if (layout === null || typeof layout !== 'object') throw invalid('the layout is an object with a seat pitch and a row pitch', 'layout');
  const { seatPitch, rowPitch } = layout;
  at('layout.seatPitch', () => checkPositive(seatPitch, 'the seat pitch'));
  at('layout.rowPitch', () => checkPositive(rowPitch, 'the row pitch'));
  const place = placer(options);
  // With decimals, each seat claims its point once rounded; without them no two products of a pitch meet.
  const claim = options?.decimals === undefined ? undefined : onePointEach(options.decimals);
  if (!Array.isArray(list) || list.length === 0) throw invalid('the seat list has no seat', 'list');

  const categories = new Map<string, Category>();
  const categoryOf = (named: string): string => {
    const key = labelKey(named);
    let category = categories.get(key);
    if (category === undefined) {
      category = { id: `C${categories.size + 1}`, name: named, color: CATEGORY_COLORS[categories.size % CATEGORY_COLORS.length] as string };
      categories.set(key, category);
    }
    return category.id;
  };
  const sections = new Map<string, Gathered>();
  list.forEach((item, index) => {
    const where = `item ${index + 1} of the seat list`;
    const path = `list.${index}`;
    if (item === null || typeof item !== 'object') throw invalid(`${where} is an object`, path);
    at(`${path}.section`, () => checkLabel(item.section, `the section of ${where}`));
    at(`${path}.row`, () => checkLabel(item.row, `the row of ${where}`));
    at(`${path}.seat`, () => checkLabel(item.seat, `the seat of ${where}`));
    if (item.category !== undefined) at(`${path}.category`, () => checkLabel(item.category, `the category of ${where}`));
    let section = sections.get(labelKey(item.section));
    if (section === undefined) {
      section = { name: item.section, rows: new Map() };
      sections.set(labelKey(item.section), section);
    }
    let row = section.rows.get(labelKey(item.row));
    if (row === undefined) {
      row = { label: item.row, seats: new Map() };
      section.rows.set(labelKey(item.row), row);
    }
    if (row.seats.has(labelKey(item.seat))) throw invalid(`${where} names a seat an earlier item names: ${shown(item.section)}, row ${shown(item.row)}, seat ${shown(item.seat)}`, `${path}.seat`);
    row.seats.set(labelKey(item.seat), { label: item.seat, category: categoryOf(item.category ?? STANDARD) });
  });

  const made: Section[] = [];
  // The rows of the grid above the next row: those of the sections before, and one empty row after each of them.
  let rowsAbove = 0;
  for (const gathered of sections.values()) {
    const sectionId = `S${made.length + 1}`;
    let defaultCategory: string | undefined;
    const rows: Row[] = [];
    for (const planned of gathered.rows.values()) {
      const rowId = `${sectionId}-R${rows.length + 1}`;
      const seats: Seat[] = [];
      for (const { label, category } of planned.seats.values()) {
        const id = `${rowId}-${seats.length + 1}`;
        const x = place(seats.length * seatPitch, `the seat ${id}`);
        const y = place(rowsAbove * rowPitch, `the seat ${id}`);
        if (defaultCategory === undefined) defaultCategory = category;
        const seat: Seat = category === defaultCategory ? { id, label, x, y, rank: 1, flags: [] } : { id, label, category, x, y, rank: 1, flags: [] };
        if (claim !== undefined) refusing(() => claim(seat));
        seats.push(seat);
      }
      rows.push({ id: rowId, label: planned.label, seats });
      rowsAbove += 1;
    }
    made.push({ id: sectionId, name: gathered.name, defaultCategory: defaultCategory as string, rows });
    rowsAbove += 1;
  }
  return { schemaVersion: 1, name, units: 'cm', categories: [...categories.values()], levels: [{ ...FIRST_LEVEL, sections: made }] };
}
