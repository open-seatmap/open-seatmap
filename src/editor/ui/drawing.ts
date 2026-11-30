// What the editor's canvas draws: the chart through the picker's own model
// and renderer, so that the editor shows a chart as a buyer will see it.
//
// The picker's model is made from a chart's index and its section documents,
// which `splitChart` gives of a valid chart and refuses for any other. A chart
// being edited is often not valid yet: a level with nothing on it, a section
// whose rows were all removed, two seats that share a label for a moment. So
// the index here is made the way `splitChart` makes it, without validating:
// of a valid chart it is `splitChart`'s index (a test holds it to that), and
// of any other it leaves out what has nothing to draw, a section without
// seats and a row without seats, and what is no object or no number. Its
// section documents are the chart's own sections, read and never changed.
//
// Every place is drawn with its seats once the scale shows them: each has an
// empty set of taken seats, as the picker's map has for a place whose taken
// seats are known, and no availability, so that every place is drawn at full
// strength.

import { seatCategory, type Category, type Chart, type ChartIndex, type IndexLevel, type IndexRow, type IndexSection, type Section } from '../../format/index';
import { addSection, buildModel, type CanvasModel } from '../../picker/canvas/model';

/** What the canvas draws a chart from: the picker's model, and the taken seats of each place, none. */
export interface Drawing {
  model: CanvasModel;
  taken: Record<string, ReadonlySet<string>>;
}

const NONE: ReadonlySet<string> = new Set();

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** The objects of a list: none where it is no list. */
const objects = <T>(list: unknown): T[] => (Array.isArray(list) ? (list.filter(isObject) as T[]) : []);
const placed = (seat: { x: unknown; y: unknown }): boolean => typeof seat.x === 'number' && Number.isFinite(seat.x) && typeof seat.y === 'number' && Number.isFinite(seat.y);

interface SeatLike {
  id: string;
  label: string;
  category?: string;
  x: number;
  y: number;
}

/** A row as the index has it, of its seats that have a place; none for a row without one. */
function indexRow(row: { id: string; label: string; seats: unknown }): IndexRow | undefined {
  const seats = objects<SeatLike>(row.seats).filter(placed);
  const first = seats[0];
  const middle = seats[Math.floor(seats.length / 2)];
  const last = seats[seats.length - 1];
  if (first === undefined || middle === undefined || last === undefined) return undefined;
  return { id: row.id, label: row.label, seatCount: seats.length, span: [first.x, first.y, middle.x, middle.y, last.x, last.y] };
}

/** A section as the index has it, of its seats that have a place; none for a section without one. */
function indexSection(section: Section): IndexSection | undefined {
  let seatCount = 0;
  const byCategory = new Map<string, number>();
  let bounds: [number, number, number, number] | undefined;
  const rows = objects<Section['rows'][number]>(section.rows);
  for (const row of rows) {
    for (const seat of objects<SeatLike>(row.seats).filter(placed)) {
      seatCount += 1;
      const category = seatCategory(seat as Parameters<typeof seatCategory>[0], row, section);
      byCategory.set(category, (byCategory.get(category) ?? 0) + 1);
      if (bounds === undefined) bounds = [seat.x, seat.y, seat.x, seat.y];
      else {
        if (seat.x < bounds[0]) bounds[0] = seat.x;
        if (seat.y < bounds[1]) bounds[1] = seat.y;
        if (seat.x > bounds[2]) bounds[2] = seat.x;
        if (seat.y > bounds[3]) bounds[3] = seat.y;
      }
    }
  }
  if (bounds === undefined) return undefined;
  const entry: IndexSection = {
    id: section.id,
    name: section.name,
    defaultCategory: section.defaultCategory,
    seatCount,
    seatsByCategory: Object.fromEntries(byCategory),
    bounds,
    rows: rows.map(indexRow).filter((row): row is IndexRow => row !== undefined),
  };
  if (section.entrance !== undefined) entry.entrance = section.entrance;
  return entry;
}

/**
 * The index of a chart, as `splitChart` gives it of a valid one, made of any
 * chart an editor holds: a section or a row without a seat that has a place
 * is left out, and so is an item of a list that is no object.
 */
export function indexOf(chart: Chart): ChartIndex {
  const index: ChartIndex = {
    schemaVersion: 1,
    kind: 'chart-index',
    name: chart.name,
    units: chart.units,
    categories: objects<Category>(chart.categories),
    levels: objects<Chart['levels'][number]>(chart.levels).map((level) => {
      const entry: IndexLevel = { id: level.id, name: level.name };
      if (level.sections !== undefined) entry.sections = objects<Section>(level.sections).map(indexSection).filter((section): section is IndexSection => section !== undefined);
      if (level.areas !== undefined) entry.areas = level.areas;
      if (level.tables !== undefined) entry.tables = level.tables;
      if (level.shapes !== undefined) entry.shapes = level.shapes;
      if (level.ext !== undefined) entry.ext = level.ext;
      return entry;
    }),
  };
  if (chart.$schema !== undefined) index.chartSchema = chart.$schema;
  if (chart.ext !== undefined) index.ext = chart.ext;
  return index;
}

/** The picker's model of a chart, every section's seats in it, and an empty set of taken seats for each place. */
export function drawingOf(chart: Chart): Drawing {
  const model = buildModel(indexOf(chart));
  for (const level of objects<Chart['levels'][number]>(chart.levels)) {
    for (const section of objects<Section>(level.sections)) addSection(model, { schemaVersion: 1, kind: 'chart-section', levelId: level.id, section });
  }
  const taken: Record<string, ReadonlySet<string>> = Object.create(null) as Record<string, ReadonlySet<string>>;
  for (const level of model.levels) for (const place of level.places) taken[place.id] = NONE;
  return { model, taken };
}
