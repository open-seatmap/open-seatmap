// What the drawn map is drawn from: the chart's index, made into one model
// level for each level of the chart, and the seats of each section once its
// section's own part of the chart is added. Nothing here draws. A level is
// drawn, hit and fitted alone: the levels of a hall lie over one another, so
// each has its own bounds and its own seats, and nothing of one is found on
// another.
//
// A section's outline, its wedge, is made from the index alone, before any of
// its seats are read: the convex hull of the three seats the index gives of
// each row, widened by one seat pitch on every side so that it holds the
// seats and the room for a row's label at each end. The pitch is the distance
// from seat to seat along a row, from the same three seats.

import { seatCategory, type Area, type ChartIndex, type IndexLevel, type IndexSection, type Point, type SectionDocument, type Shape, type Table } from '../../format/index';
import { blockOf, flagBits, type BlockSeat, type SeatBlock } from './seat-index';

/** The seat pitch a place is given where its seats tell none (one seat, or every seat on one point), and no other place of the chart does either. */
export const DEFAULT_PITCH = { cm: 50, m: 0.5 } as const;

/** A row of a section, as the index gives it: its label, and three of its seats. */
export interface ModelRow {
  label: string;
  seatCount: number;
  /** The first seat, the one at index `floor(seatCount / 2)`, and the last: `[x, y, x, y, x, y]`. */
  span: [number, number, number, number, number, number];
}

/**
 * A section, or a table, as it is drawn and hit. A table has its seats from
 * the start, because the index holds them; a section has them once
 * `addSection` was handed its part of the chart.
 */
export interface ModelSection {
  kind: 'section' | 'table';
  id: string;
  name: string;
  defaultCategory: string;
  /** The category most of its seats have, by the chart; the default category where it has as many as any. */
  category: string;
  seatCount: number;
  /** For each category of the chart, how many of its seats have it. */
  seatsByCategory: Record<string, number>;
  /** The rows, as the index gives them: none for a table. */
  rows: ModelRow[];
  /** The distance from seat to seat, in chart units: above zero and finite. */
  pitch: number;
  /** The wedge: a convex outline, as flat x, y pairs in chart units. Empty where nothing tells where the place is. */
  outline: Float64Array;
  /** `[minX, minY, maxX, maxY]` of the outline and of the seats: what a viewport is compared with. */
  bounds: [number, number, number, number];
  /** The seats, or `null` until they are added. */
  seats: SeatBlock | null;
}

/** A standing area, with the box around its outline. */
export interface ModelArea extends Area {
  bounds: [number, number, number, number];
}

/** A shape, with the box around it. */
export interface ModelShape extends Shape {
  bounds: [number, number, number, number];
}

export interface ModelLevel {
  id: string;
  name: string;
  /** `[minX, minY, maxX, maxY]` of everything the level draws. */
  bounds: [number, number, number, number];
  sections: ModelSection[];
  areas: ModelArea[];
  /** The tables, as the index holds them. Each is also a place, in `places`. */
  tables: Table[];
  shapes: ModelShape[];
  /** The sections, then one place for each table: what is drawn and hit as a place with seats. */
  places: ModelSection[];
  /** The colour the chart gives each of its categories, by id. Every level of a model has the same object. */
  chartColors: Record<string, string>;
}

/** One model level for each level of the chart, in the order of the chart. */
export interface CanvasModel {
  levels: ModelLevel[];
}

type Bounds = [number, number, number, number];

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

/** A record that has no key of its own and none that every object has: a category may be named `constructor`. */
function record<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

const cross = (ox: number, oy: number, ax: number, ay: number, bx: number, by: number): number => (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);

/** The convex hull of points given as flat x, y pairs: its corners counter-clockwise, as flat pairs, without a point twice. */
export function hull(points: readonly number[]): number[] {
  const count = Math.floor(points.length / 2);
  const order = Array.from({ length: count }, (_, index) => index).sort(
    (a, b) => (points[2 * a] as number) - (points[2 * b] as number) || (points[2 * a + 1] as number) - (points[2 * b + 1] as number),
  );
  const xs: number[] = [];
  const ys: number[] = [];
  for (const index of order) {
    const px = points[2 * index] as number;
    const py = points[2 * index + 1] as number;
    if (xs.length > 0 && xs[xs.length - 1] === px && ys[ys.length - 1] === py) continue;
    xs.push(px);
    ys.push(py);
  }
  if (xs.length < 3) return xs.flatMap((px, index) => [px, ys[index] as number]);
  // Andrew's monotone chain: the lower half from left to right, the upper half back.
  const chain: number[] = [];
  const add = (index: number, floor: number): void => {
    const px = xs[index] as number;
    const py = ys[index] as number;
    while (chain.length >= floor + 2) {
      const last = chain.length - 1;
      if (cross(xs[chain[last - 1] as number] as number, ys[chain[last - 1] as number] as number, xs[chain[last] as number] as number, ys[chain[last] as number] as number, px, py) > 0) break;
      chain.pop();
    }
    chain.push(index);
  };
  for (let index = 0; index < xs.length; index += 1) add(index, 0);
  const lower = chain.length - 1;
  for (let index = xs.length - 2; index >= 0; index -= 1) add(index, lower);
  chain.pop();
  return chain.flatMap((index) => [xs[index] as number, ys[index] as number]);
}

/** A convex outline widened by `by` on every side: the hull of an octagon of that radius about each of its corners. */
export function widen(corners: readonly number[], by: number): Float64Array {
  if (corners.length === 0) return new Float64Array(0);
  const points: number[] = [];
  for (let index = 0; index + 1 < corners.length; index += 2) {
    const px = corners[index] as number;
    const py = corners[index + 1] as number;
    for (let step = 0; step < 8; step += 1) {
      const angle = (step * Math.PI) / 4;
      points.push(px + by * Math.cos(angle), py + by * Math.sin(angle));
    }
  }
  return Float64Array.from(hull(points));
}

function boundsOf(points: ArrayLike<number>): Bounds | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let index = 0; index + 1 < points.length; index += 2) {
    const px = points[index] as number;
    const py = points[index + 1] as number;
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  return minX <= maxX ? [minX, minY, maxX, maxY] : undefined;
}

function union(a: Bounds | undefined, b: Bounds | undefined): Bounds | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

const finite = (...values: number[]): boolean => values.every((value) => typeof value === 'number' && Number.isFinite(value));

/** The flat points of an outline of the format, those of them that are numbers. */
function flatPoints(points: readonly Point[]): number[] {
  const flat: number[] = [];
  for (const point of Array.isArray(points) ? points : []) {
    if (Array.isArray(point) && finite(point[0], point[1])) flat.push(point[0], point[1]);
  }
  return flat;
}

/** The pitch of a row from its span: the two stretches of the row it gives, over the seats between them. Undefined for a row of one seat, or of seats on one point. */
function rowPitch(row: { seatCount: number; span: readonly number[] }): number | undefined {
  const [fx, fy, mx, my, lx, ly] = row.span as [number, number, number, number, number, number];
  if (row.seatCount < 2 || !finite(fx, fy, mx, my, lx, ly)) return undefined;
  const pitch = (Math.hypot(mx - fx, my - fy) + Math.hypot(lx - mx, ly - my)) / (row.seatCount - 1);
  return pitch > 0 && Number.isFinite(pitch) ? pitch : undefined;
}

/** The pitch of a table: the shortest distance from one of its seats to the next, round the table. */
function tablePitch(seats: readonly { x: number; y: number }[]): number | undefined {
  let shortest = Infinity;
  for (let index = 0; index < seats.length && seats.length > 1; index += 1) {
    const a = seats[index] as { x: number; y: number };
    const b = seats[(index + 1) % seats.length] as { x: number; y: number };
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    if (distance > 0 && distance < shortest) shortest = distance;
  }
  return Number.isFinite(shortest) ? shortest : undefined;
}

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/** The category with the most seats, by the counts; the default category where it has as many as any. */
function mainCategory(defaultCategory: string, counts: Record<string, number>): string {
  let best = defaultCategory;
  let most = own(counts, defaultCategory) ? (counts[defaultCategory] as number) : 0;
  for (const id of Object.keys(counts)) {
    const count = counts[id] as number;
    if (count > most) {
      best = id;
      most = count;
    }
  }
  return best;
}

/** A span of six numbers; one that is not is six numbers that are none, which every reader of a span leaves out. */
function spanOf(span: unknown): ModelRow['span'] {
  return Array.isArray(span) && span.length === 6 ? (span as ModelRow['span']) : [NaN, NaN, NaN, NaN, NaN, NaN];
}

function sectionPlace(section: IndexSection, fallback: number): ModelSection {
  const rows: ModelRow[] = (Array.isArray(section.rows) ? section.rows : []).map((row) => ({ label: row.label, seatCount: row.seatCount, span: spanOf(row.span) }));
  const pitches = rows.map(rowPitch).filter((pitch): pitch is number => pitch !== undefined);
  const pitch = median(pitches) ?? fallback;
  const points: number[] = [];
  for (const row of rows) {
    for (let index = 0; index + 1 < 6; index += 2) {
      const px = row.span[index] as number;
      const py = row.span[index + 1] as number;
      if (finite(px, py)) points.push(px, py);
    }
  }
  // A section of no row says where it is by its bounds alone, when they are numbers.
  if (points.length === 0 && Array.isArray(section.bounds) && finite(...section.bounds)) {
    const [minX, minY, maxX, maxY] = section.bounds;
    points.push(minX, minY, maxX, minY, maxX, maxY, minX, maxY);
  }
  const outline = widen(hull(points), pitch);
  const counts = record<number>();
  Object.assign(counts, section.seatsByCategory);
  return {
    kind: 'section',
    id: section.id,
    name: section.name,
    defaultCategory: section.defaultCategory,
    category: mainCategory(section.defaultCategory, counts),
    seatCount: section.seatCount,
    seatsByCategory: counts,
    rows,
    pitch,
    outline,
    bounds: boundsOf(outline) ?? [0, 0, 0, 0],
    seats: null,
  };
}

function tablePlace(table: Table, fallback: number): ModelSection {
  const seats = (Array.isArray(table.seats) ? table.seats : []).filter((seat) => finite(seat.x, seat.y));
  const pitch = tablePitch(seats) ?? fallback;
  const outline = widen(hull(seats.flatMap((seat) => [seat.x, seat.y])), pitch);
  const counts = record<number>();
  const block: BlockSeat[] = seats.map((seat) => {
    const category = seatCategory(seat, undefined, table);
    counts[category] = (own(counts, category) ? (counts[category] as number) : 0) + 1;
    return { id: seat.id, x: seat.x, y: seat.y, flags: flagBits(Array.isArray(seat.flags) ? seat.flags : []), category };
  });
  const made = blockOf(block, pitch);
  return {
    kind: 'table',
    id: table.id,
    name: table.name,
    defaultCategory: table.defaultCategory,
    category: mainCategory(table.defaultCategory, counts),
    seatCount: made.count,
    seatsByCategory: counts,
    rows: [],
    pitch,
    outline,
    bounds: union(boundsOf(outline), made.count > 0 ? made.bounds : undefined) ?? [0, 0, 0, 0],
    seats: made,
  };
}

/** The pitch every place of the chart falls back to: the middle of the pitches its rows and tables give, else the default of its unit. */
function chartPitch(index: ChartIndex): number {
  const pitches: number[] = [];
  for (const level of index.levels) {
    for (const section of level.sections ?? []) {
      for (const row of Array.isArray(section.rows) ? section.rows : []) {
        const pitch = rowPitch({ seatCount: row.seatCount, span: spanOf(row.span) });
        if (pitch !== undefined) pitches.push(pitch);
      }
    }
    for (const table of level.tables ?? []) {
      const pitch = tablePitch((Array.isArray(table.seats) ? table.seats : []).filter((seat) => finite(seat.x, seat.y)));
      if (pitch !== undefined) pitches.push(pitch);
    }
  }
  return median(pitches) ?? (index.units === 'm' ? DEFAULT_PITCH.m : DEFAULT_PITCH.cm);
}

function modelLevel(level: IndexLevel, fallback: number, chartColors: Record<string, string>): ModelLevel {
  const sections = (level.sections ?? []).map((section) => sectionPlace(section, fallback));
  const tables = level.tables ?? [];
  const tablePlaces = tables.map((table) => tablePlace(table, fallback));
  const areas: ModelArea[] = (level.areas ?? []).map((area) => ({ ...area, bounds: boundsOf(flatPoints(area.shape)) ?? [0, 0, 0, 0] }));
  const shapes: ModelShape[] = (level.shapes ?? []).map((shape) => ({ ...shape, bounds: boundsOf(flatPoints(shape.points)) ?? [0, 0, 0, 0] }));
  let bounds: Bounds | undefined;
  for (const place of [...sections, ...tablePlaces]) if (place.outline.length > 0 || (place.seats?.count ?? 0) > 0) bounds = union(bounds, place.bounds);
  for (const area of level.areas ?? []) bounds = union(bounds, boundsOf(flatPoints(area.shape)));
  for (const shape of level.shapes ?? []) bounds = union(bounds, boundsOf(flatPoints(shape.points)));
  return { id: level.id, name: level.name, bounds: bounds ?? [0, 0, 0, 0], sections, areas, tables, shapes, places: [...sections, ...tablePlaces], chartColors };
}

/**
 * The model of a chart's index: one level for each of its levels, in order,
 * each with its sections (their wedges and pitches, from their rows' spans,
 * and no seats yet), its tables with their seats, its standing areas and its
 * shapes. Coordinates that are no number are left out, so that nothing drawn
 * from the model is.
 */
export function buildModel(index: ChartIndex): CanvasModel {
  const fallback = chartPitch(index);
  const chartColors = record<string>();
  for (const category of index.categories ?? []) chartColors[category.id] = category.color;
  return { levels: index.levels.map((level) => modelLevel(level, fallback, chartColors)) };
}

/**
 * Adds the seats of a section to the model: into the level the part names,
 * as typed arrays with a grid over them. A part whose level or section the
 * model does not have adds nothing. Adding a section again replaces its
 * seats.
 */
export function addSection(model: CanvasModel, part: SectionDocument): void {
  const level = model.levels.find((candidate) => candidate.id === part.levelId);
  const place = level?.sections.find((candidate) => candidate.id === part.section.id);
  if (level === undefined || place === undefined) return;
  const section = part.section;
  const seats: BlockSeat[] = [];
  for (const row of Array.isArray(section.rows) ? section.rows : []) {
    for (const seat of Array.isArray(row.seats) ? row.seats : []) {
      if (!finite(seat.x, seat.y)) continue;
      seats.push({ id: seat.id, x: seat.x, y: seat.y, flags: flagBits(Array.isArray(seat.flags) ? seat.flags : []), category: seatCategory(seat, row, section) });
    }
  }
  place.seats = blockOf(seats, place.pitch);
  if (place.seats.count > 0) {
    // What was read is what is drawn: where the seats lie outside the wedge the index gave, the box holds them too.
    place.bounds = union(boundsOf(place.outline), place.seats.bounds) ?? place.bounds;
    level.bounds = union(level.bounds, place.bounds) ?? level.bounds;
  }
}
